"""
Python version of the MoodTide scoring, used only by the offline evaluation harness (eval/run.py).

It mirrors generateSuggestions() and its helpers in moodtide-backend/server/src/engine.js, so the
three systems can be replayed on past data. If engine.js changes (mood targets, mood match, taste
update, similar users, freshness, batch mix), change this file too. A test compares the mood targets
and fallback weights with engine.js and fails when they drift apart.
"""
from __future__ import annotations

import numpy as np

MOODS = ["happy", "calm", "sad", "energetic", "stressed"]

# ---- constants that mirror engine.js ------------------------------------------
# (energy, happiness) of MOOD_COORDINATES
MOOD_TARGETS = {
    "happy": (0.75, 0.85),
    "calm": (0.32, 0.65),
    "sad": (0.28, 0.22),
    "energetic": (0.88, 0.72),
    "stressed": (0.65, 0.28),
}
# Used only if scoring_weights.csv is missing a row (same fallbacks as generateSuggestions)
DEFAULT_WEIGHTS = {"w_taste": 0.35, "w_mood": 0.30, "w_similar": 0.15, "w_fresh": 0.10, "w_recent": 0.20, "w_tag": 0.40}
# recordPlay: signal value x 0.1; recordRating: (stars - 3) x 0.2
PLAY_DELTA, REPLAY_DELTA, SKIP_DELTA, STAR_DELTA = 0.1, 0.2, -0.1, 0.2
NEW_AFFINITY, UNSEEN_AFFINITY = 3.0, 2.5   # first change starts from 3; a genre without a row scores as 2.5
NO_GENRE = "gen_1"
NEIGHBOURS = 3                             # similar users whose 4+ star songs get the similar-users score
SIMILAR_HIT, SIMILAR_MISS = 0.95, 0.2
FRESH_NEW, FRESH_HEARD = 0.9, 0.3
RECENT_WINDOW, RECENT_PENALTY = 15, 0.8
BATCH_SIZE, BATCH_FAMILIAR, BATCH_EXPLORE = 20, 16, 4
REGION_GROUPS = {"asian": ["indian", "korean", "japanese"]}
# -------------------------------------------------------------------------------


class Catalog:
    """Song-level arrays built once from the exported catalog CSVs. Music only, like the engine."""

    def __init__(self, songs, features, song_genres, song_tags, tag_mood_map, weights):
        feats = features[["song_id", "energy", "happiness"]]
        if "content_type" in songs.columns:
            songs = songs[songs["content_type"] == "music"]
        df = songs.merge(feats, on="song_id", how="inner").sort_values("song_id").reset_index(drop=True)
        self.song_ids = df["song_id"].astype(str).to_numpy()
        self.index = {s: i for i, s in enumerate(self.song_ids)}
        self.n = len(df)
        self.popularity = (df["popularity"].astype(float).to_numpy() / 100.0)
        self.region = df["region"].astype(str).to_numpy() if "region" in df.columns else np.full(self.n, "international")
        self.energy = df["energy"].astype(float).to_numpy()
        self.happiness = df["happiness"].astype(float).to_numpy()

        w = dict(DEFAULT_WEIGHTS)
        for _, r in weights.iterrows():
            w[str(r["weight_name"])] = float(r["weight_value"])
        w["w_tag"] = float(np.clip(w["w_tag"], 0.0, 1.0))
        self.weights = w

        sg = song_genres[song_genres["song_id"].astype(str).isin(self.index)]
        # all genres (used by the simulator only)
        genres = sorted(sg["genre_id"].astype(str).unique())
        gi = {g: i for i, g in enumerate(genres)}
        G = np.zeros((self.n, max(len(genres), 1)), dtype=np.float64)
        for s, g in zip(sg["song_id"].astype(str), sg["genre_id"].astype(str)):
            G[self.index[s], gi[g]] = 1.0
        self.G = G
        self.G_mean = G / np.maximum(G.sum(axis=1, keepdims=True), 1.0)
        # the engine scores a song by its FIRST genre (the export is ordered by genre_id)
        self.genre = np.full(self.n, NO_GENRE, dtype=object)
        self.has_genre = np.zeros(self.n, dtype=bool)          # gen_1 is also a real genre
        first = sg.drop_duplicates("song_id", keep="first")
        for s, g in zip(first["song_id"].astype(str), first["genre_id"].astype(str)):
            self.genre[self.index[s]] = g
            self.has_genre[self.index[s]] = True

        # tag score per mood: sum(w_song_tag * w_map) / sum(w_song_tag) over tags that are in tag_mood_map
        T = np.full((self.n, len(MOODS)), np.nan)
        st = song_tags[song_tags["song_id"].astype(str).isin(self.index)].copy()
        st["song_id"] = st["song_id"].astype(str)
        if "weight" not in st.columns:
            st["weight"] = 1.0
        st = st[st["weight"].astype(float) > 0]
        mapped = st.merge(tag_mood_map, on="tag", how="inner", suffixes=("_st", "_map"))
        if len(mapped):
            mapped["prod"] = mapped["weight_st"].astype(float) * mapped["weight_map"].astype(float)
            num = mapped.groupby(["song_id", "mood"])["prod"].sum().unstack(fill_value=0.0)
            den = (mapped.drop_duplicates(["song_id", "tag"])
                   .groupby("song_id")["weight_st"].sum().astype(float))
            for song_id, row in num.iterrows():
                for j, m in enumerate(MOODS):
                    T[self.index[song_id], j] = row.get(m, 0.0) / den.loc[song_id]
        self.tag_scores = T

    def mood_match(self, mood, energy_level=None) -> np.ndarray:
        """moodMatch(): audio distance blended with tags. A check-in's 1-5 energy nudges the target."""
        te, th = MOOD_TARGETS[mood]
        if energy_level is not None and not np.isnan(energy_level):
            te = float(np.clip(0.7 * te + 0.3 * (energy_level / 5.0), 0.0, 1.0))
        feat = np.maximum(0.05, 1.0 - np.hypot(self.energy - te, self.happiness - th))
        tag = self.tag_scores[:, MOODS.index(mood)]
        w_tag = self.weights["w_tag"]
        return np.where(np.isnan(tag), feat, (1.0 - w_tag) * feat + w_tag * tag)


