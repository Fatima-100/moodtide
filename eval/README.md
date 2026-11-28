# MoodTide offline evaluation (A38)

Replays the recommender on past listening history and compares three systems with numbers:

| System | What it ranks by |
|---|---|
| **Popularity only** | `songs.popularity` |
| **Taste only (cohort A)** | genre taste + similar users + freshness - recent penalty (`w_taste`, `w_similar`, `w_fresh`, `w_recent`) |
| **Mood-aware (cohort B)** | cohort A + mood match (`w_mood`) using the user's latest check-in |

## Run it (PowerShell, from the repo root)

```powershell
pip install -r eval/requirements.txt
$env:DATABASE_URL = $NEON            # the Neon connection string; never commit it
python eval/run.py export            # tables -> eval/data/*.csv (no emails or password hashes)
python eval/run.py simulate          # optional: simulated users -> eval/data/sim/
python eval/run.py                   # evaluate -> eval/out/
python -m pytest eval/test_eval.py -q
```

The seed is fixed (`--seed 42`). Running `python eval/run.py` twice gives identical CSV files
(a test checks this).

## What is measured

1. **Interactions.** From `events` and `ratings` of beta testers (admins, `@example.com` and `.invalid`
   accounts are left out):
   - *strong positive*: `like`, `add_to_playlist`, rating 4 or 5
   - *positive*: `play_end`, `replay`
   - *negative*: `skip`, rating 1 or 2
   - If one song has several signals in one session, the order is strong positive, then negative, then positive.
2. **Sessions.** A new session starts after 30 minutes without activity (`--session-gap`).
3. **Time split.** For each user, the first 80 % of interactions are training data and the rest are test
   data. A session is never cut in half: the session containing the 80 % mark goes to test. Users with fewer
   than 20 interactions are left out (`--min-interactions`).
4. **Ranking.** For every test session that has at least one positive, each system ranks a pool made of:
   the songs the user played or liked in that session, the songs they skipped, and 100 random songs the user
   never touched. Songs seen in training are excluded.
5. **Mood.** The mood for a session is what the user last told us before it (a check-in or a "not my mood"
   correction), at most 6 hours old. A check-in's energy level nudges the target, as in the app. Without
   one, the mood-aware system falls back to the taste-only score.
6. **List building.** For cohorts A and B the pool is ordered as the app builds a batch: songs of the user's
   chosen region first, then by score, with at most 4 of 20 places for genres outside the top 3 (unless
   there are not enough others). Songs with equal scores are put in random order (fixed by the seed).

### Metrics (top 10 of the pool)

- **Hit rate @10.** 1 if at least one song the user played or liked in that session is in the top 10, else 0.
- **NDCG @10.** Like hit rate, but rewards putting the user's songs near the top: each hit counts
  `1 / log2(rank + 1)`, divided by the best possible total. 1 is perfect, 0 is no hits.
- **Skip rate.** Among the top-10 songs the user gave feedback on in that session, the share that were skipped.
  Lower is better. A session where none of the top 10 has feedback has no skip rate and is left out of this average.

Per-session values are averaged per user first, then across users. Brackets show a 95 % bootstrap interval over
users. `differences_*.csv` gives paired differences (same users, two systems) with their own intervals; use those
when you claim one system beats another.

## Outputs (`eval/out/`)

`summary.md`, `results_<group>.csv`, `differences_<group>.csv`, `sessions_<group>.csv` (every evaluated session,
for auditing), `hit_rate.png`, `ndcg.png`, `skip_rate.png`, `run_info.json` (seed, weights, counts).
Groups are `real` and `simulated`; they are never mixed. Use `--no-simulated` to leave simulated users out.

## Read this before quoting a number

- **Simulated users prove the pipeline, not the algorithm.** `simulate.py` invents tastes, so its results say
  nothing about real listeners. Cite only the `real` group in the report.
- **Exposure bias.** Real users could only react to songs the live engine showed them, so logged feedback favours
  what that engine already preferred. The sampled pool reduces this but does not remove it.
- **Sampled negatives.** The 100 random songs may contain songs the user would have liked. This affects all
  three systems equally, but absolute numbers are higher than they would be against the full catalog; compare
  systems, not the raw values.
- **Small samples.** With a few users the intervals are very wide. The report warns below 10 users.
- **The scoring here is a copy.** `scoring.py` re-implements `engine.js`. A test checks the mood targets,
  fallback weights and batch sizes against it; formula changes in `engine.js` must be copied by hand.
- **Differences from the live app.** Taste starts empty and is rebuilt from training events only (onboarding
  answers are not replayed). Without a recent check-in the app guesses a mood from listening history; the
  harness does not. Similar users are computed from training ratings; the app uses the last
  `computeUserSimilarity` run. Freshness and the recent penalty are the same for every candidate here,
  because songs heard in training are excluded.
- **Offline is not an A/B test.** Real cohort A and B results come from the live experiment (A49).

## Files

`run.py` (export, evaluate, simulate), `scoring.py` (three systems), `simulate.py` (simulated listeners),
`test_eval.py` (tests, including the identical-rerun check), `requirements.txt`.
