"""
Python version of the MoodTide scoring components, used only by the offline
evaluation harness (eval/run.py).

IMPORTANT: this file re-implements the ideas in moodtide-backend/server/src/engine.js
so the three systems can be replayed on historical data. Every constant that
should match engine.js is in the block below. If engine.js changes (mood targets,
taste update rule, freshness definition), change it here too, or the evaluation
measures a different engine from the one you deploy.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

MOODS = ["happy", "calm", "sad", "energetic", "stressed"]

# ---- constants that must mirror engine.js (check these first) -----------------
# (energy, happiness) target for each mood, used for the feature part of mood match
MOOD_TARGETS = {
    "happy": (0.70, 0.85),
    "calm": (0.20, 0.55),
    "sad": (0.25, 0.15),
    "energetic": (0.90, 0.70),
    "stressed": (0.30, 0.30),
}
# Used only if scoring_weights.csv is missing a row
DEFAULT_WEIGHTS = {
    "w_taste": 0.35,
    "w_mood": 0.30,
    "w_similar": 0.15,
    "w_fresh": 0.10,
    "w_recent": 0.10,   # not used offline: songs the user already played are excluded
    "w_tag": 0.40,      # mood_match = (1 - w_tag) * feature score + w_tag * tag score
}
# Taste update values: how much one interaction moves a genre affinity
TASTE_VALUE = {"pos": 1.0, "strong": 2.0, "neg": -1.0}
NEIGHBOURS = 20  # similar users used for the similar-users score
# -------------------------------------------------------------------------------


class Catalog:
    """Song-level matrices built once from the exported catalog CSVs."""

    def __init__(self, songs, features, song_genres, song_tags, tag_mood_map, weights):
        feats = features[["song_id", "energy", "happiness"]]
        df = songs.merge(feats, on="song_id", how="inner").sort_values("song_id").reset_index(drop=True)
        self.song_ids = df["song_id"].astype(str).to_numpy()
        self.index = {s: i for i, s in enumerate(self.song_ids)}
        self.n = len(df)
        self.popularity = (df["popularity"].astype(float).to_numpy() / 100.0)
        energy = df["energy"].astype(float).to_numpy()
        happiness = df["happiness"].astype(float).to_numpy()
        self.energy, self.happiness = energy, happiness

        w = dict(DEFAULT_WEIGHTS)
        for _, r in weights.iterrows():
            w[str(r["weight_name"])] = float(r["weight_value"])
        self.weights = w

        # genre matrix (rows = songs)
        sg = song_genres[song_genres["song_id"].astype(str).isin(self.index)]
        genres = sorted(sg["genre_id"].astype(str).unique())
        self.genre_index = {g: i for i, g in enumerate(genres)}
        G = np.zeros((self.n, max(len(genres), 1)), dtype=np.float64)
        for s, g in zip(sg["song_id"].astype(str), sg["genre_id"].astype(str)):
            G[self.index[s], self.genre_index[g]] = 1.0
        self.G = G
        self.G_mean = G / np.maximum(G.sum(axis=1, keepdims=True), 1.0)

        # tag score per mood: sum(w_song_tag * w_map) / sum(w_song_tag) over mapped tags
        T = np.full((self.n, len(MOODS)), np.nan)
        st = song_tags[song_tags["song_id"].astype(str).isin(self.index)].copy()
        st["song_id"] = st["song_id"].astype(str)
        if "weight" not in st.columns:
            st["weight"] = 1.0
        mapped = st.merge(tag_mood_map, on="tag", how="inner", suffixes=("_st", "_map"))
        if len(mapped):
            mapped["prod"] = mapped["weight_st"].astype(float) * mapped["weight_map"].astype(float)
            num = mapped.groupby(["song_id", "mood"])["prod"].sum().unstack(fill_value=0.0)
            den = (mapped.drop_duplicates(["song_id", "tag"])
                   .groupby("song_id")["weight_st"].sum().astype(float))
            for song_id, row in num.iterrows():
                d = den.loc[song_id]
                if d <= 0:
                    continue
                for j, m in enumerate(MOODS):
                    T[self.index[song_id], j] = row.get(m, 0.0) / d
        self.tag_scores = np.clip(T, 0.0, 1.0)

        # mood match vector for each mood
        self.mood_match = {}
        w_tag = w["w_tag"]
        for j, m in enumerate(MOODS):
            te, th = MOOD_TARGETS[m]
            feat = 1.0 - np.sqrt(((energy - te) ** 2 + (happiness - th) ** 2) / 2.0)
            tag = self.tag_scores[:, j]
            self.mood_match[m] = np.where(np.isnan(tag), feat, (1.0 - w_tag) * feat + w_tag * tag)


def taste_vector(cat: Catalog, train_rows) -> np.ndarray:
    """Taste score (0..1) for every song from one user's training interactions."""
    aff = np.zeros(cat.G.shape[1])
    for song_id, label in train_rows:
        i = cat.index.get(song_id)
        if i is not None:
            aff += TASTE_VALUE[label] * cat.G[i]
    scale = max(1.0, float(np.max(np.abs(aff))))
    return 0.5 + 0.5 * (cat.G_mean @ aff) / scale


def similar_users_matrix(X: np.ndarray, k: int = NEIGHBOURS) -> np.ndarray:
    """X: users x songs binary matrix of training positives.
    Returns users x songs matrix: similarity-weighted share of the k nearest users who liked each song."""
    norms = np.linalg.norm(X, axis=1, keepdims=True)
    Xn = X / np.maximum(norms, 1e-9)
    S = Xn @ Xn.T
    np.fill_diagonal(S, 0.0)
    W = np.zeros_like(S)
    for u in range(S.shape[0]):
        if S.shape[0] <= 1:
            break
        top = np.argsort(-S[u], kind="stable")[:k]
        top = top[S[u, top] > 0]
        W[u, top] = S[u, top]
    denom = np.maximum(W.sum(axis=1, keepdims=True), 1e-9)
    return (W @ X) / denom


def freshness_vector(X: np.ndarray) -> np.ndarray:
    """1 = nobody in the training data has liked it, 0 = the most-liked song."""
    counts = X.sum(axis=0)
    return 1.0 - counts / max(counts.max(), 1.0)


def score_systems(cat: Catalog, taste, similar, fresh, mood):
    """Return the score vectors of the three systems for one user and one mood (or None)."""
    w = cat.weights
    popularity = cat.popularity.copy()
    taste_only = w["w_taste"] * taste + w["w_similar"] * similar + w["w_fresh"] * fresh
    if mood in cat.mood_match:
        mood_aware = taste_only + w["w_mood"] * cat.mood_match[mood]
    else:
        mood_aware = taste_only.copy()
    return {"popularity": popularity, "taste": taste_only, "mood": mood_aware}
