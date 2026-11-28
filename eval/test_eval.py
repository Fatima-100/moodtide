"""Run with:  python -m pytest eval/test_eval.py -q   (needs numpy, pandas, matplotlib, pytest)"""
import hashlib
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import run  # noqa: E402
from scoring import MOODS, Catalog  # noqa: E402


def make_demo_data(folder: Path, n_songs=400, seed=7):
    """Small made-up catalog in the same CSV layout as 'run.py export'."""
    rng = np.random.default_rng(seed)
    folder.mkdir(parents=True, exist_ok=True)
    ids = [f"s{i:04d}" for i in range(n_songs)]
    pd.DataFrame({"song_id": ids, "popularity": rng.integers(0, 100, n_songs),
                  "region": "international", "content_type": "music"}).to_csv(folder / "songs.csv", index=False)
    pd.DataFrame({"song_id": ids, "energy": rng.uniform(0, 1, n_songs), "happiness": rng.uniform(0, 1, n_songs),
                  "tempo": 100, "danceability": 0.5, "acousticness": 0.5,
                  "feature_source": "estimated"}).to_csv(folder / "song_features.csv", index=False)
    pd.DataFrame([{"song_id": s, "genre_id": f"g{rng.integers(0, 8)}"} for s in ids]).to_csv(folder / "song_genres.csv", index=False)
    tags = ["chill", "party", "sad", "devotional", "upbeat"]
    pd.DataFrame([{"song_id": s, "tag": rng.choice(tags), "weight": 1.0} for s in ids]).to_csv(folder / "song_tags.csv", index=False)
    pd.DataFrame([{"tag": "chill", "mood": "calm", "weight": 1.0}, {"tag": "party", "mood": "energetic", "weight": 1.0},
                  {"tag": "sad", "mood": "sad", "weight": 1.0}, {"tag": "devotional", "mood": "calm", "weight": 0.8},
                  {"tag": "upbeat", "mood": "happy", "weight": 1.0}]).to_csv(folder / "tag_mood_map.csv", index=False)
    pd.DataFrame([{"weight_name": "w_taste", "weight_value": 0.35}, {"weight_name": "w_mood", "weight_value": 0.30},
                  {"weight_name": "w_similar", "weight_value": 0.15}, {"weight_name": "w_fresh", "weight_value": 0.10},
                  {"weight_name": "w_recent", "weight_value": 0.10}, {"weight_name": "w_tag", "weight_value": 0.40}]
                 ).to_csv(folder / "scoring_weights.csv", index=False)
    # real-data files: empty but with headers
    pd.DataFrame(columns=["user_id", "event_type", "song_id", "created_at"]).to_csv(folder / "events.csv", index=False)
    pd.DataFrame(columns=["user_id", "song_id", "stars", "rated_at"]).to_csv(folder / "ratings.csv", index=False)
    pd.DataFrame(columns=["user_id", "mood_label", "checked_at"]).to_csv(folder / "mood_checkins.csv", index=False)
    pd.DataFrame(columns=["user_id", "experiment_group", "created_at"]).to_csv(folder / "users.csv", index=False)


def digest(folder: Path):
    h = hashlib.sha256()
    for name in ["results_simulated.csv", "differences_simulated.csv", "sessions_simulated.csv"]:
        h.update((folder / name).read_bytes())
    return h.hexdigest()


def test_metric_functions():
    top = [3, 1, 4, 9, 7, 0, 2, 5, 6, 8]
    assert run.hit_at_k(top, {4}, 10) == 1.0
    assert run.hit_at_k(top, {99}, 10) == 0.0
    assert run.ndcg_at_k(top, {3}, 10) == pytest.approx(1.0)                 # best possible
    assert run.ndcg_at_k(top, {4}, 10) == pytest.approx(1 / np.log2(4))      # rank 3
    assert run.ndcg_at_k(top, {3, 1}, 2) == pytest.approx(1.0)
    assert run.skip_rate_at_k(top, {3}, {1}, 10) == pytest.approx(0.5)
    assert np.isnan(run.skip_rate_at_k(top, {77}, {88}, 10))


def test_sessions_and_split():
    ev = pd.DataFrame({
        "user_id": ["u"] * 6,
        "event_type": ["play_end", "skip", "like", "play_end", "play_end", "skip"],
        "song_id": ["a", "b", "c", "d", "a", "e"],
        "created_at": ["2026-10-01T10:00:00Z", "2026-10-01T10:05:00Z", "2026-10-01T10:10:00Z",
                       "2026-10-02T10:00:00Z", "2026-10-03T10:00:00Z", "2026-10-03T10:05:00Z"]})
    rt = pd.DataFrame(columns=["user_id", "song_id", "stars", "rated_at"])
    inter = run.build_interactions(ev, rt, gap_minutes=30)
    assert inter["session"].tolist() == [0, 0, 0, 1, 2, 2]
    assert dict(zip(inter["song_id"], inter["label"]))["c"] == "strong"
    train, test = run.split_by_time(inter, 0.8)
    assert set(train["session"]) == {0, 1} and set(test["session"]) == {2}   # 80 % mark falls in session 2


def test_skip_beats_play_for_same_song_and_session():
    ev = pd.DataFrame({"user_id": ["u", "u"], "event_type": ["play_end", "skip"], "song_id": ["a", "a"],
                       "created_at": ["2026-10-01T10:00:00Z", "2026-10-01T10:01:00Z"]})
    inter = run.build_interactions(ev, pd.DataFrame(columns=["user_id", "song_id", "stars", "rated_at"]))
    assert inter["label"].tolist() == ["neg"]


def test_full_pipeline_is_repeatable(tmp_path):
    data = tmp_path / "data"
    make_demo_data(data)
    run.main(["simulate", "--data", str(data), "--sim-users", "25", "--sim-days", "12", "--seed", "42"])
    out1, out2 = tmp_path / "out1", tmp_path / "out2"
    run.main(["--data", str(data), "--out", str(out1), "--seed", "42"])
    run.main(["--data", str(data), "--out", str(out2), "--seed", "42"])
    assert digest(out1) == digest(out2)
    res = pd.read_csv(out1 / "results_simulated.csv")
    assert set(res["system"]) == {"popularity", "taste", "mood"}
    for m in ["hit_rate", "ndcg", "skip_rate"]:
        assert res[m].between(0, 1).all()
    assert (out1 / "hit_rate.png").exists() and (out1 / "summary.md").exists()
    assert not (out1 / "results_real.csv").exists()          # no real events in the demo data
    # a different seed samples different negatives, so numbers may change but the files still build
    out3 = tmp_path / "out3"
    run.main(["--data", str(data), "--out", str(out3), "--seed", "7"])
    assert (out3 / "results_simulated.csv").exists()


def test_mood_system_equals_taste_without_checkin():
    cat_dir = Path(__file__).parent  # unused; build catalog from demo data in memory
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        make_demo_data(Path(d))
        cat = run.load_catalog(Path(d))
    from scoring import score_systems
    taste = np.full(cat.n, 0.5)
    sc = score_systems(cat, taste, np.zeros(cat.n), np.ones(cat.n), None)
    assert np.allclose(sc["taste"], sc["mood"])
    sc2 = score_systems(cat, taste, np.zeros(cat.n), np.ones(cat.n), "calm")
    assert not np.allclose(sc2["taste"], sc2["mood"])
