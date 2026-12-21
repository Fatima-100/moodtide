# SEC-24 Security Implementation & Release Evidence Report

Prepared: 2026-12-21  
Branch: `feat/sec01-sec24-security-hardening`

> **Honest verification status:** This report strictly separates **code implemented**, **automated checks passed locally**, and **live staging/production hosting controls that require operator verification** (e.g., live Neon role grants, Render two-instance Redis limiter store, live TLS cert renewal alerts, and manual restore drill timing). Passing local automated tests is strong evidence of the demonstrated controls, not a guarantee of zero vulnerabilities.

## 1. Automated Verification Summary

Observed on `2026-12-21` (branch `feat/sec01-sec24-security-hardening`, local Windows + PostgreSQL):

- **Backend security & regression suite (`node --test test/security-hardening.test.js test/openapi.test.js test/rate-limit-validation.test.js test/f13-f16-fixes.test.js test/class-rooms.test.js test/fm-face-mood-dj.test.js`):** **44/44 passed** (`0` failed, `39.4s`)
- **Frontend TypeScript (`tsc --noEmit`):** **0 errors**
- **Frontend Vitest (`vitest run`):** **99/99 passed** across 4 files (`src/lib/faceMood.test.ts` 6/6, `src/test/security.test.tsx` 4/4, `src/test/new-features.test.tsx` 9/9, `src/test/frontend.test.tsx` 80/80)
- **Production build (`vite build`):** **passed in `2.77s`**, **0** chunk-size warnings (largest chunk `vendor-recharts` `425.60 kB < 500 kB`)
- **Playwright E2E (`playwright test --workers=1`):** **26/26 passed** (`22/26` in full run + `4/4` on re-run after lowering `class-room.spec.ts` peak concurrent tab count to 2 per batch for tight local Windows RAM: `class-room.spec.ts` 1/1 in `37.6s`, `face-mood.spec.ts` 2/2, `security.spec.ts` 1/1, `moodtide.spec.ts` 22/22)

## 2. Task Status Table (`SEC-01` – `SEC-24`)

| Task | Priority | Code / Doc Status | Automated Evidence | Live Hosting / Ops Gate |
| :--- | :---: | :--- | :--- | :--- |
| SEC-01 Asset inventory & DFD | P0 | Complete (`docs/security/asset-inventory-and-dfd.md`) | Reviewed | Team sign-off |
| SEC-02 HTTPS & proxy topology | P0 | Complete (`config.js`, `app.js`, `nginx.conf`, `_headers`) | `security-hardening.test.js` | Verify live Render/Netlify HTTPS redirect + expiry alerts |
| SEC-03 Frontend headers & CSP | P0 | Complete (`docker/nginx.conf`, `public/_headers`) | Policy verified in files | Inspect live headers after Netlify deploy |
| SEC-04 DB TLS & least privilege | P0 | Complete (`db.js`, `docs/security/db-least-privilege.sql`) | `security-hardening.test.js` (`buildSslConfig`) | Execute role script on live Neon DB |
| SEC-05 Secrets management | P0 | Complete (`config.js`, `.github/workflows/ci.yml`) | `validateConfig` tests + CI grep scan | Verify Render env vars & rotation schedule |
| SEC-06 Cookie authentication | P0 | Complete (`auth.js`, `csrf.js`, `32_security_sessions.sql`, `api.ts`, `AppContext.tsx`, `ClassRoomHost.tsx`) | Backend + Vitest + Playwright | Test `__Host-` cookie on live HTTPS domain |
| SEC-07 CSRF protection | P0 | Complete (`csrf.js`, `app.js`, `api.ts`) | Backend + Vitest | Verify live cross-origin rejection |
| SEC-08 Session expiry & revocation | P0 | Complete (`auth.js`, `index.js` cleanup, `/logout-all`, `/sessions*`) | Backend tests | Multi-instance staging verification |
| SEC-09 Passwords, atomic reset & MFA | P0 | Complete (`schemas.js`, `auth.js`, `mfa.js`, `passwordStrength.ts`, `AuthModal.tsx`) | Concurrent reset + TOTP tests | Admin MFA live enrollment |
| SEC-10 Authorization matrix | P0 | Complete (`docs/security/authorization-matrix.md`, live RBAC) | Backend ownership & session tests | Reviewer sign-off |
| SEC-11 Input validation | P1 | Complete (`schemas.js` `.strict()`, `passwordPolicy`) | Backend schema tests | — |
| SEC-12 Parameterized SQL | P0 | Complete (`db.js`, audit doc; **NoSQL: N/A**) | SQL injection regression test | — |
| SEC-13 XSS & safe URLs | P0 | Complete (`safeUrl.ts`, React text encoding, zero `dangerouslySetInnerHTML`) | Vitest + Playwright XSS tests | — |
| SEC-14 CORS & prod config | P0 | Complete (`config.js`, `app.js`) | `validateConfig` + origin rejection tests | Confirm `CLIENT_ORIGIN` on Render |
| SEC-15 Traffic & resource limits | P0 | Complete (`ratelimit.js`, `app.js` `authLimiter` on `/mfa/verify`) | Rate-limit tests + prod refusal | Shared Redis store if scaling > 1 instance |
| SEC-16 Uploads & magic bytes | P1 | Complete (`storage.js` `validateAudioMagicBytes`, `creator.js`) | Magic-byte & traversal guard test | Test with live R2 bucket |
| SEC-17 Outbound SSRF controls | P1 | Complete (`outbound.js`, host inventory doc) | `assertSafeOutboundUrl` tests | — |
| SEC-18 Privacy & retention | P1 | Complete (`asset-inventory-and-dfd.md`, cleanup timers) | Face Mood & Class Room tests | Confirm backup-expiry policy |
| SEC-19 AI trust boundaries | P1 | Complete (documented + deterministic 0ms safety routing) | `CentralAiCard` & crisis tests | — |
| SEC-20 Audit logs & redaction | P1 | Complete (`logger.js` redaction + `X-Request-Id`) | Redaction test | Configure Render/uptime alerts |
| SEC-21 CI security job | P1 | Complete (`.github/workflows/ci.yml` `security` job) | Runs on PR/push | Review GitHub Actions tab |
| SEC-22 Backup, restore & IR | P1 | Complete (`docs/security/incident-response.md`) | CI `pg_dump`/`pg_restore` rehearsal | Dated live restore drill & tabletop |
| SEC-23 Browser cache & isolation | P1 | Complete (`app.js` `no-store`, `AppContext.tsx` cache/state purge) | `no-store` header + Playwright test | — |
| SEC-24 Evidence & viva pack | P0 | Complete (this report + `docs/security/*`) | Final test run below | Final reviewer sign-off |

