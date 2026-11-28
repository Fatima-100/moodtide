#!/usr/bin/env python3
"""
MoodTide offline evaluation harness (task A38).

    python eval/run.py export      # copy tables from Postgres to eval/data/*.csv  (needs DATABASE_URL)
    python eval/run.py simulate    # make simulated users in eval/data/sim/        (see README: pipeline check only)
    python eval/run.py             # evaluate (default) and write tables + charts to eval/out/

Three systems are compared on the same held-out sessions:
    popularity : rank by songs.popularity
    taste      : cohort A formula  (taste + similar users + freshness - recent penalty)
    mood       : cohort B formula  (cohort A + mood match, using the user's latest check-in)
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import zlib
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from scoring import (MOODS, PLAY_DELTA, REPLAY_DELTA, SKIP_DELTA, STAR_DELTA, Catalog,  # noqa: E402
                     batch_order, history_vectors, liked_by_neighbours, score_systems, similar_vector,
                     taste_affinity, taste_vector)

HERE = Path(__file__).resolve().parent
SYSTEMS = ["popularity", "taste", "mood"]
SYSTEM_LABEL = {"popularity": "Popularity only", "taste": "Taste only (cohort A)", "mood": "Mood-aware (cohort B)"}
METRICS = ["hit_rate", "ndcg", "skip_rate"]
METRIC_LABEL = {"hit_rate": "Hit rate @10", "ndcg": "NDCG @10", "skip_rate": "Skip rate (lower is better)"}

# How events and ratings become "positive", "strong" or "negative" feedback
EVENT_LABEL = {"like": "strong", "add_to_playlist": "strong", "play_end": "pos", "replay": "pos", "skip": "neg"}
LABEL_RANK = {"pos": 1, "neg": 2, "strong": 3}   # one song in one session keeps the highest rank
RANK_LABEL = {v: k for k, v in LABEL_RANK.items()}

CATALOG_FILES = ["songs", "song_features", "song_genres", "song_tags", "tag_mood_map", "scoring_weights"]
ACTIVITY_FILES = ["events", "ratings", "mood_checkins", "users"]

# real activity counts only beta testers: no admins and no test accounts
TESTERS = ("SELECT u.user_id FROM users u JOIN roles r ON r.role_id = u.role_id WHERE r.role_name = 'user' "
           "AND lower(u.email) NOT LIKE '%@example.com' AND lower(u.email) NOT LIKE '%.invalid'")

EXPORT_QUERIES = {
    "songs": "SELECT song_id, popularity, region, content_type FROM songs WHERE is_active",
    "song_features": "SELECT song_id, energy::float AS energy, happiness::float AS happiness, tempo, "
                     "danceability::float AS danceability, acousticness::float AS acousticness, feature_source "
                     "FROM song_features",
    "song_genres": "SELECT song_id, genre_id FROM song_genres ORDER BY song_id, genre_id",
    "song_tags": "SELECT song_id, tag, weight::float AS weight FROM song_tags",
    "tag_mood_map": "SELECT tag, mood, weight::float AS weight FROM tag_mood_map",
    "scoring_weights": "SELECT weight_name, weight_value::float AS weight_value FROM scoring_weights",
    "events": f"SELECT user_id, event_type, song_id, created_at FROM events WHERE user_id IN ({TESTERS})",
    "ratings": f"SELECT user_id, song_id, stars, rated_at FROM ratings WHERE user_id IN ({TESTERS})",
    # what the user told us: check-ins, and "not my mood" corrections (no energy level)
    "mood_checkins": f"SELECT user_id, mood_label, energy_level, checked_at FROM mood_checkins WHERE user_id IN ({TESTERS}) "
                     "UNION ALL SELECT user_id, corrected_mood, NULL::int, created_at FROM mood_corrections "
                     f"WHERE user_id IN ({TESTERS})",
    # no emails or password hashes are exported
    "users": f"SELECT user_id, experiment_group, region_pref, created_at FROM users WHERE user_id IN ({TESTERS})",
}


# ------------------------------------------------------------------ export
def cmd_export(args):
    try:
        import psycopg2
    except ImportError:
        sys.exit("Install the driver first:  pip install psycopg2-binary")
    url = args.database_url or os.environ.get("DATABASE_URL")
    if not url:
        sys.exit("Set DATABASE_URL (or pass --database-url).")
    out = Path(args.data)
    out.mkdir(parents=True, exist_ok=True)
    with psycopg2.connect(url) as conn, conn.cursor() as cur:
        for name, query in EXPORT_QUERIES.items():
            path = out / f"{name}.csv"
            with open(path, "w", newline="", encoding="utf-8") as f:
                cur.copy_expert(f"COPY ({query}) TO STDOUT WITH CSV HEADER", f)
            rows = max(sum(1 for _ in open(path, encoding="utf-8")) - 1, 0)
            print(f"{name:16s} {rows:>8d} rows -> {path}")


# ------------------------------------------------------------------ loading
def read_csv(folder: Path, name: str, required=True, **kw):
    path = folder / f"{name}.csv"
    if not path.exists():
        if required:
            sys.exit(f"Missing {path}. Run 'python eval/run.py export' first.")
        return None
    return pd.read_csv(path, **kw)


def load_catalog(data: Path) -> Catalog:
    return Catalog(*(read_csv(data, n) for n in CATALOG_FILES))


def load_activity(folder: Path):
    return {n: read_csv(folder, n) for n in ACTIVITY_FILES}


# ------------------------------------------------------------------ interactions and split
def build_interactions(events: pd.DataFrame, ratings: pd.DataFrame, gap_minutes: int = 30) -> pd.DataFrame:
    """One row per user, song and session. Columns: user_id, song_id, ts, session,
    label (pos | strong | neg), played (True if it was listened to), delta (taste change, NaN if none)."""
    ev = events.dropna(subset=["song_id"]).copy()
    ev["label"] = ev["event_type"].map(EVENT_LABEL)
    ev = ev.dropna(subset=["label"]).rename(columns={"created_at": "ts"})
    ev["n_play"] = (ev["event_type"] == "play_end").astype(int)
    ev["n_replay"] = (ev["event_type"] == "replay").astype(int)
    ev["n_skip"] = (ev["event_type"] == "skip").astype(int)
    ev["stars_delta"] = np.nan

    rt = ratings.copy()
    rt["label"] = np.where(rt["stars"] >= 4, "strong", np.where(rt["stars"] <= 2, "neg", None))
    rt = rt.dropna(subset=["label"]).rename(columns={"rated_at": "ts"})
    rt["stars_delta"] = (rt["stars"] - 3) * STAR_DELTA
    rt[["n_play", "n_replay", "n_skip"]] = 0

    cols = ["user_id", "song_id", "ts", "label", "n_play", "n_replay", "n_skip", "stars_delta"]
    parts = [p[cols] for p in (ev, rt) if len(p)]
    if not parts:
        return pd.DataFrame(columns=["user_id", "song_id", "ts", "session", "label", "played", "delta"])
    df = pd.concat(parts, ignore_index=True)
    df["ts"] = pd.to_datetime(df["ts"], utc=True, format="mixed")
    df["user_id"] = df["user_id"].astype(str)
    df["song_id"] = df["song_id"].astype(str)
    df = df.sort_values(["user_id", "ts", "song_id"], kind="stable").reset_index(drop=True)

    gap = pd.Timedelta(minutes=gap_minutes)
    new_user = df["user_id"] != df["user_id"].shift()
    new_session = new_user | (df["ts"].diff() > gap)
    df["session"] = new_session.groupby(df["user_id"]).cumsum() - 1   # 0, 1, 2 ... per user

    df["rank"] = df["label"].map(LABEL_RANK)
    out = (df.groupby(["user_id", "session", "song_id"], as_index=False)
             .agg(ts=("ts", "min"), rank=("rank", "max"), n_play=("n_play", "sum"), n_replay=("n_replay", "sum"),
                  n_skip=("n_skip", "sum"), stars_delta=("stars_delta", lambda x: x.sum(min_count=1))))
    out["label"] = out["rank"].map(RANK_LABEL)
    out["played"] = (out["n_play"] + out["n_replay"] + out["n_skip"]) > 0
    # like the app: a skipped play counts as one skip, whatever else was logged for it
    listen = np.where(out["n_skip"] > 0, SKIP_DELTA,
                      out["n_play"] * PLAY_DELTA + out["n_replay"] * REPLAY_DELTA)
    delta = np.where(out["played"], listen, 0.0) + out["stars_delta"].fillna(0.0)
    out["delta"] = np.where(out["played"] | out["stars_delta"].notna(), delta, np.nan)
    out = out.drop(columns=["rank", "n_play", "n_replay", "n_skip", "stars_delta"])
    return out.sort_values(["user_id", "session", "ts", "song_id"], kind="stable").reset_index(drop=True)


def split_by_time(inter: pd.DataFrame, train_frac: float = 0.8):
    """First 80 % of each user's history is train, the rest test. A session is never cut in half:
    the session that contains the 80 % mark goes to test."""
    train_parts, test_parts = [], []
    for _, g in inter.groupby("user_id", sort=True):
        cut_idx = int(train_frac * len(g))
        if cut_idx >= len(g):
            cut_idx = len(g) - 1
        cut_session = g.iloc[cut_idx]["session"]
        train_parts.append(g[g["session"] < cut_session])
        test_parts.append(g[g["session"] >= cut_session])
    train = pd.concat(train_parts) if train_parts else inter.iloc[0:0]
    test = pd.concat(test_parts) if test_parts else inter.iloc[0:0]
    return train, test


# ------------------------------------------------------------------ metrics
def hit_at_k(top_idx, positives, k=10) -> float:
    return float(any(i in positives for i in top_idx[:k]))


def ndcg_at_k(top_idx, positives, k=10) -> float:
    dcg = sum(1.0 / np.log2(r + 2) for r, i in enumerate(top_idx[:k]) if i in positives)
    ideal = sum(1.0 / np.log2(r + 2) for r in range(min(k, len(positives))))
    return dcg / ideal if ideal > 0 else 0.0


def skip_rate_at_k(top_idx, positives, negatives, k=10) -> float:
    """Of the top-k songs the user gave feedback on in that session, the share that were skipped."""
    top = top_idx[:k]
    pos = sum(1 for i in top if i in positives)
    neg = sum(1 for i in top if i in negatives)
    return neg / (pos + neg) if (pos + neg) else float("nan")


def latest_mood(checkins_u: pd.DataFrame, when, max_age_hours: float):
    """(mood, energy level) the user last told us before `when`, or (None, None)."""
    if checkins_u is None or checkins_u.empty:
        return None, None
    before = checkins_u[checkins_u["checked_at"] <= when]
    if before.empty:
        return None, None
    last = before.iloc[-1]
    if (when - last["checked_at"]) > pd.Timedelta(hours=max_age_hours) or last["mood_label"] not in MOODS:
        return None, None
    level = last.get("energy_level")
    return last["mood_label"], (None if level is None or pd.isna(level) else float(level))


# ------------------------------------------------------------------ evaluation of one group of users
def evaluate_group(cat: Catalog, activity: dict, args) -> tuple[pd.DataFrame, dict]:
    inter = build_interactions(activity["events"], activity["ratings"], args.session_gap)
    inter = inter[inter["song_id"].isin(cat.index)]
    counts = inter.groupby("user_id").size()
    eligible = counts[counts >= args.min_interactions].index
    inter = inter[inter["user_id"].isin(eligible)]
    info = {"users_with_enough_history": int(len(eligible)), "min_interactions": args.min_interactions}
    if inter.empty:
        return pd.DataFrame(), {**info, "users_evaluated": 0, "sessions_evaluated": 0}

    train, test = split_by_time(inter, args.train_frac)
    train_users = sorted(set(train["user_id"]))
    # ratings each user had given before their own test period began (used for similar users)
    cut = test.groupby("user_id")["ts"].min()
    rt = activity["ratings"].copy()
    rt["user_id"] = rt["user_id"].astype(str)
    rt["song_id"] = rt["song_id"].astype(str)
    rt["rated_at"] = pd.to_datetime(rt["rated_at"], utc=True, format="mixed") if len(rt) else rt["rated_at"]
    ratings_by_user = {}
    for u, g in rt[rt["user_id"].isin(train_users)].groupby("user_id"):
        if u in cut.index:
            g = g[g["rated_at"] < cut[u]]
        ratings_by_user[u] = {s: int(v) for s, v in zip(g.sort_values("rated_at")["song_id"], g.sort_values("rated_at")["stars"])}
    users = activity["users"]
    region_of = (dict(zip(users["user_id"].astype(str), users["region_pref"].fillna("all")))
                 if "region_pref" in users.columns else {})

    ck = activity["mood_checkins"].copy()
    ck["checked_at"] = pd.to_datetime(ck["checked_at"], utc=True, format="mixed")
    ck["user_id"] = ck["user_id"].astype(str)
    ck = ck.sort_values("checked_at")
    ck_by_user = {u: g for u, g in ck.groupby("user_id")}

    rows = []
    seen_all = inter.groupby("user_id")["song_id"].apply(set).to_dict()
    for u in train_users:
        tr = train[train["user_id"] == u]
        te = test[test["user_id"] == u]
        if te.empty:
            continue
        history = tr.sort_values(["ts", "song_id"], kind="stable")
        changes = history.dropna(subset=["delta"])
        affinity = taste_affinity(cat, zip(changes["song_id"], changes["delta"]))
        taste = taste_vector(cat, affinity)
        similar = similar_vector(cat, liked_by_neighbours(u, ratings_by_user))
        fresh, penalty = history_vectors(cat, history[history["played"].astype(bool)]["song_id"].tolist())
        user_seen = {cat.index[s] for s in seen_all[u]}
        train_seen = {cat.index[s] for s in tr["song_id"]}
        user_seed = zlib.crc32(u.encode("utf-8"))
        for sess, sg in te.groupby("session", sort=True):
            positives = {cat.index[s] for s, lab in zip(sg["song_id"], sg["label"]) if lab in ("pos", "strong")} - train_seen
            negatives = {cat.index[s] for s, lab in zip(sg["song_id"], sg["label"]) if lab == "neg"} - train_seen
            if not positives:
                continue
            rng = np.random.default_rng(np.random.SeedSequence([args.seed, user_seed, int(sess)]))
            candidates = np.setdiff1d(np.arange(cat.n), np.fromiter(user_seen, dtype=np.int64))
            n_neg = min(args.pool_negatives, len(candidates))
            sampled = rng.choice(candidates, size=n_neg, replace=False) if n_neg else np.array([], dtype=np.int64)
            pool = np.unique(np.concatenate([sampled, np.fromiter(positives | negatives, dtype=np.int64)]))
            pool = rng.permutation(pool)      # equal scores are ordered at random (seeded), not by song id

            mood, level = latest_mood(ck_by_user.get(u), sg["ts"].min(), args.mood_max_age_hours)
            scores = score_systems(cat, taste, similar, fresh, penalty, mood, level)
            for name in SYSTEMS:
                if name == "popularity":
                    order = pool[np.argsort(-scores[name][pool], kind="stable")]
                else:                                   # the list the app would build from these songs
                    order = batch_order(cat, pool, scores[name], affinity, region_of.get(u, "all"))
                rows.append({
                    "user_id": u, "session": int(sess), "mood": mood or "", "system": name,
                    "n_positive": len(positives), "n_negative": len(negatives), "pool_size": len(pool),
                    "hit_rate": hit_at_k(order, positives, args.k),
                    "ndcg": ndcg_at_k(order, positives, args.k),
                    "skip_rate": skip_rate_at_k(order, positives, negatives, args.k),
                })
    sessions = pd.DataFrame(rows)
    info.update({
        "users_evaluated": int(sessions["user_id"].nunique()) if len(sessions) else 0,
        "sessions_evaluated": int(sessions.groupby(["user_id", "session"]).ngroups) if len(sessions) else 0,
        "sessions_with_known_mood": int(sessions[sessions["system"] == "mood"].query("mood != ''").shape[0]) if len(sessions) else 0,
        "train_share_of_interactions": round(len(train) / max(len(inter), 1), 3),
    })
    return sessions, info


# ------------------------------------------------------------------ summary statistics
def per_user_means(sessions: pd.DataFrame) -> pd.DataFrame:
    return (sessions.groupby(["system", "user_id"])[METRICS]
            .agg(lambda x: np.nan if x.isna().all() else np.nanmean(x)).reset_index())


def bootstrap_ci(values: np.ndarray, seed: int, n_boot: int = 2000):
    values = values[~np.isnan(values)]
    if len(values) == 0:
        return float("nan"), float("nan"), float("nan")
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, len(values), size=(n_boot, len(values)))
    means = values[idx].mean(axis=1)
    return float(values.mean()), float(np.percentile(means, 2.5)), float(np.percentile(means, 97.5))


def summarise(sessions: pd.DataFrame, seed: int):
    if sessions.empty:
        return pd.DataFrame(), pd.DataFrame()
    pu = per_user_means(sessions)
    summary_rows, diff_rows = [], []
    for name in SYSTEMS:
        sub = pu[pu["system"] == name]
        row = {"system": name, "users": len(sub)}
        for m in METRICS:
            mean, lo, hi = bootstrap_ci(sub[m].to_numpy(), seed)
            row.update({m: mean, f"{m}_lo": lo, f"{m}_hi": hi})
        summary_rows.append(row)
    wide = {m: pu.pivot(index="user_id", columns="system", values=m) for m in METRICS}
    for a, b in [("mood", "taste"), ("mood", "popularity"), ("taste", "popularity")]:
        row = {"comparison": f"{a} minus {b}"}
        for m in METRICS:
            d = (wide[m][a] - wide[m][b]).to_numpy()
            mean, lo, hi = bootstrap_ci(d, seed + 1)
            row.update({m: mean, f"{m}_lo": lo, f"{m}_hi": hi})
        diff_rows.append(row)
    return pd.DataFrame(summary_rows), pd.DataFrame(diff_rows)


# ------------------------------------------------------------------ reporting
def fmt(row, m):
    if pd.isna(row[m]):
        return "n/a"
    return f"{row[m]:.3f} [{row[f'{m}_lo']:.3f}, {row[f'{m}_hi']:.3f}]"


def markdown_table(df: pd.DataFrame, first_col: str, labels=None) -> str:
    has_users = "users" in df.columns
    head = f"| {first_col} | " + ("Users | " if has_users else "") + "Hit rate @10 | NDCG @10 | Skip rate |"
    lines = [head, "|---|" + ("---|" if has_users else "") + "---|---|---|"]
    for _, r in df.iterrows():
        name = labels.get(r[first_col], r[first_col]) if labels else r[first_col]
        users = f"{int(r['users'])} | " if has_users else ""
        lines.append(f"| {name} | {users}{fmt(r, 'hit_rate')} | {fmt(r, 'ndcg')} | {fmt(r, 'skip_rate')} |")
    return "\n".join(lines)


def draw_charts(results: dict, out: Path):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    colors = {"popularity": "#9aa5b1", "taste": "#4f8fc0", "mood": "#e0823d"}
    groups = [g for g in results if not results[g]["summary"].empty]
    if not groups:
        return
    for m in METRICS:
        fig, axes = plt.subplots(1, len(groups), figsize=(5.2 * len(groups), 4.2), squeeze=False)
        for ax, g in zip(axes[0], groups):
            s = results[g]["summary"].set_index("system")
            vals = [s.loc[n, m] for n in SYSTEMS]
            lo = [vals[i] - s.loc[n, f"{m}_lo"] for i, n in enumerate(SYSTEMS)]
            hi = [s.loc[n, f"{m}_hi"] - vals[i] for i, n in enumerate(SYSTEMS)]
            ax.bar(range(3), vals, yerr=[lo, hi], capsize=4, color=[colors[n] for n in SYSTEMS])
            ax.set_xticks(range(3))
            ax.set_xticklabels(["Popularity", "Taste\n(cohort A)", "Mood-aware\n(cohort B)"])
            ax.set_ylim(0, 1)
            title = "Simulated users (pipeline check only)" if g == "simulated" else "Real users"
            ax.set_title(f"{title}\n{int(s['users'].max())} users", fontsize=10)
            ax.set_ylabel(METRIC_LABEL[m])
            for i, v in enumerate(vals):
                if not np.isnan(v):
                    ax.text(i, min(v + 0.02, 0.97), f"{v:.2f}", ha="center", fontsize=9)
        fig.suptitle(f"{METRIC_LABEL[m]} - error bars are 95% bootstrap intervals over users", fontsize=10)
        fig.tight_layout()
        fig.savefig(out / f"{m}.png", dpi=150)
        plt.close(fig)


def cmd_evaluate(args):
    data = Path(args.data)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    cat = load_catalog(data)
    print(f"Catalog: {cat.n} songs with features. Weights: " +
          ", ".join(f"{k}={v:g}" for k, v in sorted(cat.weights.items())))

    groups = {}
    if (data / "events.csv").exists():
        groups["real"] = data
    sim_dir = data / "sim"
    if args.include_simulated and (sim_dir / "events.csv").exists():
        groups["simulated"] = sim_dir
    if not groups:
        sys.exit("No activity found. Run export (real data) and/or simulate first.")

    results, report = {}, {}
    for name, folder in groups.items():
        activity = load_activity(folder)
        sessions, info = evaluate_group(cat, activity, args)
        summary, diffs = summarise(sessions, args.seed)
        results[name] = {"sessions": sessions, "summary": summary, "diffs": diffs, "info": info}
        report[name] = info
        if not sessions.empty:
            sessions.round(6).to_csv(out / f"sessions_{name}.csv", index=False)
            summary.round(6).to_csv(out / f"results_{name}.csv", index=False)
            diffs.round(6).to_csv(out / f"differences_{name}.csv", index=False)
        print(f"[{name}] {info}")

    # markdown report
    md = ["# MoodTide offline evaluation", "",
          f"Seed {args.seed}, top-{args.k}, {args.pool_negatives} sampled negatives per session, "
          f"train share {args.train_frac:.0%}, minimum {args.min_interactions} interactions per user.", ""]
    for name, r in results.items():
        md.append(f"## {'Simulated users' if name == 'simulated' else 'Real users'}")
        if name == "simulated":
            md += ["> Simulated users were generated by `eval/simulate.py`. They show that the pipeline works; "
                   "they say nothing about how real listeners react. Never quote them as evidence.", ""]
        i = r["info"]
        md.append(f"Users evaluated: {i.get('users_evaluated', 0)} of {i.get('users_with_enough_history', 0)} "
                  f"with enough history; sessions: {i.get('sessions_evaluated', 0)}; "
                  f"sessions with a known mood: {i.get('sessions_with_known_mood', 0)}.")
        md.append("")
        if r["summary"].empty:
            md += ["Not enough data to evaluate (no user has a test session with a played or liked song).", ""]
            continue
        if i.get("users_evaluated", 0) < 10:
            md += [f"**Warning:** only {i['users_evaluated']} users. Intervals are very wide; treat as a smoke test.", ""]
        md += [markdown_table(r["summary"], "system", SYSTEM_LABEL), "",
               "Values are the mean over users with a 95% bootstrap interval in brackets.", "",
               "Paired differences (positive hit rate or NDCG difference means the first system is better; "
               "for skip rate, negative is better):", "",
               markdown_table(r["diffs"], "comparison"), ""]
    (out / "summary.md").write_text("\n".join(md), encoding="utf-8")
    (out / "run_info.json").write_text(json.dumps({
        "seed": args.seed, "k": args.k, "train_frac": args.train_frac, "pool_negatives": args.pool_negatives,
        "session_gap_minutes": args.session_gap, "mood_max_age_hours": args.mood_max_age_hours,
        "weights": cat.weights, "groups": report}, indent=2, sort_keys=True), encoding="utf-8")
    draw_charts(results, out)
    print(f"\nWrote {out}/summary.md, results_*.csv, differences_*.csv, sessions_*.csv and the charts.")


# ------------------------------------------------------------------ simulate
def cmd_simulate(args):
    from simulate import simulate
    data = Path(args.data)
    cat = load_catalog(data)
    simulate(cat, data / "sim", n_users=args.sim_users, days=args.sim_days, seed=args.seed)


# ------------------------------------------------------------------ CLI
def build_parser():
    p = argparse.ArgumentParser(description="MoodTide offline evaluation (A38)")
    p.add_argument("command", nargs="?", default="evaluate", choices=["evaluate", "export", "simulate"])
    p.add_argument("--data", default=str(HERE / "data"), help="folder with the exported CSVs")
    p.add_argument("--out", default=str(HERE / "out"))
    p.add_argument("--database-url", default=None)
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--k", type=int, default=10)
    p.add_argument("--train-frac", type=float, default=0.8)
    p.add_argument("--min-interactions", type=int, default=20)
    p.add_argument("--pool-negatives", type=int, default=100)
    p.add_argument("--session-gap", type=int, default=30, help="minutes of silence that start a new session")
    p.add_argument("--mood-max-age-hours", type=float, default=6.0)
    p.add_argument("--no-simulated", dest="include_simulated", action="store_false")
    p.add_argument("--sim-users", type=int, default=60)
    p.add_argument("--sim-days", type=int, default=21)
    return p


def main(argv=None):
    args = build_parser().parse_args(argv)
    {"export": cmd_export, "simulate": cmd_simulate, "evaluate": cmd_evaluate}[args.command](args)


if __name__ == "__main__":
    main()
