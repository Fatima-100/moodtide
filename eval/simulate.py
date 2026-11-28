"""
Simulated listeners for the evaluation harness.

WHY: before the beta there are too few real events to evaluate anything. Simulated users let you
check that export -> split -> scoring -> metrics -> charts runs end to end and reruns identically.

WHAT THEY ARE NOT: evidence. The users' tastes are invented here, so a result on them says
nothing about real listeners. The harness reports them in a separate, labelled section.

How a simulated user behaves
- has favourite genres (2 to 3 high, the rest low) and a personal mood -> (energy, happiness) target
  that is a noisy copy of the base targets below (deliberately not identical to scoring.MOOD_TARGETS);
- opens sessions at times of day with typical moods, checks in, and is shown 10 songs by a
  NON-personalised logging policy (60 % popularity-weighted, 40 % uniform), so neither system
  being evaluated gets an unfair exposure advantage;
- plays or skips each song with a probability that depends on genre fit, mood fit, popularity and noise.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from scoring import MOODS

# the simulation's own idea of what each mood wants: (energy, happiness)
TRUE_TARGETS = {
    "happy": (0.75, 0.80),
    "calm": (0.25, 0.50),
    "sad": (0.30, 0.20),
    "energetic": (0.85, 0.65),
    "stressed": (0.35, 0.35),
}
HOUR_MOODS = {  # typical moods by period of day
    "morning": ["calm", "happy", "stressed"],
    "afternoon": ["energetic", "stressed", "happy"],
    "evening": ["calm", "happy", "sad"],
    "night": ["sad", "calm", "stressed"],
}
PERIOD_HOURS = {"morning": (7, 11), "afternoon": (13, 17), "evening": (18, 21), "night": (22, 23)}


def _sigmoid(x):
    return 1.0 / (1.0 + np.exp(-x))


def simulate(cat, out_dir, n_users=60, days=21, seed=42, songs_per_session=10):
    rng = np.random.default_rng(seed)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    n_genres = cat.G.shape[1]
    pop = cat.popularity
    pop_w = (pop + 0.05) / (pop + 0.05).sum()
    pop_z = (pop - pop.mean()) / (pop.std() + 1e-9)
    start = pd.Timestamp("2026-10-01", tz="UTC")

    events, ratings, checkins, users = [], [], [], []
    for ui in range(n_users):
        uid = f"sim_{ui + 1:04d}"
        users.append({"user_id": uid, "experiment_group": "AB"[ui % 2], "created_at": start.isoformat()})

        genre_pref = rng.uniform(0.10, 0.40, size=n_genres)
        fav = rng.choice(n_genres, size=min(n_genres, int(rng.integers(2, 4))), replace=False)
        genre_pref[fav] = rng.uniform(0.80, 1.00, size=len(fav))
        song_genre_pref = cat.G_mean @ genre_pref
        mood_sens = rng.uniform(0.3, 1.0)
        targets = {m: np.clip(np.array(TRUE_TARGETS[m]) + rng.normal(0, 0.08, 2), 0.02, 0.98) for m in MOODS}
        mood_mix = {p: rng.dirichlet(np.ones(3) * 2.0) for p in HOUR_MOODS}
        fit = {m: 1.0 - np.sqrt(((cat.energy - t[0]) ** 2 + (cat.happiness - t[1]) ** 2) / 2.0)
               for m, t in targets.items()}

        for day in range(days):
            for _ in range(int(rng.integers(1, 4))):
                period = rng.choice(list(HOUR_MOODS))
                mood = rng.choice(HOUR_MOODS[period], p=mood_mix[period])
                h0, h1 = PERIOD_HOURS[period]
                t = start + pd.Timedelta(days=day, hours=int(rng.integers(h0, h1 + 1)), minutes=int(rng.integers(0, 50)))
                checkins.append({"user_id": uid, "mood_label": mood, "checked_at": t.isoformat()})
                t += pd.Timedelta(minutes=1)

                n_pop = int(round(songs_per_session * 0.6))
                shown = np.unique(np.concatenate([
                    rng.choice(cat.n, size=n_pop, replace=False, p=pop_w),
                    rng.choice(cat.n, size=songs_per_session - n_pop, replace=False)]))
                rng.shuffle(shown)
                for pos, si in enumerate(shown):
                    sid = cat.song_ids[si]
                    logit = (4.0 * (song_genre_pref[si] - 0.5)
                             + mood_sens * 5.0 * (fit[mood][si] - 0.6)
                             + 0.5 * pop_z[si] - 0.2 + rng.normal(0, 0.6))
                    p_play = _sigmoid(logit)
                    events.append({"user_id": uid, "event_type": "impression", "song_id": sid, "created_at": t.isoformat()})
                    events.append({"user_id": uid, "event_type": "play_start", "song_id": sid, "created_at": t.isoformat()})
                    if rng.random() < p_play:
                        t += pd.Timedelta(minutes=3)
                        events.append({"user_id": uid, "event_type": "play_end", "song_id": sid, "created_at": t.isoformat()})
                        if rng.random() < 0.25 * p_play:
                            events.append({"user_id": uid, "event_type": "like", "song_id": sid, "created_at": t.isoformat()})
                        if rng.random() < 0.10:
                            stars = int(np.clip(round(1 + 4 * p_play + rng.normal(0, 0.5)), 1, 5))
                            ratings.append({"user_id": uid, "song_id": sid, "stars": stars, "rated_at": t.isoformat()})
                    else:
                        t += pd.Timedelta(seconds=int(rng.integers(5, 40)))
                        events.append({"user_id": uid, "event_type": "skip", "song_id": sid, "created_at": t.isoformat()})
                    t += pd.Timedelta(seconds=10)

    pd.DataFrame(events).to_csv(out_dir / "events.csv", index=False)
    pd.DataFrame(ratings).to_csv(out_dir / "ratings.csv", index=False)
    pd.DataFrame(checkins).to_csv(out_dir / "mood_checkins.csv", index=False)
    pd.DataFrame(users).to_csv(out_dir / "users.csv", index=False)
    print(f"Simulated {n_users} users over {days} days: {len(events)} events, {len(ratings)} ratings, "
          f"{len(checkins)} check-ins -> {out_dir}")
