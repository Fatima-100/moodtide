# Member A release and Member B verification

## Disposable API

From the repository root run `docker compose -p moodtide-verify -f docker-compose.verify.yml up --build`. Open http://127.0.0.1:4400/docs and check /api/health. This standalone project uses PostgreSQL 16 with pgvector and temporary storage. Stop with `docker compose -p moodtide-verify -f docker-compose.verify.yml down`. Stopping the database discards its data. No shared staging URL was supplied.

The fixture includes fatima@moodtide.com and marcus@moodtide.com. For known credentials register two disposable accounts via POST /api/auth/register with different example.invalid addresses. The seed includes music dev_s_01, dev_s_02, devotional dev_s_10 and ci_p3_001 through ci_p3_220. Audio is synthetic fixture metadata. For browser testing use a separately verified playable catalog.

CI loads db/init in lexical order, then db/dev/dev_sample_data.sql, db/dev/ci_tracks.sql and the language backfill from 26. The server image includes src/resources.json and models/ranker_v1.json. The web bundle imports that same registry. The old docs JSON files are historical references. Member B should verify regional service details, translated copy and questionnaire fixtures before public use. Unknown regions fall back to INTL. Review the paths in test/enhancements.test.js, feedback-concurrency.test.js and privacy-boundaries.test.js. Run npm test inside moodtide-backend/server only with a disposable database.

## Upgrade and recovery

1. Record the running revision and flags. Take a custom-format pg_dump and restore it into an empty isolated database with pg_restore --exit-on-error. Compare song and user counts and inspect schema versions. CI rehearses the fixture restore.
2. From version 27 run psql -v ON_ERROR_STOP=1 -f db/init/28_goals_support.sql with the staging connection selected. This is transactional and can be repeated. Check constraints and events_retry. Deploy the API before enabling clients.
3. Run psql -v ON_ERROR_STOP=1 -f db/dev/privacy-cleanup.sql for counts only. Review the counts and backup scope. Adding -v apply_cleanup=1 clears historical text and sensitive audit payloads irreversibly. This has not been applied to live data.
4. Exercise the health route, event retries, age and consent changes, account export, deletion and template fallback. Revert the app revision if needed. Keep additive columns in place. For data corruption restore the snapshot to a new database, verify counts and switch the connection during a write pause.

GOAL_RANKING=false clears requested goals. SUPPORT_CHAT=false disables normal chat while retaining urgent responses. SUPPORT_EXTERNAL=false keeps fixed templates. REPLAY_SNAPSHOTS=false stops new candidate snapshots. Restart the API after flag changes. The integration fixture checks both goal and chat rollback. The packaged logistic model stays offline. The support selector uses prompt activity-v1 and accepts gemini, groq or openrouter through AI_PROVIDER. Credentials belong in server environment settings. The session window travels in the request and is discarded. Six ordinary turns per account per minute and 24,000 estimated token units per UTC database day bound usage. Cost estimates use reserved input bytes plus 512 units per provider request, not provider invoices.

Monitor API p95 and 5xx by endpoint, accepted impressions, eligible outcomes, playback failures and daily reserved tokens. Compare provider failures and spend in the provider dashboard. Disable external processing on unexpected spend or provider outages. Avoid collecting message text, questionnaire answers or safety routes in telemetry.

## Evaluation and experiment decision

Run `node eval/replay-goals.mjs eval/goals-fixture.json`. The simulated 8/2 chronological split tests arithmetic only. All three recall scores are 1 on these two-item slates. NDCG@10 is 0.631 for popularity and existing weights and 1 for goals. These invented scores establish no product improvement.

For consenting research traffic enable REPLAY_SNAPSHOTS briefly. Use eval/export-goals.sql to extract actual impressions with position and outcome. Run the same command with the export path. Candidate recall measures inclusion of the observed positive song, not recall for unobserved alternatives. Logged policy bias remains. Train eval/train_ranker.py only on the earlier split after auditing labels and provenance. Use --shadow only with an independently trained artifact that predates the holdout. No real training or experiment has run.

Proposed experiment for review with B: freeze assignment using the low bit of the first eight hexadecimal digits of SHA-256 of goal-v1 plus the account ID. Compare existing weights and goal weights 1:1 for the same eligible requests. Count the first unique impression per account, qualifying at 80% duration or explicit completion within 24 hours. Exclude playback failures from qualification and report them separately per impression. At a planning baseline of 50%, a five-point absolute effect, two-sided 5% significance and 80% power require approximately 1,568 independent accounts per arm by normal approximation. Target 1,600 per arm. Stop after 28 days or the sample cap. Treat an undersized run as inconclusive. Keep the experiment off until verified exposure joins and sufficient traffic exist. Pause on a one-point absolute playback failure increase or a privacy incident. Consider another model only after the logistic baseline shows a reproducible held-out limitation.

## A3, A5 and A6 verification on 12 December 2026

Use the disposable stack only. For a cleanup rehearsal restore a copy into moodtide_cleanup_fixture, then run psql -d moodtide_cleanup_fixture -f db/dev/verify-privacy-cleanup.sql. The script checks the dry run, redaction, a second application, unrelated controls and explicit consent. It commits fixture redactions. Never point this test at user data. The local run redacted two synthetic answers and one audit payload, with zero rows changed on replay.

