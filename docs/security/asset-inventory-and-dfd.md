# Asset Inventory, Trust Boundaries, Data Flows & Privacy Classification (SEC-01, SEC-18, SEC-19)

Prepared: 2026-12-21  
Branch: `feat/sec01-sec24-security-hardening`

## 1. Trust Boundaries & Data Flow Diagram

```mermaid
flowchart LR
    Browser["Browser / Phone SPA (Untrusted Client)"]
    Guest["Class Room Guest Phone (Anonymous, zero cookies)"]
    Edge["HTTPS Edge / Reverse Proxy (Netlify / Nginx / Render)"]
    API["Express API (moodtide-backend/server)"]
    DB["PostgreSQL + pgvector (TLS verified)"]
    R2["Cloudflare R2 (Private audio bucket)"]
    AI["Optional AI Providers (Gemini / Groq / OpenRouter)"]
    Media["External Music APIs (Jamendo / Audius / YouTube / Last.fm)"]
    Mail["Resend Email API"]

    Browser -->|"HTTPS + __Host-moodtide_session (HttpOnly) + X-CSRF-Token"| Edge
    Guest -->|"HTTPS + room-scoped 2h Bearer JWT (credentials: omit)"| Edge
    Edge -->|"Forwarded proto & IP (trust proxy hops)"| API
    API -->|"Parameterized SQL + TLS (rejectUnauthorized: true)"| DB
    API -->|"Short-lived signed PUT (10m) / GET (1h)"| R2
    API -->|"Redacted prompt + timeout + Zod validation"| AI
    API -->|"Fixed allowlisted hosts (authenticated / capped)"| Media
    API -->|"Password reset link only"| Mail
```

## 2. Asset & Route Family Inventory

| Route Family | Auth Method | Allowed Roles | Sensitivity | Owner |
| :--- | :--- | :--- | :--- | :--- |
| `/api/health`, `/api/health/live`, `/api/features` | Public | Anyone | Low | Ops / Backend |
| `/api/songs`, `/api/genres`, `/api/artists`, `/api/charts/pakistan` | Public (local-only search for anon) | Anyone | Low | Backend |
| `/api/public/playlists/:slug` | Public (excludes under-18 & private) | Anyone | Low | Backend |
| `/api/auth/csrf`, `/register`, `/login`, `/forgot-password`, `/reset-password` | Pre-auth double-submit CSRF (browser) + `authLimiter` | Anyone | Critical | Backend |
| `/api/auth/me`, `/logout`, `/logout-all`, `/sessions*` | HttpOnly cookie (`__Host-moodtide_session`) or Bearer JWT | Authenticated owner | High | Backend |
| `/api/auth/mfa/setup`, `/api/auth/mfa/verify` | Session + `requireAdmin` (+ `authLimiter` on verify) | `admin` | Critical | Backend |
| `/api/profile`, `/api/onboarding`, `/api/me/*`, `/api/privacy/*` | Authenticated session (`no-store`) | Account owner | High (PII) | Backend |
| `/api/checkins`, `/api/mood/*`, `/api/wellbeing/*`, `/api/support/*` | Authenticated session (`no-store`) | Account owner (18+ gated for camera/wellbeing) | Critical (Wellbeing) | Backend |
| `/api/ai/*` | Authenticated session (`no-store`) | Account owner (free-plan capped) | High | Backend |
| `/api/playlists/*`, `/api/friends/*`, `/api/inbox/*`, `/api/rooms/*` | Authenticated session | Owner / member (block-enforced) | Medium | Backend |
| `/api/class-rooms` (create/lock/remove/end) | Host authenticated session | Room host | Medium | Backend |
| `/api/class-rooms/code/*`, `/:id/vote` | Public / room-scoped 2h guest JWT (zero cookies) | Anonymous guest (max 60) | Low (zero PII / text) | Backend |
| `/api/creator/*` | Authenticated session + creator row | Creator owner | Medium | Backend |
| `/api/admin/*`, `/api/debug/*` | Session + live DB `Roles` check (`requireAdmin`) | `admin` | Critical | Backend |

## 3. CIA Triad Mapping

- **Confidentiality:** bcrypt cost-10 passwords, SHA-256 hashed session & reset tokens, AES-256-GCM encrypted admin TOTP secrets, `HttpOnly` `__Host-` session cookies, on-device Face Mood DJ (zero frames leave browser), 3-vote Class Mood Room privacy threshold, `Cache-Control: no-store, private` on sensitive endpoints, redacted structured logs.
- **Integrity:** Zod `.strict()` schemas, parameterized PostgreSQL queries (`$1..$N`), atomic transactions (`withTx`), atomic single-use password resets (`UPDATE ... RETURNING`), magic-byte audio upload verification, CSRF synchronizer/double-submit protection, database `CHECK` & `FOREIGN KEY` constraints, audit logging.
- **Availability:** Layered `express-rate-limit` limiters, DB pool cap (`max: 10`), 8s connection timeout, 60s statement timeout, scheduled expired room/session cleanup jobs, AI provider timeout & rule-based fallback.

## 4. Data Classification & Retention (`SEC-18`)

| Data Class | Stores | Retention | Deletion / Export |
| :--- | :--- | :--- | :--- |
| **Account credentials & sessions** | `users`, `auth_sessions`, `password_resets`, `user_mfa` | Active + 24h post-expiry/revocation purge (`cleanupExpiredSessions`) | Account delete cascades; hashes never exported |
| **Mood check-ins & listening history** | `mood_checkins` (incl. `source`), `listening_history` | User-controlled (pause/clear anytime) | Exported via `/api/privacy/export`; deleted on cascade |
| **Wellbeing & support chat** | `wellbeing_assessments`, ephemeral support sessions | Consented 18+ only; chat cleared on exit; zero analytics logging of crisis text | Exported/revoked in Privacy Dashboard |
| **Face Mood DJ media** | **Never stored anywhere** (on-device WASM only) | 0 seconds (tracks stopped < 1s on stop/hide/leave) | Only `{ mood, energy, source: 'camera' }` saved |
| **Class Mood Room votes** | `class_rooms`, `class_room_votes` | 90-min room TTL; votes cleared on close; rooms purged after 24h (`cleanupExpiredClassRooms`) | Anonymous random alias; zero PII or free text |
| **Behaviour / search text** | `user_events`, search logs | Opt-in only (off by default); search text purged after 90 days | Reset/disable in Profile & Privacy |

## 5. AI & Provider Trust Boundaries (`SEC-19`)

- **Untrusted data rule:** Prompts, lyrics, voice transcripts, and AI replies are treated strictly as untrusted data. Application authorization, database queries, and crisis routing (`0 ms` deterministic regex check before any AI call) remain under deterministic server control.
- **Payload minimization:** AI providers never receive passwords, emails, session cookies, reset tokens, camera frames, or full wellbeing questionnaire answers.
- **Structured validation & fallback:** AI outputs are parsed and rendered strictly as React text nodes (zero HTML injection). When `AI_PROVIDER=none`, keys are invalid, timeouts fire, or daily caps (`402 LIMIT_REACHED`) trigger, MoodTide falls back seamlessly to its rule-based engine.
