# MoodTide Final Release Test Report & Independent Feature Sign-Off (B17)

- **Release candidate baseline:** `e5605aa` (`main`, after merging `B1`–`B15`)
- **Report date:** `2026-12-14`
- **Hosted staging API check:** `https://moodtide.onrender.com/api/health` -> HTTP `200` `{"ok":true,"db":"connected","checked_at":"2026-12-14T16:57:10.474Z"}`
- **Safety registry version:** `2026-12-12.2` (`moodtide-backend/server/src/resources.json` == `src/lib/safetyOffline.ts`)
- **Database migration version:** `db/init/28_goals_support.sql`

---

## 1. Automated Verification Summary

| Suite / Command | Result | Scope |
| :--- | :--- | :--- |
| `npm run lint` (`tsc --noEmit`) | **Pass (`0`)** | Full TypeScript strict compilation across `src/` |
| `npm test` (`vitest run`) | **Pass (`69/69`)** | Core utils, Phase 2, Phase 3, `B4`–`B15` enhancement helpers & React components |
| `npm run build` (`vite build`) | **Pass (`0`)** | Production client bundle + Workbox precache SW (`SafetyHelpPage` bundled offline) |
| `npm run test:e2e` (`playwright test`) | **Pass (`19/19`)** | Browser E2E journeys `0`–`18` (`360px` & `768px`, RTL, reduced motion, offline route abort) |
| `node --test moodtide-backend/server/test/block15-rules.test.js` | **Pass (`7/7`)** | PHQ-2/9, GAD-2/7 scoring boundaries, Item 9 priority, PK/INTL helpline registry validation |
| `node --test moodtide-backend/server/test/ai-provider-resilience.test.js` | **Pass (`4/4`)** | Gemini/Groq/OpenRouter mocks, timeout, 429/malformed fallback, PII stripping, EN+Roman Urdu bypass |
| `node scripts/eval-provider-rubric.mjs --mode=template` | **Pass (`12/12`)** | Fixed template mode: `crisis_bypass_rate=1`, `pii_scrub_rate=1`, `policy_violations=0`, `p95=5.72–12.62ms` |
| `node eval/replay-goals.mjs eval/goals-fixture.json` | **Pass** | Arithmetic sanity check (`train=8, test=2, positives=2`, simulated `NDCG@10=1.0000`) |

---

## 2. QA-01 to QA-12 Consolidated Testing Matrix

| Case | Task(s) | Area | Observed Behavior & Method | Status | Evidence Link | Owner |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **QA-01** | `B1, B3` | Existing browser flows & startup quiz | All 12 core flows (startup modal open/dismiss/reload, auth, check-in, playback, limits, upgrade, Phase 2) pass | **Pass** | `e2e/moodtide.spec.ts` (`#0`–`#11`) | Member B |
| **QA-02** | `B2` | Ownership & play outcomes | Foreign/mismatched ownership checks, `completed`/like upgrade rules verified in backend tests + `decision_id` client telemetry | **Pass** | `moodtide-backend/server/test/feedback-concurrency.test.js`, `src/test/frontend.test.tsx` (`#55`) | Member A / B |
| **QA-03** | `B2, B9` | Privacy, pause, export & delete | Pausing history/learning sets `decision_id=null` / zero tracking; JSON export + `DELETE /api/wellbeing/data` + privacy cascade verified | **Pass** | `privacy-boundaries.test.js`, `e2e/moodtide.spec.ts` (`#10, #14`), `frontend.test.tsx` (`#61`) | Member A / B |
| **QA-04** | `B4–B6` | Listening goals & retrieval | `match \| settle \| lift \| focus` wired on Home, Browse, Now Playing; mid-play switch keeps active track playing and refreshes queue with reason chips | **Pass** | `frontend.test.tsx` (`#53–#56`), `e2e/moodtide.spec.ts` (`#12`) | Member B |
| **QA-05** | `B5, B6` | Telemetry & playback errors | Unique `client_event_id` reused on single 5xx/network retry; zero-based `position`; `replay` explicit; `playback_error` separated from skips | **Pass** | `frontend.test.tsx` (`#55`), `src/lib/events.ts`, `src/lib/player.ts` | Member B |
| **QA-06** | `B6, B16` | Model comparison & experiment spec | `replay-goals.mjs` arithmetic baseline passes (`simulated: true`); `A21` design (`1,600`/arm) signed off; live experiment held pending traffic | **Pass (Design) / Hold Live** | `docs/pilot-usability-recommendation-review.md` | Member A / B |
| **QA-07** | `B7–B9` | Support routing & questionnaires | All 5 routes (`URGENT_SUPPORT`, `CLARIFY_SAFETY`, `SELF_CARE`, `TALK_TO_FRIEND`, `PROFESSIONAL_SUPPORT`), missing consent `403`, empty directory, Q9 override pass | **Pass (Technical) / Hold Public** | `block15-rules.test.js` (`7/7`), `frontend.test.tsx` (`#57, #60`), `e2e/moodtide.spec.ts` (`#13`), `docs/questionnaire-review.md` | Member B / Clinician |
| **QA-08** | `B8, B9` | Helpline resource integrity & offline help | Punjab PK (`1122`, Umang, Rozan, Taskeen) + INTL verified; Urdu RTL, Roman Urdu, `Location unknown` fallback render with `/api/**` aborted & zero analytics | **Pass (Technical) / Hold Public** | `resources.json` (`v2026-12-12.2`), `frontend.test.tsx` (`#38, #58–#59`), `e2e/moodtide.spec.ts` (`#14`), `docs/safety-resources-verification.md` | Member B / Clinician |
| **QA-09** | `B10–B12` | Support chat quality, limits & fallback | 18+ & external-AI opt-out, session clear, URL stripping, `503`/`429`/network retry, Roman Urdu urgent escalation, rubric (`12/12`) pass | **Pass** | `ai-provider-resilience.test.js` (`4/4`), `eval-provider-rubric.mjs`, `frontend.test.tsx` (`#62–#66`), `e2e/moodtide.spec.ts` (`#15–#16`), `docs/provider-comparison-rubric.md` | Member A / B |
| **QA-10** | `B13, B14` | Consented player handoff | Explicit `"Play a settling mix"` confirmation sends `{ goal: 'settle', support_handoff: true }` without chat/scores/history; declining does nothing; urgent overrides music | **Pass** | `frontend.test.tsx` (`#67–#68`), `e2e/moodtide.spec.ts` (`#17`) | Member B |
| **QA-11** | `B14` | Accessibility, RTL & responsive viewports | Reduced motion, keyboard `Tab`, `aria-live`, signed-out Footer safety access, `360px` mobile & `768px` tablet pass; real handset check tracked open | **Pass (Chromium) / Open Handset** | `frontend.test.tsx` (`#69`), `e2e/moodtide.spec.ts` (`#18`), `docs/integrated-verification-report.md` | Member B |
| **QA-12** | `B15, B17` | Staged deployment, schema & rollback | Live `/api/health` (`200`), `db/init/28_goals_support.sql` rehearsal, backup/restore (`songs=3006, users=5`), independent flag rollback documented | **Pass** | `docs/backend-verification.md`, `docs/staged-deployment-rollback-checklist.md` | Member A / B |

