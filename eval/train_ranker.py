"""
A89: Offline Learned ML Ranker Trainer (Logistic Regression -> pure JSON).
Exports models/ranker_v1.json for zero-cost pure-JS inference inside Node.js.

Usage:
  python eval/train_ranker.py --csv eval/out/next_decisions.csv --out moodtide-backend/server/models/ranker_v1.json
  python eval/train_ranker.py --demo   # runs on synthetic data to verify pipeline
"""
import argparse
import json
import math
import os
from datetime import datetime, timezone

FEATURES = [
    "transition_fit", "taste", "mood_intent_fit", "context_fit",
    "freshness", "social_proof", "signup_prior", "skip_risk",
]


def load_rows_from_csv(path):
    import csv
    X, y = [], []
    with open(path, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            outcome = row.get("outcome", "")
            if outcome not in ("completed", "liked", "skip", "quick_skip"):
                continue
            feat = json.loads(row["features"]) if "features" in row else row
            X.append([float(feat.get(k, 0.0)) for k in FEATURES])
            y.append(1 if outcome in ("completed", "liked") else 0)
    return X, y


def synthetic_rows(n=400):
    import random
    rng = random.Random(42)
    X, y = [], []
    for _ in range(n):
        f = [rng.random() for _ in FEATURES]
        logit = -0.4 + 0.8 * f[0] + 0.9 * f[1] + 0.7 * f[2] + 0.3 * f[3] + 0.25 * f[4] + 0.25 * f[5] + 0.2 * f[6] - 1.2 * f[7]
        prob = 1.0 / (1.0 + math.exp(-logit))
        X.append(f)
        y.append(1 if rng.random() < prob else 0)
    return X, y


def train_and_export(X, y, out_path):
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import roc_auc_score, log_loss
    from sklearn.model_selection import TimeSeriesSplit
    from sklearn.preprocessing import StandardScaler
    import numpy as np

    X_arr = np.asarray(X, dtype=float)
    y_arr = np.asarray(y, dtype=int)

    tscv = TimeSeriesSplit(n_splits=5)
    aucs, losses = [], []
    for tr, te in tscv.split(X_arr):
        if len(set(y_arr[te])) < 2 or len(set(y_arr[tr])) < 2:
            continue
        sc = StandardScaler().fit(X_arr[tr])
        clf = LogisticRegression(max_iter=500, C=1.0).fit(sc.transform(X_arr[tr]), y_arr[tr])
        probs = clf.predict_proba(sc.transform(X_arr[te]))[:, 1]
        aucs.append(roc_auc_score(y_arr[te], probs))
        losses.append(log_loss(y_arr[te], probs))

    scaler = StandardScaler().fit(X_arr)
    model = LogisticRegression(max_iter=500, C=1.0).fit(scaler.transform(X_arr), y_arr)

    payload = {
        "version": "ranker_v1",
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "samples": int(len(y_arr)),
        "cv_roc_auc": round(float(np.mean(aucs)), 4) if aucs else None,
        "cv_log_loss": round(float(np.mean(losses)), 4) if losses else None,
        "bias": round(float(model.intercept_[0]), 4),
        "means": {k: round(float(m), 4) for k, m in zip(FEATURES, scaler.mean_)},
        "stds": {k: round(float(s), 4) for k, s in zip(FEATURES, scaler.scale_)},
        "weights": {k: round(float(w), 4) for k, w in zip(FEATURES, model.coef_[0])},
    }
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)
    print(f"Exported {out_path} (samples={payload['samples']}, cv_auc={payload['cv_roc_auc']})")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--csv", help="Path to next_decisions CSV export")
    p.add_argument("--out", default="moodtide-backend/server/models/ranker_v1.json")
    p.add_argument("--demo", action="store_true", help="Train on synthetic data")
    args = p.parse_args()
    X, y = synthetic_rows() if args.demo or not args.csv else load_rows_from_csv(args.csv)
    train_and_export(X, y, args.out)