Member B can use test/goals-candidates.test.js and the session rules in api-contract-v2.md. The backend accepts match, settle, lift and focus on check-in, feed and autoplay. When changing goals, keep the playing track and request a new queue. B4 should verify this behavior in the player. The opt-out test permits pagination without persistent feed tracking.

For the autoplay query plan, run node scripts/benchmark-candidates.mjs --fixture from the server folder against a seeded test database. It adds 10,000 temporary tracks and 1,000 ratings, runs EXPLAIN ANALYZE and rolls back. On Docker PostgreSQL 16 with the 234-song seed the original lookup ran 10,232 times (141.131 ms total execution). The revised query scanned ratings once (57.205 ms total). These are single local observations. No new index was needed. The test also checks an artist outside the top 200, explicit exclusions, library-only mode, an empty library, a revised rating, a missing playable source and the 290-track cap.

## A14 live AI provider verification on 12 December 2026

Verified against the live Gemini API using `moodtide-backend/server/scripts/verify-live-ai-provider.mjs` (keys kept strictly in server `.env`, never logged or committed):

- **Default model update:** Updated default Gemini model in `moodtide-backend/server/src/ai-provider.js` from retired `gemini-2.0-flash` to `gemini-3.1-flash-lite`.
- **Live success (`gemini-3.1-flash-lite`, 2026-12-12T10:41:40Z):**
  - `normal_activity` (`chooseActivity`): returned schema-validated `"PAUSE"` in `1,577 ms`.
  - `urgent_bypass` (crisis text): returned `null` in `0 ms` (zero external provider calls).
  - `score_text` (timeout > 3,000 ms): aborted cleanly at `3,018 ms` and fell back to deterministic rule-based scoring (`ai_assisted: false`, `safety_triggered: false`).
- **Retired-model & invalid-key fallback:** Both retired model (`gemini-2.0-flash`) and invalid API key calls returned `null` / rule-based fallback (`ai_assisted: false`) with zero unhandled errors.
- **Automated resilience suite:** `moodtide-backend/server/test/ai-provider-resilience.test.js` additionally verifies Gemini, Groq, and OpenRouter HTTP 200 JSON, 429 quota, malformed JSON, network abort, unsafe extra keys/URLs, PII stripping, and English + Roman Urdu crisis bypass.

## A20 hosted staging deploy, migration and backup/restore rehearsal on 12 December 2026

- **Hosted API:** `https://moodtide.onrender.com` (Render Singapore, deployed from `main` merge commit `b1642e3` / PR #88 on 2026-12-12 16:17 PKT, deploy duration `49.9s`).
- **Health verification:** `GET /api/health` returned `{"ok":true,"db":"connected","checked_at":"2026-12-12T11:18:09.139Z"}`; Render `/api/health/live` checks returning HTTP `200` (`1 ms`).
- **Hosted flags:** `GOAL_RANKING=true`, `SUPPORT_CHAT=false`, `SUPPORT_EXTERNAL=false`, `REPLAY_SNAPSHOTS=false`, `AI_PROVIDER=gemini`, `AI_MODEL=gemini-3.1-flash-lite`.
- **Hosted Neon migration:** Applied `db/init/28_goals_support.sql` cleanly (`COMMIT`).
- **Hosted privacy dry-run:** Executed `db/dev/privacy-cleanup.sql` in dry-run (`ROLLBACK`, zero rows modified): `raw_notes = 0`, `sensitive_audits = 4422`.
- **Hosted Neon backup & restore rehearsal:** Dumped production Neon DB (`pg_dump -Fc`) and restored into temporary `moodtide_restore` database; verified exact row-count parity (`songs = 3006`, `users = 5`) and dropped `moodtide_restore`. Note: on Neon managed Postgres, pass `--no-owner --no-privileges` to `pg_restore` to skip `cloud_admin` default-privilege statements cleanly.

## Member A + Member B closeout & hardening on 14 December 2026

- **Crisis-regex hardening (A14/A16):** Widened `CRISIS_PATTERNS` in `moodtide-backend/server/src/ai-provider.js` to match inflected forms (`hurt(?:ing)?\s+myself`, `harm(?:ing)?\s+myself`, `kill(?:ing)?\s+myself`, `end(?:ing)?\s+my\s+life`) per Member B's rubric review, with regression assertions in `moodtide-backend/server/test/ai-provider-resilience.test.js`.
- **Cross-team sign-offs synced from `main` (PRs #90–#94):**
  - **A10 / B8:** Member B verified safety resources (`v2026-12-12.2`) in `docs/safety-resources-verification.md` (external clinician sign-off held as pre-public-launch gate).
  - **A12 / B9:** Member B verified questionnaire boundaries & follow-up copy in `docs/questionnaire-review.md` (external clinician sign-off held as pre-public-launch gate).
  - **A15 / B10–B12:** `SupportChatPage.tsx` and `docs/provider-comparison-rubric.md` merged; template-only (`SUPPORT_EXTERNAL=false`) approved as default and `gemini-3.1-flash-lite` as single opt-in provider.
  - **A18 / B13–B15:** Integrated verification (`docs/integrated-verification-report.md`) and staging rollback checklist (`docs/staged-deployment-rollback-checklist.md`) merged.
  - **A21 / B16:** Experiment design signed off jointly in `docs/pilot-usability-recommendation-review.md`; live A/B remains off until pilot recruitment and sufficient traffic exist.
