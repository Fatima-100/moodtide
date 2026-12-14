# MoodTide Enhancement Demo Script (B18)

Quick, reproducible walkthrough for teammates covering Listening Goals, Support Companion, Consented Player Handoff, Offline Safety Help, Privacy Controls, and Flag Status.

---

## 1. Environment Setup (Choose Disposable Local Stack OR Hosted Staging)

### Option A — Disposable Local Stack (`docker-compose.verify.yml`)
1. From the repository root:
   ```powershell
   docker compose -p moodtide-verify -f docker-compose.verify.yml up --build
   ```
   - Backend API: `http://127.0.0.1:4400` (`GET /api/health`, Swagger UI at `http://127.0.0.1:4400/docs`)
   - Fixture accounts: `fatima@moodtide.com`, `marcus@moodtide.com` (or register a fresh disposable account with an `example.invalid` email).
   - Seeded fixture track IDs: `dev_s_01`, `dev_s_02`, devotional `dev_s_10`, and `ci_p3_001`–`ci_p3_220`.
2. Start the frontend dev server in another terminal:
   ```powershell
   $env:VITE_API_URL='http://127.0.0.1:4400/api'; npm run dev
   ```
3. Tear down cleanly when done:
   ```powershell
   docker compose -p moodtide-verify -f docker-compose.verify.yml down
   ```

### Option B — Hosted Staging
- API base: `https://moodtide.onrender.com` (`GET /api/health`)

---

## 2. Step-by-Step 7-Minute Walkthrough

### Segment 1 — Listening Goals & Mid-Play Queue Refresh (`0:00–2:00`)
1. Sign in with `fatima@moodtide.com` (or a freshly registered account) and dismiss or complete the startup check-in modal.
2. On **Home**, select **Calm** mood and **Help me settle** in the Listening Goal bar, then click **Play my mood mix**.
3. Open **Now Playing** (expand the player bar) or keep **Home** visible, scrub playback past `70%` so **Up Next** appears, and switch the Listening Goal to **Help me focus**.
   - **Point out:** Active song playback continues uninterrupted while **Up Next** clears and refreshes with the focus reason chip (`Selected for a steady focus session`).

### Segment 2 — Wellbeing Pathways, Support Companion Opt-Out & Handoff (`2:00–4:30`)
1. Open **Account menu -> Wellbeing Check**.
2. Review the non-diagnostic notice, check **I confirm I am 18 or older** + **Use check-ins to bias my Home mix toward calmer music**, and click **Accept & continue**.
3. In **Check What Support Fits Right Now**, submit **I am safe right now** + **Self-care & grounding** -> show the neutral **SELF_CARE** card and dismiss it cleanly.
4. Click **Support Companion** in the header button group:
   - Point out the mode badge (**Fixed templates only (external AI off)** by default unless opted into external AI).
   - Send a reflection note (`"Feeling stressed after classes"`), click **Play a settling mix**, click **No thanks, keep current queue** (no queue change), then confirm **Confirm & update queue** (sends `support_handoff: true` with `goal: "settle"`, zero chat text shared).
   - Click **End chat & clear session** to confirm all messages vanish cleanly from screen and browser storage.

### Segment 3 — Offline Safety Help & Language Coverage (`4:30–6:00`)
1. Open Browser DevTools (`F12`) -> **Network** tab -> set throttling to **Offline** (or abort `/api/**`).
2. Click **I need help now** from the top menu, Wellbeing Check, or Footer.
   - **Point out:** `SafetyHelpPage` still opens offline, pauses audio automatically, logs zero events, and displays **Registry v2026-12-12.2** with Rescue `1122`, Umang (`0311-7786264`), Rozan (`0800-22444`), and Taskeen (`0316-8275336`).
3. Toggle **اردو** in the page header to show RTL layout (`dir="rtl"`), toggle back to **English**, and click **Location unknown** to show the global **Find A Helpline** fallback.
4. Restore DevTools throttling to **No throttling**.

### Segment 4 — Privacy Export, Revocation & Rollback Check (`6:00–7:00`)
1. Return to **Wellbeing Check** -> click **Export my wellbeing data (JSON)** -> click **Revoke consent & delete data** (resets consent & summaries cleanly).
2. Open **Privacy & Data** from the Account menu to show **Recording / Paused** history toggles and **Download all my data (JSON)**.

---

## 3. Feature Flag Status & Reference Docs

| Flag | Default Status | Notes |
| :--- | :--- | :--- |
| `GOAL_RANKING` | `true` (Staging / Pilot Approved) | Setting `false` reverts ranking weights while keeping UI/validation intact |
| `SUPPORT_CHAT` | `false` (Held behind flag on public staging) | Enable `true` only on controlled internal/pilot stacks |
| `SUPPORT_EXTERNAL` | `false` (Template-only baseline) | Set `true` + `AI_PROVIDER=gemini` (`gemini-3.1-flash-lite`) for 18+ opt-in activity selection |
| `REPLAY_SNAPSHOTS` | `false` | Hold `false` until genuine pilot & A21 traffic prerequisites are met |

- **Final QA Report & Decisions:** [`docs/release-test-report-signoff.md`](release-test-report-signoff.md)
- **Usability & Recommendation Review:** [`docs/pilot-usability-recommendation-review.md`](pilot-usability-recommendation-review.md)
- **Integrated Failure & Accessibility Report:** [`docs/integrated-verification-report.md`](integrated-verification-report.md)
- **Staged Deployment & Emergency Rollback (`< 5` min):** [`docs/staged-deployment-rollback-checklist.md`](staged-deployment-rollback-checklist.md)