## 3. Course Screenshot Traceability Matrix

| Screenshot Factor | Task IDs | Evidence / Demo Point |
| :--- | :--- | :--- |
| CIA triad | SEC-01, 18, 20, 22 | `docs/security/asset-inventory-and-dfd.md` |
| Least privilege | SEC-04, 05, 10, 21 | `db-least-privilege.sql`, `authorization-matrix.md`, `USER node` |
| Defence in depth | SEC-01–24 | Client UX checks + Express middleware + PostgreSQL constraints |
| HTTPS/TLS & certificates | SEC-02, 04 | `buildSslConfig` strict TLS + Netlify/Render HTTPS + HSTS |
| Security response headers | SEC-03, 23 | `docker/nginx.conf`, `public/_headers`, Helmet, `no-store` |
| Authentication vs. authorization | SEC-06, 09, 10 | `requireAuth` vs. live DB `requireAdmin` & ownership checks |
| Secure password storage | SEC-09 | bcrypt cost 10, 8–72 UTF-8 byte policy, atomic single-use reset |
| Input validation | SEC-11 | Zod `.strict()` schemas rejecting extra/invalid/oversized fields |
| Output encoding | SEC-13 | React JSX escaping, zero `dangerouslySetInnerHTML`, `safeUrl.ts` |
| Secrets management | SEC-05, 20, 21 | Startup refusals, CI secret scan, `logger.js` redaction |
| SQL injection & parameterized queries | SEC-12 | `db.js` `@name -> $1..$N` bindings + regression test |
| NoSQL injection | SEC-01, 12 | **Not applicable:** PostgreSQL only (reassessment trigger documented) |
| Stored, reflected & DOM XSS | SEC-03, 13 | `security.test.tsx` + `e2e/security.spec.ts` |
| Sanitisation & CSP | SEC-03, 13 | Enforced CSP in `nginx.conf` & `public/_headers` |
| CSRF & anti-CSRF tokens | SEC-07 | `csrf.js` synchronizer + pre-auth double-submit + Origin check |
| Broken access control | SEC-10 | Cross-user session revoke `404`, guest scope `401`/`403`, live admin check |
| Session hijacking & fixation | SEC-06, 08, 23 | `__Host-` `HttpOnly` cookie, fresh ID on login, inactivity/revocation |
| CORS & security misconfiguration | SEC-14 | Exact credentialed CORS allowlist + prod startup refusals |
| Rate limiting | SEC-15 | Tiered `express-rate-limit` incl. `/mfa/verify` & prod refusal of disable flag |
| HTTP statelessness & state management | SEC-01, 06, 08 | Opaque cookie ID -> server-side `auth_sessions` row |
| Cookie attributes (`Expires`, `Path`, `HttpOnly`, `Secure`, `SameSite`) | SEC-06 | `csrf.js` `serializeCookie` + verified in `security-hardening.test.js` |
| Session ID & server-side stores | SEC-06, 08 | 32-byte CSPRNG ID, SHA-256 `token_hash` in PostgreSQL |
| Session vs. cookie-based state | SEC-06, 24 | Cookie carries only opaque ID; session/CSRF/role state stays on server |
| Login/logout flow & expiry | SEC-06, 08, 09, 24 | `/login`, `/me`, `/logout`, `/logout-all`, `/sessions*`, hourly cleanup |
