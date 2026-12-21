# Authorization Matrix, Input Validation, SQL, XSS & Outbound Inventory (SEC-10, SEC-11, SEC-12, SEC-13, SEC-17)

Prepared: 2026-12-21

## 1. Route / Role / Ownership Matrix (`SEC-10`)

| Resource | Anonymous | Regular User (Owner) | Another User | Admin (DB-verified) | Class Room Guest JWT |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Public catalog / charts / `/api/features` | Allow | Allow | Allow | Allow | Allow |
| `/api/auth/me`, `/sessions`, `/logout-all` | `401` | Allow (own only) | `404` on other `sid` | Allow (own only) | `401` |
| `/api/auth/mfa/setup`, `/verify` | `401` | `403` | `403` | Allow | `401` |
| `/api/profile`, `/api/privacy/*`, `/api/me/*` | `401` | Allow (own only; under-18 locked `403`) | `403`/`404` | Allow (own only) | `401` |
| `/api/playlists/:id` (private) | `401` | Allow (owner/collab) | `403`/`404` | Read only via report moderation | `401` |
| `/api/friends/*`, `/api/rooms/*` | `401` | Allow (blocked users `403`) | `403` | Same as user | `401` |
| `/api/class-rooms` (`POST`, `lock`, `remove`, `end`) | `401` | Allow (host only) | `403` | Host only | `401`/`403` |
| `/api/class-rooms/:id/vote` | `401` | `401` (guest token only) | `403` | `401` | Allow (own `room_id` only) |
| `/api/creator/uploads/*` | `401` | Allow (own creator rows) | `404` | Moderation queue only | `401` |
| `/api/admin/*`, `/api/debug/score-breakdown` | `401` | `403` | `403` | Allow (live DB role check) | `401` |

Frontend route hiding is presentation only; every authorization check above is enforced in Express middleware/handlers and verified by automated negative tests.

## 2. Input Validation & Mass-Assignment Controls (`SEC-11`)

- All JSON bodies pass `express.json({ limit: '100kb' })` and Zod schemas in `moodtide-backend/server/src/schemas.js`.
- **`.strict()` enforcement:** `registerSchema`, `loginSchema`, `forgotPasswordSchema`, `resetPasswordSchema`, `mfaVerifySchema`, `checkinSchema`, `createClassRoomSchema`, `guestVoteSchema`, and `lockClassRoomSchema` reject unknown fields (`role`, `user_id`, `plan`, `image`, `video`, `frame`, `landmarks`) with HTTP `400`.
- **Password bounds:** `8` characters minimum, `72` UTF-8 bytes maximum (prevents silent bcrypt truncation).
- **Malformed JSON / oversized payloads:** Return safe `400` / `413` responses without stack traces.
- **Anonymous search hardening (`N01`/`N02`):** Unauthenticated search is strictly local-only; non-admin imports are capped daily and held inactive (`is_active = false`).

## 3. SQL Parameterization & NoSQL Applicability (`SEC-12`)

- **Parameterized wrapper:** Every database query runs through `query(text, params, tx)` in `moodtide-backend/server/src/db.js`, converting named `@param` placeholders into positional `$1, $2, ...` bindings passed via `values[]`. Missing parameters throw immediately.
- **Dynamic SQL audit:**
  - `routes.js` `ORDER BY` / sort clauses use fixed `switch` allowlists (never raw query-string identifiers).
  - Column lists (`SONG_COLS`, `UPLOAD_COLS`) are static module constants.
  - `matchMoodQuery()` returns hardcoded SQL predicate fragments paired with bound parameter values.
- **NoSQL Injection (`SEC-01`, `SEC-12`):** **Not applicable.** MoodTide uses **PostgreSQL only** (zero MongoDB, Redis, CouchDB, or DynamoDB document stores). *Reassessment trigger:* If any NoSQL store or JSON-query DSL is added later, reopen `SEC-12` before merge.

## 4. XSS Context Review (`SEC-13`)

- **Zero `dangerouslySetInnerHTML` / `innerHTML`:** Confirmed via repo-wide search across `src/`.
- **React auto-escaping:** Song titles, artist names, playlist descriptions, search queries, chat replies, and mood labels render inside JSX text nodes.
- **URL scheme validation:** `src/lib/safeUrl.ts` (`isSafeHttpUrl`, `sanitizeExternalUrl`) allows only `http:`, `https:`, and same-origin relative paths (`/`), rejecting `javascript:`, `data:`, and `vbscript:`.
- **CSP defence in depth (`SEC-03`):** Enforced in `docker/nginx.conf` and `public/_headers` (`object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`, `'wasm-unsafe-eval'` strictly for local MediaPipe WASM).

## 5. Outbound Host Allowlist & SSRF Controls (`SEC-17`)

| Integration | Host | Protocol | Control |
| :--- | :--- | :--- | :--- |
| Jamendo API | `api.jamendo.com` | HTTPS | Fixed endpoint |
| Audius API | `*.audius.co` | HTTPS | Fixed discovery host |
| YouTube Data API | `www.googleapis.com` | HTTPS | Fixed endpoint |
| Last.fm API | `ws.audioscrobbler.com` | HTTPS | Fixed endpoint |
| Resend Email | `api.resend.com` | HTTPS | Fixed endpoint |
| AI Providers | `generativelanguage.googleapis.com`, `api.groq.com`, `openrouter.ai` | HTTPS | Fixed provider URLs + timeout |
| Cloudflare R2 | `<account>.r2.cloudflarestorage.com` | HTTPS | Signed S3 SDK client |

Shared helper `moodtide-backend/server/src/outbound.js` (`assertSafeOutboundUrl`, `assertSafeOutboundUrlWithDns`, `safeFetch`) blocks loopback (`127.0.0.0/8`, `::1`), RFC1918 private ranges (`10/8`, `172.16/12`, `192.168/16`), link-local / cloud metadata (`169.254.0.0/16`, `fe80::/10`), IPv4-mapped IPv6 (`::ffff:127.0.0.1`), caps redirects (`maxRedirects = 2`), enforces timeouts (`8s`), and caps response size (`2 MB`).
