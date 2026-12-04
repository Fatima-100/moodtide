"""
A90: Session-Based Song Embeddings (Item2Vec, 16-dim) for pgvector.
Learns which songs actually flow together in listening sessions.

Usage:
  python eval/train_item2vec.py --demo --out eval/out/phase2/item2vec.json
  python eval/train_item2vec.py --sessions eval/out/sessions.json --out eval/out/phase2/item2vec.json
"""
import argparse
import json
import math
import os
import random
from collections import defaultdict


def cooccurrence_svd_embeddings(sessions, dim=16, window=3, seed=42):
    """Lightweight deterministic Item2Vec-style embeddings (zero gensim dependency required)."""
    rng = random.Random(seed)
    vocab = sorted({s for sess in sessions for s in sess})
    idx = {s: i for i, s in enumerate(vocab)}
    n = len(vocab)
    if n == 0:
        return {}

    # Initialize unit vectors and run Skip-Gram-like co-occurrence smoothing
    vecs = [[rng.gauss(0, 0.25) for _ in range(dim)] for _ in range(n)]
    co = defaultdict(float)
    for sess in sessions:
        for i, s1 in enumerate(sess):
            for j in range(max(0, i - window), min(len(sess), i + window + 1)):
                if i == j:
                    continue
                co[(idx[s1], idx[sess[j]])] += 1.0 / abs(i - j)

    lr = 0.05
    for _epoch in range(15):
        for (i, j), weight in co.items():
            dot = sum(vecs[i][d] * vecs[j][d] for d in range(dim))
            pred = 1.0 / (1.0 + math.exp(-max(-10, min(10, dot))))
            grad = lr * min(weight, 3.0) * (1.0 - pred)
            for d in range(dim):
                vi, vj = vecs[i][d], vecs[j][d]
                vecs[i][d] = vi + grad * vj
                vecs[j][d] = vj + grad * vi

    out = {}
    for s, i in idx.items():
        norm = math.sqrt(sum(x * x for x in vecs[i])) or 1.0
        out[s] = [round(x / norm, 5) for x in vecs[i]]
    return out


def demo_sessions():
    return [
        ["song_calm_1", "song_calm_2", "song_calm_3", "song_ghazal_1"],
        ["song_calm_2", "song_ghazal_1", "song_ghazal_2", "song_calm_3"],
        ["song_pop_1", "song_pop_2", "song_energetic_1", "song_pop_3"],
        ["song_energetic_1", "song_pop_2", "song_pop_3"],
    ] * 5


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--sessions", help="JSON file containing list of song_id sequences")
    p.add_argument("--out", default="eval/out/phase2/item2vec.json")
    p.add_argument("--dim", type=int, default=16)
    p.add_argument("--demo", action="store_true")
    args = p.parse_args()

    if args.demo or not args.sessions:
        sessions = demo_sessions()
    else:
        with open(args.sessions, encoding="utf-8") as f:
            sessions = json.load(f)

    embs = cooccurrence_svd_embeddings(sessions, dim=args.dim)
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump({"dim": args.dim, "songs": len(embs), "embeddings": embs}, f, indent=2)
    print(f"Exported {len(embs)} {args.dim}-dim session embeddings to {args.out}")
