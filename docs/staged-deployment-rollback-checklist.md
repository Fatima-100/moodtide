# Staged Deployment & Rollback Verification Checklist (B15)

- **Release candidate baseline commit:** `c686755` on branch `b/B13-B15-integrated-handoff` (built on `main` `47237ac`)
- **Hosted API staging URL:** `https://moodtide.onrender.com` (live `GET /api/health` verified `2026-12-14`: `{"ok":true,"db":"connected","checked_at":"2026-12-14T16:57:10.474Z"}`)
- **Disposable local stack:** `docker compose -p moodtide-verify -f docker-compose.verify.yml up --build` (API `http://127.0.0.1:4400`, Swagger `/docs`, PostgreSQL 16 + pgvector)
- **Schema upgrade migration:** `db/init/28_goals_support.sql` (applied idempotently from version 27)
- **Offline safety registry version:** `2026-12-12.2` (`moodtide-backend/server/src/resources.json` == `src/lib/safetyOffline.ts`)

---

## 1. Feature Flag & Rollback Matrix

Restart the backend process after updating environment variables so active router gates update cleanly. Legacy playback, check-in, suggestions, history, playlists, and urgent `1122` safety screens continue functioning under every rollback setting below.

| Environment Flag | Normal Staging / Pilot Value | Rollback Setting | Verified Behavior When Rolled Back (`false`) |
| :--- | :--- | :--- | :--- |
| `GOAL_RANKING` | `true` | `GOAL_RANKING=false` | Clears requested goals on ranking while API continues validating `match \| settle \| lift \| focus` (`400` on invalid); legacy check-in & autoplay weights remain active |
| `SUPPORT_CHAT` | `false` (staging default) / `true` (pilot) | `SUPPORT_CHAT=false` | `POST /api/support/chat` returns `503` (`Chat disabled`) for ordinary messages; UI shows `"Support Companion is currently paused..."` banner; **urgent crisis safety responses and `SafetyHelpPage` remain 100% active** |
| `SUPPORT_EXTERNAL` | `false` (template baseline) / `true` (opt-in Gemini) | `SUPPORT_EXTERNAL=false` | Forces fixed reviewed templates (`PAUSES` / `GROUNDING` / `TRUSTED_PERSON` / `DIRECTORY`) with `$0` external cost and zero outbound LLM traffic |
| `REPLAY_SNAPSHOTS` | `false` (default) / `true` (short collection window) | `REPLAY_SNAPSHOTS=false` | Stops writing candidate replay snapshots without affecting playback or telemetry events |

---

## 2. Pre-Release & Rollback Verification Checklist

- [x] **1. Hosted Staging Health (`2026-12-14`):** `GET https://moodtide.onrender.com/api/health` returned HTTP `200` `{"ok":true,"db":"connected","checked_at":"2026-12-14T16:57:10.474Z"}`
- [x] **2. Fresh & Upgraded Schema Paths (`A20`):** `db/init/28_goals_support.sql` applied on Neon (`COMMIT`) and verified in CI fresh bootstrap (`docs/backend-verification.md`)
- [x] **3. Backup & Restore Drill (`A20`):** Custom-format `pg_dump -Fc` + restore verified equal counts (`songs = 3006`, `users = 5`) in temporary DB before drop
- [x] **4. Registration, Login & Startup Check-In:** Verified in Playwright E2E specs `0`, `1`, `2`, `6` (`e2e/moodtide.spec.ts`)
- [x] **5. Listening Goal Selection & Mid-Play Refresh (`B4`–`B6`):** Verified active song stays playing while `goal` updates upcoming queue (`Unit #53–56`, `E2E #12`)
- [x] **6. Play, Skip, Replay & `playback_error` Telemetry (`B5`–`B6`):** Verified unique `client_event_id` preserved on single 5xx retry and `playback_error` separated from skip outcomes (`Unit #55`, `E2E #3`, `E2E #4`, `E2E #7`)
- [x] **7. Wellbeing Support Pathways & Privacy Controls (`B7`–`B9`):** Verified 18+ consent gate, missing-consent guard, JSON export, revocation/deletion (`Unit #57`, `#60–61`, `E2E #9`, `E2E #10`, `E2E #13`, `E2E #14`)
- [x] **8. Offline Safety Registry Parity (`2026-12-12.2`):** Verified offline bundle renders PK helplines (`1122`, Umang, Rozan, Taskeen), Urdu RTL, and `Location unknown` fallback with network offline (`Unit #38`, `#58–59`, `E2E #14`)
- [x] **9. Support Chat, Rollback Flags & Player Handoff (`B10`–`B14`):** Verified `503` disabled chat, `429` budget, external-AI opt-out, session clear, and explicit `Play a settling mix` confirmation (`Unit #62–69`, `E2E #15–18`)
- [ ] **10. Manual Physical-Phone Smoke Test:** Run one live pass on a physical Android/iOS handset against the deployed frontend + staging API (`360–390px` touch/keyboard) prior to opening pilot cohort
- [ ] **11. External Clinical Sign-Off (`A10/A12/B8/B9`):** Obtain qualified external clinician sign-off in `docs/safety-resources-verification.md` & `docs/questionnaire-review.md` prior to public launch

---

## 3. Emergency Rollback Procedure (< 5 Minutes)

1. For support chat outage, unexpected LLM spend, or policy anomaly: set `SUPPORT_EXTERNAL=false` (or `SUPPORT_CHAT=false`) in backend environment settings and restart the API — clients automatically fall back to fixed reviewed templates or pause non-urgent chat while urgent `1122` safety routes stay online.
2. For goal-ranking regression or playback-error spike (> `1%` absolute increase): set `GOAL_RANKING=false` and restart the API — legacy weights resume immediately with no schema rollback required (all `28_goals_support.sql` columns are additive/nullable).
3. For full frontend rollback: redeploy the previous known-good static bundle commit while keeping additive DB columns untouched.
