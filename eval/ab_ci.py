#!/usr/bin/env python3
"""
Compute 95% confidence intervals for the difference in track completion rate
between Cohort B (mood-aware) and Cohort A (taste-only) (task A49).

Usage (from repo root):
    python eval/ab_ci.py                 # evaluates eval/data (real) and eval/data/sim (simulated)
    python eval/ab_ci.py --no-simulated  # real users only
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
Z_95 = 1.959963984540054


def two_proportion_ci(k_b: int, n_b: int, k_a: int, n_a: int) -> dict:
    """95% Wald confidence interval for p_B - p_A (pooled over plays)."""
    if n_a == 0 or n_b == 0:
        return {"p_a": None, "p_b": None, "diff": None, "ci_lo": None, "ci_hi": None}
    p_a = k_a / n_a
    p_b = k_b / n_b
    diff = p_b - p_a
    se = math.sqrt((p_a * (1.0 - p_a)) / n_a + (p_b * (1.0 - p_b)) / n_b)
    return {
        "p_a": round(p_a, 4),
        "p_b": round(p_b, 4),
        "diff": round(diff, 4),
        "ci_lo": round(diff - Z_95 * se, 4),
        "ci_hi": round(diff + Z_95 * se, 4),
    }


def user_bootstrap_ci(rates_b: np.ndarray, rates_a: np.ndarray, seed: int = 42, n_boot: int = 2000) -> dict:
    """95% user-clustered bootstrap CI for mean(user completion rate B) - mean(user completion rate A)."""
    if len(rates_a) == 0 or len(rates_b) == 0:
        return {"mean_a": None, "mean_b": None, "diff": None, "ci_lo": None, "ci_hi": None}
    rng = np.random.default_rng(seed)
    idx_a = rng.integers(0, len(rates_a), size=(n_boot, len(rates_a)))
    idx_b = rng.integers(0, len(rates_b), size=(n_boot, len(rates_b)))
    diffs = rates_b[idx_b].mean(axis=1) - rates_a[idx_a].mean(axis=1)
    mean_a = float(rates_a.mean())
    mean_b = float(rates_b.mean())
    return {
        "mean_a": round(mean_a, 4),
        "mean_b": round(mean_b, 4),
        "diff": round(mean_b - mean_a, 4),
        "ci_lo": round(float(np.percentile(diffs, 2.5)), 4),
        "ci_hi": round(float(np.percentile(diffs, 97.5)), 4),
    }


def analyse_folder(folder: Path, seed: int = 42) -> dict:
    ev_path = folder / "events.csv"
    us_path = folder / "users.csv"
    if not ev_path.exists() or not us_path.exists():
        return {"available": False}

    events = pd.read_csv(ev_path)
    users = pd.read_csv(us_path)
    if events.empty or users.empty:
        return {"available": True, "users_a": 0, "users_b": 0, "plays_a": 0, "plays_b": 0}

    outcomes = events[events["event_type"].isin(["play_end", "skip"])].copy()
    if outcomes.empty:
        return {"available": True, "users_a": 0, "users_b": 0, "plays_a": 0, "plays_b": 0}

    outcomes["user_id"] = outcomes["user_id"].astype(str)
    users["user_id"] = users["user_id"].astype(str)
    merged = outcomes.merge(users[["user_id", "experiment_group"]], on="user_id", how="inner")
    merged["completed"] = (merged["event_type"] == "play_end").astype(int)

    a = merged[merged["experiment_group"] == "A"]
    b = merged[merged["experiment_group"] == "B"]

    per_user_a = a.groupby("user_id")["completed"].mean().to_numpy()
    per_user_b = b.groupby("user_id")["completed"].mean().to_numpy()

    return {
        "available": True,
        "users_a": int(a["user_id"].nunique()),
        "users_b": int(b["user_id"].nunique()),
        "plays_a": int(len(a)),
        "completed_a": int(a["completed"].sum()),
        "plays_b": int(len(b)),
        "completed_b": int(b["completed"].sum()),
        "pooled_wald_95ci": two_proportion_ci(int(b["completed"].sum()), len(b), int(a["completed"].sum()), len(a)),
        "user_bootstrap_95ci": user_bootstrap_ci(per_user_b, per_user_a, seed=seed),
    }


def main():
    p = argparse.ArgumentParser(description="Cohort A vs B completion-rate 95% CI (A49)")
    p.add_argument("--data", default=str(HERE / "data"))
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--no-simulated", dest="include_sim", action="store_false")
    args = p.parse_args()

    data = Path(args.data)
    out = {"real": analyse_folder(data, args.seed)}
    if args.include_sim:
        out["simulated"] = analyse_folder(data / "sim", args.seed)
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