def taste_affinity(cat: Catalog, history) -> dict:
    """bumpTaste() replayed over (song_id, change) pairs in time order. Returns genre -> affinity (1..5)."""
    aff = {}
    for song_id, delta in history:
        i = cat.index.get(song_id)
        if i is None or not cat.has_genre[i]:
            continue
        g = cat.genre[i]
        aff[g] = float(np.clip(aff.get(g, NEW_AFFINITY) + delta, 1.0, 5.0))
    return aff


def taste_vector(cat: Catalog, affinity: dict) -> np.ndarray:
    return np.array([np.clip(affinity.get(g, UNSEEN_AFFINITY) / 5.0, 0.1, 1.0) for g in cat.genre])


def liked_by_neighbours(user, ratings_by_user: dict) -> set:
    """computeUserSimilarity() + the 'liked' query. ratings_by_user: user -> {song_id: stars}."""
    mine = ratings_by_user.get(user, {})
    sims = []
    for other in sorted(ratings_by_user):
        if other == user:
            continue
        theirs = ratings_by_user[other]
        common = mine.keys() & theirs.keys()
        if common:
            mse = sum((mine[s] - theirs[s]) ** 2 for s in common) / len(common)
            sims.append((1.0 / (1.0 + mse * 0.25), other))
    sims.sort(key=lambda x: -x[0])
    return {s for _, other in sims[:NEIGHBOURS] for s, stars in ratings_by_user[other].items() if stars >= 4}


def similar_vector(cat: Catalog, liked: set) -> np.ndarray:
    v = np.full(cat.n, SIMILAR_MISS)
    for s in liked:
        if s in cat.index:
            v[cat.index[s]] = SIMILAR_HIT
    return v


def history_vectors(cat: Catalog, played: list):
    """played: song ids the user listened to, oldest first. Returns (freshness, recent penalty)."""
    fresh = np.full(cat.n, FRESH_NEW)
    penalty = np.zeros(cat.n)
    for s in played:
        if s in cat.index:
            fresh[cat.index[s]] = FRESH_HEARD
    for s in played[-RECENT_WINDOW:]:
        if s in cat.index:
            penalty[cat.index[s]] = RECENT_PENALTY
    return fresh, penalty


def score_systems(cat: Catalog, taste, similar, fresh, penalty, mood, energy_level=None):
    """Score vectors of the three systems for one user and one mood (or None)."""
    w = cat.weights
    taste_only = (w["w_taste"] * taste + w["w_similar"] * similar + w["w_fresh"] * fresh
                  - w["w_recent"] * penalty)
    if mood in MOOD_TARGETS:
        mood_aware = taste_only + w["w_mood"] * cat.mood_match(mood, energy_level)
    else:
        mood_aware = taste_only.copy()
    return {"popularity": cat.popularity.copy(), "taste": np.round(taste_only, 3), "mood": np.round(mood_aware, 3)}


def batch_order(cat: Catalog, pool: np.ndarray, scores: np.ndarray, affinity: dict, region_pref="all") -> np.ndarray:
    """The suggestion list the engine would make from the pool, best first: songs of the chosen region
    rank ahead, and of 20 places 16 go to the user's top 3 genres (and, before any history, to all
    genres) and 4 to other genres."""
    if region_pref == "all":
        in_region = np.ones(len(pool), dtype=bool)
    else:
        in_region = np.isin(cat.region[pool], REGION_GROUPS.get(region_pref, [region_pref]))
    order = np.lexsort((-scores[pool], ~in_region))           # region first, then score; stable
    ranked = pool[order]
    top_genres = {g for g, _ in sorted(affinity.items(), key=lambda x: -x[1])[:3]}
    explore = np.array([bool(top_genres) and cat.genre[i] not in top_genres for i in ranked], dtype=bool)
    chosen = set(ranked[~explore][:BATCH_FAMILIAR].tolist()) | set(ranked[explore][:BATCH_EXPLORE].tolist())
    for i in ranked.tolist():
        if len(chosen) >= BATCH_SIZE:
            break
        chosen.add(i)
    return np.array([i for i in ranked.tolist() if i in chosen], dtype=np.int64)
