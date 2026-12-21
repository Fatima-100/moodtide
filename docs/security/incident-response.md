# TLS, Secrets Rotation, Logging, Backup/Restore & Incident Response Runbook (SEC-02, SEC-05, SEC-20, SEC-22)

Prepared: 2026-12-21

## 1. HTTPS/TLS & Proxy Topology (`SEC-02`)

- **Frontend edge (Netlify):** Managed TLS certificate (Let's Encrypt) with automatic renewal; HTTP redirected to HTTPS; headers enforced via `public/_headers` (`Strict-Transport-Security: max-age=31536000`).
- **API edge (Render):** Managed TLS certificate with automatic renewal; Express configured with `app.set('trust proxy', config.trustProxyHops)` (`1` in production) so rate limiters and cookie handling read the trusted proxy's forwarded protocol/IP.
- **Database edge (Neon):** TLS enabled with strict certificate/hostname verification (`DB_SSL=true`, `rejectUnauthorized: true` — `DB_SSL_ALLOW_INSECURE=true` is refused in production by both `db.js` and `config.js`).
- **Nginx self-hosted demo:** `docker/nginx.conf` disables `server_tokens`, sets enforced CSP/security headers, forwards `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`, and includes production HTTPS redirect + HSTS lines.
- **Renewal & alerts:** Monitor TLS expiry via uptime monitor (alert at **< 14 days** before expiry).

## 2. Secrets Inventory & Rotation Procedure (`SEC-05`)

*Secret names and storage locations ONLY — never record secret values in docs, logs, or tickets.*

| Variable Name | Purpose | Storage Location | Rotation Frequency |
| :--- | :--- | :--- | :--- |
| `JWT_SECRET` | Session signing, pre-auth CSRF HMAC, MFA TOTP encryption | Render Env Vars (prod) / gitignored `.env` (dev) | 90 days or immediately on compromise |
| `DATABASE_URL` / `DB_PASSWORD` | PostgreSQL connection credentials | Render Env Vars / Neon dashboard | 90 days (rotate per-role) |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Private Cloudflare R2 creator audio bucket | Render Env Vars / Cloudflare dashboard | 90 days |
| `AI_API_KEY` | Optional Gemini / Groq / OpenRouter key | Render Env Vars | 90 days / provider console |
| `RESEND_API_KEY` | Password-reset email API | Render Env Vars | 90 days |
| `YOUTUBE_API_KEY`, `LASTFM_API_KEY`, `JAMENDO_CLIENT_ID`, `AUDIUS_API_KEY` | Music catalog metadata/import | Render Env Vars / local `.env` | Per provider policy |

**Zero-value frontend check:** Server secrets must NEVER use the `VITE_` prefix. Only `VITE_API_URL` is embedded in client builds.

## 3. Audit Logging & Alerting (`SEC-20`)

- **Request logging (`logger.js`):** One JSON line per request containing `req_id` (`X-Request-Id`), `time`, `method`, `path` (query stripped), `status`, `ms`, and `user_id`. Raw request bodies, headers, cookies, IPs, and search text are never logged.
- **Redaction rules:** Strips JWTs (`eyJ...`), `Bearer` tokens, `moodtide_session`/`moodtide_csrf` cookies, `x-csrf-token`, `cookie`/`set-cookie`, `?token=` query params, API keys (`AIza...`, `sk-...`, `re_...`), Postgres connection strings, bcrypt hashes, emails, and long numeric sequences.
- **Security events audited in `audit_log`:** registrations, password resets, MFA enablement, role changes, profile updates (incl. under-18 enforcement), creator uploads, moderation actions, class room creation, and data exports/deletions.
- **Recommended production alerts (configure on Render / Uptime monitor):**
  1. `> 20` `401`/`403` auth/CSRF responses per 5 minutes from one route.
  2. Any `5xx` error rate `> 2%` over 5 minutes or `/api/health` returning `503`.
  3. Any `audit_log` change to `Roles` or `User_MFA`.
  4. TLS certificate `< 14` days to expiry.

## 4. Backup, Restore Drill & RPO/RTO (`SEC-22`)

- **Targets:** **RPO = 24 hours** (daily automated snapshot + Neon PITR if enabled on plan); **RTO = 60 minutes**.
- **Scripts:** `moodtide-backend/server/scripts/backup.sh` and `moodtide-backend/server/scripts/restore-test.sh` (plus CI fixture rehearsal in `.github/workflows/ci.yml` using `pg_dump -Fc` -> `pg_restore --exit-on-error` into an isolated DB).
- **Restore drill checklist (run before public release):**
  1. Capture isolated dump to encrypted private backup storage.
  2. Restore into a separate scratch database (never production).
  3. Confirm row counts (`users`, `songs`, `auth_sessions`, `class_rooms`).
  4. Start staging API against restored DB, hit `/api/health` and perform a test login.
  5. Record date, operator, dump timestamp, elapsed restore duration, and delete scratch DB.

## 5. Incident Response Playbooks

| Scenario | Containment | Eradication & Recovery |
| :--- | :--- | :--- |
| **Compromised `JWT_SECRET`** | Rotate `JWT_SECRET` in Render immediately | All JWTs + pre-auth CSRF tokens invalidate; run `UPDATE auth_sessions SET is_revoked = true, revoked_at = now(), revoked_reason = 'incident';` and require re-login; re-enroll admin MFA secrets. |
| **Stolen user session / account takeover** | Call `POST /api/auth/logout-all` (or revoke rows for `user_id`) | Force password reset (`auth_sessions` auto-revoked), check `audit_log` for unauthorized edits/exports, notify affected user. |
| **Leaked DB or provider API key** | Revoke key in Neon/Cloudflare/AI/Resend console immediately | Generate scoped replacement, update Render env var, restart service, scan git history & logs. |
| **Provider outage (AI / music / email)** | Verify fallback triggers (`AI_PROVIDER=none` / rule-based engine) | Monitor `/api/health/live`, post status notice, verify retry budgets prevent cascading timeouts. |
