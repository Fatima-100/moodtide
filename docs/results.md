# MoodTide Evaluation Results & Evidence (Task A49)

> Ready for Person B to paste directly into the final report and presentation slides.
> Algorithm formulas and default constants are in [docs/algorithm.md](algorithm.md).
> Charts are in `eval/out/hit_rate.png`, `eval/out/ndcg.png`, and `eval/out/skip_rate.png`.

---

## 1. Catalog Coverage (A35)

From [docs/a35-catalog-targets.txt](a35-catalog-targets.txt) (2026-11-28):

- **Total active tracks (excluding demo songs):** **2,508** (target: 1,450) — 2,218 YouTube, 290 Jamendo.
- **Category coverage:** All 15 planned categories exceed the 60-track minimum (range: 74 Punjabi Folk to 211 K-Pop); all 12 additional genres/Islamic categories are non-empty.
- **Mood candidate coverage (music tracks with mood match > 0.75, target $\ge 80$):**
  - `happy`: **481**, `energetic`: **469**, `calm`: **421**, `stressed`: **99**, `sad`: **95**.
- **Link health:** 0 dead Jamendo streams on automated HEAD check; 0 duplicate artist+title pairs.

---

## 2. Audio Feature Measurement Check (A36)

Measured with `librosa` on legally processable non-YouTube tracks (`feature_source = 'measured'`; see [docs/features.md](features.md)):

- **Human listening check (20-track random sample):** **16 / 20 (80%) agreement** between human calm/energetic judgement and measured energy.
- **Error pattern:** All 4 mismatches were human-judged `calm` but measured `energetic` (3 borderline between `0.51` and `0.57`, 1 at `0.83`), indicating RMS + onset strength slightly overestimates energy on some loud-mastered calm tracks.

---

## 3. Offline Evaluation Harness (A38)

Reproducible run (`python eval/run.py`, fixed `--seed 42`, top-10 ranking, 100 sampled negatives per session, 80/20 per-user time split, minimum 20 interactions per user). Identical-rerun determinism is verified by `eval/test_eval.py`.

### Real Beta Users
- **Users evaluated:** **0** (0 users with $\ge 20$ interactions in the hosted database as of 2026-12-01, because the public frontend beta has not launched yet).
- Once beta traffic is collected, re-run:
  ```powershell
  python eval/run.py export
  python eval/run.py --no-simulated
  python eval/ab_ci.py --no-simulated
  ```

### Simulated Users (Pipeline Verification Only — Not Real-User Evidence)
> **Important:** Simulated listeners (`eval/simulate.py`, 60 users, 488 test sessions) prove that the export, split, ranking, bootstrap CI, and chart pipeline works end-to-end. **Never cite simulated numbers as evidence of real human listener preference.**

| System | Users | Hit rate @10 (95% CI) | NDCG @10 (95% CI) | Skip rate (95% CI, lower is better) |
|---|---:|---|---|---|
| Popularity only | 60 | 0.462 [0.415, 0.508] | 0.114 [0.099, 0.129] | 0.471 [0.424, 0.519] |
| Taste only (Cohort A) | 60 | 0.464 [0.417, 0.514] | 0.116 [0.100, 0.132] | 0.252 [0.193, 0.313] |
| Mood-aware (Cohort B) | 60 | 0.469 [0.423, 0.516] | 0.114 [0.098, 0.129] | 0.270 [0.215, 0.328] |

Paired user-level differences (95% bootstrap CI over 2,000 resamples):

| Comparison | Hit rate @10 | NDCG @10 | Skip rate (negative = better) |
|---|---|---|---|
| Mood minus Taste | +0.005 [-0.042, +0.054] | -0.002 [-0.015, +0.011] | +0.019 [-0.039, +0.073] |
| Mood minus Popularity | +0.007 [-0.042, +0.056] | -0.001 [-0.017, +0.015] | **-0.200 [-0.260, -0.139]** |
| Taste minus Popularity | +0.002 [-0.061, +0.066] | +0.001 [-0.018, +0.020] | **-0.219 [-0.286, -0.151]** |

Charts generated in `eval/out/`:
- `eval/out/hit_rate.png`
- `eval/out/ndcg.png`
- `eval/out/skip_rate.png`

---

## 4. A/B Experiment Completion Rate & 95% Confidence Intervals

Computed by `python eval/ab_ci.py` using both a pooled two-proportion 95% Wald interval and a 2,000-resample user-clustered bootstrap 95% CI on `completion_rate = play_end / (play_end + skip)`:

- **Live Beta (Real Users):** Cohort A = **0 users (0 plays)**, Cohort B = **0 users (0 plays)**. No live A/B claim can be made until real beta users are onboarded via Person B's deployed frontend.
- **Simulated A/A Sanity Check (30 Cohort A vs 30 Cohort B, 24,993 plays):** Because `simulate.py` logs both cohorts under the same neutral policy, the true difference is 0; both intervals contain 0 as expected:
  - Cohort A completion rate: `0.4163` (5,138 / 12,341)
  - Cohort B completion rate: `0.4108` (5,197 / 12,652)
  - Difference ($p_B - p_A$), pooled Wald 95% CI: **`-0.0056 [-0.0178, +0.0066]`**
  - Difference (user-clustered bootstrap 95% CI): **`-0.0066 [-0.0272, +0.0143]`**

---

## 5. System Performance & Reliability (A43–A45)

- **Load tests on Render free tier + Neon free tier (50 concurrent users, 120 s):**
  - `GET /api/songs?limit=20`: median **463 ms**, p95 **754 ms** (**PASS**, < 800 ms target).
  - `GET /api/suggestions`: median **933 ms**, p95 **1,212 ms** (CPU-bound on Render free tier; DB queries take ~15 ms in Neon).
  - `POST /api/checkins`: 3 users median **714 ms** / p95 **1,023 ms**; 50 concurrent users saturated Render free CPU (56% 502s). Added `CATALOG_CACHE_SECONDS=60` and 8 s DB connect timeout.
- **Backups & restore (A44):** Restored 43 tables / 33,527 rows / 2,859 songs into a clean Postgres 16 container in **13 s** with demo login verified.
- **Monitoring & outage drill (A45):** UptimeRobot alerted within 10 minutes on deliberate Render suspension (down email 05:07, recovery email 05:17).

---

## 6. Honest Limitations

1. **No real-user beta sample yet:** Live A/B and offline real-user metrics currently have 0 beta users because the frontend deployment and beta recruitment are pending. Simulated numbers validate the pipeline only and must not be presented as human-subject results.
2. **YouTube audio cannot be analysed:** Because downloading YouTube audio violates YouTube's terms, the 2,218 YouTube tracks retain estimated/tag-derived audio features rather than `librosa` measurements.
3. **Happiness is a proxy:** Musical valence/happiness cannot be measured reliably from raw audio alone; `extract.py` combines key mode (Krumhansl-Kessler), spectral centroid, tempo, and crowd tags as an approximation, and `w_tag` also reads tags in the recommender (double-counting tag influence on measured tracks).
4. **Collaborative filtering not attempted (A47):** Item-based CF requires a few thousand real plays; with 0 beta plays it was responsibly deferred and documented in [docs/collaborative-filtering.md](collaborative-filtering.md).
5. **Audius deferred (A13):** Audius tracks were not imported pending written permission; catalog targets were met with YouTube + Jamendo.
6. **Free-tier hosting ceiling:** Render's free CPU saturates at 50 concurrent check-ins/s; sufficient for a course beta, but production scale requires a paid instance.
