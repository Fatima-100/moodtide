# Usability Pilot & Recommendation Review (B16 / A21 Sign-Off)

- **Candidate revision reviewed:** `e5605aa` on `main` (branch `b/B16-B18-pilot-signoff-demo`)
- **Review date:** `2026-12-14`
- **Reviewers:** Member B (`B16`) & Member A (`A19`, `A21` design)

---

## 1. Honest Separation: Simulated Runs vs. Genuine Human Sessions

| Verification Stream | Sample / Denominator | Genuine Humans? | Observed Outcome |
| :--- | :--- | :--- | :--- |
| **Moderated Usability Pilot (`5`-session target)** | **`0` recruited sessions completed to date** | Yes (when executed) | **Pending pre-pilot field sessions** — template included in Section 5 below |
| **Playwright End-to-End Browser Journeys (`e2e/moodtide.spec.ts`)** | `19/19` automated Chromium specs (mocked API) | Simulated (CI) | `19/19` passing (`goal` switch mid-play, mood correction, skip limits, `support_handoff`, offline RTL safety, `360px`/`768px` layout) |
| **Vitest Unit & Component Suite (`src/test/frontend.test.tsx`)** | `69/69` unit & UI specs | Simulated (CI) | `69/69` passing (goal state, `client_event_id` retry, `playback_error` isolation, pathway & chat boundaries) |
| **Offline Goal Replay (`eval/replay-goals.mjs`)** | `train = 8`, `test = 2`, `positives = 2` (`sha256: 4fe48792fc782bb89444fada22af253d80c9497b6aa5dd82cd5d412f09f566e6`) | **No (`simulated: true`)** | `candidate_recall = 1`; `popularity NDCG@10 = 0.6309`; `weighted NDCG@10 = 0.6309`; `goal_v1 NDCG@10 = 1.0000` (arithmetic sanity check only) |

---

## 2. Recommendation & Telemetry Attribution Denominators

1. **Impression & Outcome Contract (`B5`–`B6`, `A8`):**
   - Zero-based `position` (`0..10000`), `decision_id` (nullable when `history_paused` or `habit_learning_enabled` is false), and deduplicated unique `client_event_id` (reused once on `5xx`/network retry) prevent double-counting.
   - Stream failures (`playback_error`) advance without invoking `skip` / `activityApi.recordPlay` / `nextBrainApi.outcome`, keeping qualified-listen (`>= 80%` duration or completion) and skip denominators uncorrupted by broken stream URLs.
   - Explicit replays emit `replay`, and later likes (`>= 4★`) upgrade outcome cleanly without regressing earlier qualified plays.

2. **Sample Limitations:**
   - `eval/goals-fixture.json` (`test = 2`, `positives = 2`) only proves deterministic ranking math and script execution (`replay-goals.mjs`); it **does not** prove real listener lift.
   - Playwright journeys verify full UI contracts against deterministic route mocks rather than live user preferences across a multi-thousand-track traffic mix.
   - With `0` recruited human sessions recorded so far, genuine usability friction and real-world skip/qualified-listen cohorts remain unmeasured in production.

---

## 3. A21 Online Ranking Experiment Design — Member B Sign-Off

Reviewed against `docs/backend-verification.md`:

- **Randomization Unit & Split:** Deterministic hash bit from `SHA-256("goal-v1" + account_id)` (`1:1` Control legacy weights vs. Treatment goal-blended weights `42% goal / 58% baseline`).
- **Primary Metric:** First unique eligible impression per account within 24h qualifying at `>= 80%` duration or explicit completion.
- **Guardrails & Auto-Pause Rules:**
  - Exclude `playback_error` from qualification and monitor playback failure rate per impression.
  - Immediate pause on `>= +1.0 pp` absolute increase in playback failures OR any privacy/safety logging incident.
- **Sample Size & Duration:** `~1,568` (`1,600` target) independent accounts per arm (`50%` baseline, `5 pp` MDE, two-sided `α = 0.05`, `80%` power, capped at `28` days; treat underpowered runs as inconclusive).

### Experiment Expansion Decision
- **Design status:** **APPROVED** (sound assignment hash, guardrails, and honest statistical power floor).
- **Live rollout decision:** **HOLD EXPERIMENT OFF UNTIL PILOT GATE CLEARS.** Do not enable `REPLAY_SNAPSHOTS=true` or treat live traffic as an experiment until at least the `5`-session moderated usability pilot completes and daily active eligible accounts justify `1,600`/arm power.

---

## 4. Open / Tracked Items Before Scaling

1. **Recruit & log `5` genuine usability sessions** using the protocol in Section 5 (`Play` / `Switch goal` / `Not my mood?` / `Why this song?` / `I need help now`).
2. **Physical mobile handset check** (`360–390px` touch & virtual keyboard behavior).
3. **External clinical reviewer sign-off** for `docs/safety-resources-verification.md` and `docs/questionnaire-review.md`.
4. **Backend crisis regex hardening** (`hurt(ing)?\s+myself` in `moodtide-backend/server/src/ai-provider.js`).

---

## 5. 5-Session Genuine Pilot Capture Log (Ready for Execution)

| Session ID | Cohort / Arm | Goal Switch Completed? | Correction (`Not my mood?` / `Not for me`) | Qualified Listens (`>=80%`) | Skips | Playback Errors | Satisfaction (`1–5`) | Usability Observations |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `PILOT-01` | Pending | — | — | — | — | — | — | Recruit session 1 |
| `PILOT-02` | Pending | — | — | — | — | — | — | Recruit session 2 |
| `PILOT-03` | Pending | — | — | — | — | — | — | Recruit session 3 |
| `PILOT-04` | Pending | — | — | — | — | — | — | Recruit session 4 |
| `PILOT-05` | Pending | — | — | — | — | — | — | Recruit session 5 |