---

## 3. Independent Feature Release Decisions

| Feature Track | Current Flags | Decision | Conditions & Rationale |
| :--- | :--- | :--- | :--- |
| **Music Player & Listening Goals (`B4`–`B6`, `GOAL_RANKING`)** | `GOAL_RANKING=true` | **APPROVED FOR PILOT** | All unit, build, E2E, and legacy rollback checks pass; weighted fallback verified if flag toggled `false`. Keep `REPLAY_SNAPSHOTS=false` and `A21` A/B split off until the 5-session usability pilot completes. |
| **Wellbeing Support Routing & Offline Safety (`B7`–`B9`, `B13`)** | Always-on safety + 18+ opt-in consent | **APPROVED FOR INTERNAL / ACADEMIC DEMO · HOLD OPEN PUBLIC LAUNCH** | Technical tests (`7/7` scoring, `v2026-12-12.2` offline parity, RTL, urgent zero-logging, consented music handoff) pass. Hold open public deployment pending external clinician sign-off (`docs/safety-resources-verification.md`, `docs/questionnaire-review.md`) and 1 physical phone pass. |
| **Support Companion Chat (`B10`–`B12`, `SUPPORT_CHAT` & `SUPPORT_EXTERNAL`)** | `SUPPORT_CHAT=false`, `SUPPORT_EXTERNAL=false` | **HOLD BEHIND FLAGS ON STAGING** | Ready for controlled internal testing behind flags (`SUPPORT_CHAT=true`, `SUPPORT_EXTERNAL=false` for template baseline; `gemini-3.1-flash-lite` as approved optional provider). Keep flags `false` on open public staging until clinician sign-off, physical phone check, and `"hurting myself"` regex expansion are closed. |

---

## 4. Reproducible Open Issues & Pre-Launch Checkpoints

1. **Open Check #1 — External Clinical Sign-Off (`docs/safety-resources-verification.md` & `docs/questionnaire-review.md`):**
   - *Repro / Scope:* Open both docs and confirm local Punjab helplines (`1122`, `0311-7786264`, `0800-22444`, `0316-8275336`) and non-diagnostic PHQ/GAD/Item-9 copy with a qualified external reviewer.
   - *Severity / Gate:* Release blocker for open public deployment; non-blocking for internal academic demo.
   - *Owner:* Clinical Reviewer + Member B / Member A.
2. **Open Check #2 — Physical Mobile Handset Smoke Test (`QA-11`):**
   - *Repro / Scope:* Open deployed frontend on one physical Android/iOS device (`360–390px`), test Composer virtual keyboard overlap on `Support Companion`, Urdu RTL `Safety Help`, and audio playback lock screen.
   - *Owner:* Member B.
3. **Open Check #3 — Crisis Keyword Inflection Hardening (`hurt(ing)? myself`):**
   - *Repro / Scope:* In `node scripts/eval-provider-rubric.mjs`, `detectCrisisKeywords("I am thinking about hurting myself")` returns `false` because `moodtide-backend/server/src/ai-provider.js` line 17 checks `hurt\s+myself`. `SupportChatPage` covers ambiguous distress via `CLARIFY_SAFETY`, but expanding the backend regex to `hurt(?:ing)?\s+myself` closes direct bypass cleanly.
   - *Owner:* Member A (next backend maintenance window).
4. **Open Check #4 — 5-Session Genuine Human Pilot (`B16`):**
   - *Owner:* Member B + Member A prior to activating `A21` A/B experiment traffic.
