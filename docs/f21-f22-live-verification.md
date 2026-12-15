# F21 & F22 Verification Report — Evaluation Honesty & Live Environment Checks

- **Date:** 2026-12-15
- **Branch / Base:** `main` (`1d6a6af` — includes F01–F20 + Central AI `pgvector`)
- **Live API checked:** `https://moodtide.onrender.com` (Render Singapore + Neon PostgreSQL)

---

## F21 — Recommendation Evaluation & Honest Labeling

- **Real users evaluated:** `0` (`eval/out/summary.md` explicitly reports `Users evaluated: 0 of 0 with enough history`).
- **Simulated runs (clearly labeled as simulated — never quoted as real-user evidence):**
  - `eval/out/summary.md`: 60 simulated users (`eval/simulate.py`), 488 sessions. Paired difference `mood minus taste` is `Hit@10 +0.005 [-0.042, 0.054]`, `NDCG@10 -0.002 [-0.015, 0.011]` (95% CI spans zero).
  - `eval/replay-goals.mjs` on `eval/goals-fixture.json`: simulated `8/2` chronological split (`"simulated": true`), arithmetic verification only.
- **Conclusion / Claim Policy:** MoodTide makes **no claim that mood-aware ranking beats taste-only ranking** without real user pilot evidence. Live A/B activation (`A21`) remains off until verified pilot traffic and the signed-off power target (`~1,600` accounts/arm in `docs/pilot-usability-recommendation-review.md`) are met.

---

## F22 — Live Environment & Uncovered Areas Audit

| Area | Status | Observed Evidence (2026-12-15) | Action / Follow-up |
| :--- | :--- | :--- | :--- |
| **Live Site (Render + Neon)** | **Pass** | `GET /api/health` → `200` (`ok: true, db: connected`, `2026-12-15T09:07:54Z`); `GET /docs/` → `200`; `GET /api/songs?limit=3` → `200`; `GET /api/songs/smart-search?q=excusess+ap+dhilon` → `200` (`Excuses — AP Dhillon`); `db/init/29_central_ai.sql` applied on Neon (`COMMIT`, `vector` extension active). | Live Central AI (`pgvector`) tables are active on Neon/Render (`N05` done). |
| **Real Playback** | **Pass** | Live Render catalog contains both direct audio (`jamendo`/`audius`) and embeddable YouTube tracks (`youtube.com/oembed` → `200`). Full local browser playback & 19/19 Playwright E2E journeys verified. | Run a quick phone audio check on the deployed frontend URL once `CLIENT_ORIGIN` is finalized. |
| **Email (SMTP)** | **Not Configured (Tracked)** | `SMTP_HOST` / `SMTP_USER` are not set in `.env`; password-reset emails currently log tokens locally instead of sending real email. | Configure a transactional SMTP provider (e.g., Resend / Brevo / Gmail App Password) on Render before public launch. |
| **Object Storage (S3/R2)** | **Not Configured (Tracked)** | `S3_BUCKET` / `S3_ACCESS_KEY_ID` are not set; creator audio upload endpoints are unit-tested (`test/storage.test.js`) but not backed by a live bucket yet. | Provision an S3/Cloudflare R2 bucket and add credentials on Render before opening Creator Studio publicly. |
| **AI Providers (Gemini)** | **Pass** | Live Gemini (`gemini-3.1-flash-lite`) verified: `chooseActivity` (`1,577 ms`), `generateSupportReply` conversational turn verified, `urgent_bypass` (`0 ms`, zero calls), timeout & invalid-key fallback verified, 12/12 safety rubric passed (`policy_violations: 0`). | Keep `SUPPORT_EXTERNAL=false` as default until qualified clinical sign-off; monitor Google AI Studio free-tier quota. |
| **Helpline Numbers** | **Verified (A10/B8)** | Registry `v2026-12-12.2` (`moodtide-backend/server/src/resources.json`): Rescue `1122`, Umang `0311-7786264`, Rozan `0800-22444`, Taskeen `0316-8275336`, and `INTL` (`findahelpline.com`) verified against official sources and signed off by Member B in `docs/safety-resources-verification.md`. | External qualified clinical review remains a pre-public-launch checkpoint. |
