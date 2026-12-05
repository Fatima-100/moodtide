# MoodTide Phase 2: The Next Song Brain (Technical Specification — A98)

## 1. Architecture Overview
Every autoplay request (`POST /api/next`) executes a 4-stage pipeline inside Node.js on free-tier hosting:

1. **Candidate Generation (~200 tracks):** Pulls active catalog tracks respecting hard safeguards BEFORE scoring:
   - **Devotional/Music Lock:** `content_type = 'islamic'` only transitions to `'islamic'`; `'music'` only to `'music'`.
   - **Variety & Cooldown:** Excludes the last 15 played/skipped songs and blocks an artist if they appeared in the last 2 plays.
   - **Library-Only Mode:** Optional user toggle restricting candidates to liked/playlisted tracks.
2. **8-Feature Scoring (`src/next-brain.js` & `src/ranker.js`):**
   - `transition_fit`: Blended Markov probability $P = \lambda P_{\text{user}} + (1-\lambda) P_{\text{global}}$, with $\lambda = \frac{n_{\text{user}}}{n_{\text{user}} + 20}$ over `(genre | energy_bucket | tempo_bucket)` states (`src/transitions.js`).
   - `taste`: $0.6 \times \text{genre\_affinity} + 0.4 \times \text{artist\_affinity}$.
   - `mood_intent_fit`: Audio feature + tag mood match aligned with the detected session intent (`focus`, `energise`, `wind_down`, `lift_mood`, `explore`, `comfort_replay`).
   - `context_fit`, `freshness`, `social_proof`, `signup_prior` (with `relationship_status` strictly opt-in, adult-only, and capped at `+0.05`), and `skip_risk` (immediate session penalty on `< 10s` quick skips).
   - **Online A/B:** Users are deterministically split between `brain_v1_weighted` and `ranker_v1` (Logistic Regression trained offline via `eval/train_ranker.py` and executed in pure JS in `< 2 ms`).
3. **Adaptive 80/20 & Contextual Bandit (`src/adaptive-explore.js`):**
   - Users are assigned to `fixed` (`0.20`), `adaptive` (nightly `±0.02` step in `[0.10, 0.35]` based on 30-item exploration acceptance), or `bandit` (Beta-Bernoulli Thompson Sampling over arms `{0.10, 0.20, 0.30}` per `(intent, time_bucket)`).
   - Low-confidence safeguard: when confidence `< 0.40`, exploration is disabled and the safest familiar track is played.
4. **Decision Logging & Evaluation (`next_decisions`, `eval/run_phase2.py`, `GET /api/admin/experiments/phase2`):**
   - Logs top-10 candidates, feature vectors, cohort, and real outcomes (`completed`, `liked`, `quick_skip`, `skip`) to power both offline ablation studies and live 95% CI A/B dashboards.
