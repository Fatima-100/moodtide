# BF03 — Security Review Sign-Off (`FM04`, `FM18`, `CR18`)

- **Review Date:** `2026-12-16`
- **Reviewer:** Member A (Backend, Data & Security)
- **Scope:** Face Mood DJ (`FM01–FM04`, `FM15–FM16`, `FM18`), Class Mood Room (`CR01–CR11`, `CR17–CR18`, `CR20`), and Feature Switches (`BF01`).

---

## 1. FM04 — Camera Permissions & Hosting Headers Checklist

| Item | Status | Evidence / Implementation |
| :--- | :---: | :--- |
| `Permissions-Policy: camera=(self)` set on API responses | **Pass** | `moodtide-backend/server/src/app.js` sets `Permissions-Policy: camera=(self), microphone=(self), geolocation=()`; verified by `test/fm-face-mood-dj.test.js`. |
| `Permissions-Policy: camera=(self)` set on Nginx web container | **Pass** | `docker/nginx.conf` sets `Permissions-Policy`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: strict-origin-when-cross-origin`; verified by `test/fm-face-mood-dj.test.js`. |
| Feature switch defaults to `false` until enabled (`BF01`) | **Pass** | `FEATURE_FACE_MOOD_DJ` defaults to `false` in `config.js`; `POST /api/checkins` with `source: 'camera'` returns `503` when off. |
| Under-18 & camera-notice gate (`FM03`) | **Pass** | `profile.js` forces `camera_mood_notice_accepted = false` for `under_18`; `POST /api/checkins` rejects ineligible camera check-ins with `403`. |

---

## 2. FM18 — Privacy & Zero-Media Network Guarantee Checklist

| Item | Status | Evidence / Implementation |
| :--- | :---: | :--- |
| Strict check-in schema rejects any image/video/frame/base64 field | **Pass** | `checkinSchema.strict()` in `moodtide-backend/server/src/schemas.js`; verified by `test/fm-face-mood-dj.test.js`. |
| Database migration holds zero image/video/blob columns | **Pass** | `db/init/30_face_source.sql` adds only `source VARCHAR(16)` and `camera_mood_notice_accepted BOOLEAN`; verified by `test/fm-face-mood-dj.test.js`. |
| Automated Playwright network privacy test | **Pass** | `e2e/face-mood.spec.ts` intercepts all `/api/**` requests and fails if any request body contains image/video/base64/landmark data or exceeds 256 bytes. |
| Export & delete include `source` (`FM16`) | **Pass** | `privacy-data.js` exports all `mood_checkins` columns via `to_jsonb(t)` and deletes via `ON DELETE CASCADE`. |
| English & Urdu camera privacy rules published (`FM02`) | **Pass** | `src/pages/PrivacyEthicsPage.tsx` (`data-testid="face-mood-privacy-rules"`) displays all rules in English and Urdu RTL. |

---

## 3. CR18 — Class Mood Room Threat Model & Verification Checklist

| Threat | Mitigation Verified | Automated Test | Status |
| :--- | :--- | :--- | :---: |
| **Fake joins / room stuffing** | `max_guests` (`60` default, `CHECK 3..120`) enforced in transaction; host lock (`POST /:id/lock`) & guest removal (`DELETE /:id/guests/:guestId`). | `test/class-rooms.test.js` | **Pass** |
| **Room code guessing** | 6-char unambiguous alphabet (`32^6` space, no `0/O/1/I`); IP locked out for 15 min after `10` wrong codes (`429`); expired/ended codes return `404`. | `test/class-rooms.test.js` | **Pass** |
| **Stolen guest token used elsewhere** | Signed `2h` JWT carries `scope: 'class_room_guest'` + `room_id`; zero cookies; refused (`401`) on all app routes and (`403`) on other rooms. | `test/class-rooms.test.js` | **Pass** |
| **Someone posing as host** | Host routes (`lock`, `remove guest`, `end`) require full `requireAuth` (`Auth_Sessions`) AND verify `room.host_user_id === req.user.id`. | `test/class-rooms.test.js` | **Pass** |
| **Flooding live updates / votes** | Dedicated `classRoomLimiter` (`6000 req / 15m`, exempt from `apiLimiter`), `ETag` (`304`), SSE push, `1 vote / 2s` per token (`429`), `INSERT ... ON CONFLICT`. | `test/class-rooms.test.js` + `scripts/load-test-class-room.mjs` | **Pass** |
| **Group data leaks (< 3 votes / free text)** | Zero free-text fields in Zod `.strict()` & DB `CHECK`; group totals suppressed when `vote_count < 3`; expired votes deleted & rooms purged after 24h (`index.js` timer). | `test/class-rooms.test.js` | **Pass** |
| **Feature switch defaults to `false` (`BF01`)** | `FEATURE_CLASS_MOOD_ROOM` defaults to `false`; `/api/class-rooms/*` returns `503` when off. | `test/class-rooms.test.js` | **Pass** |

---

## Sign-Off
- **Member A Sign-Off:** Signed off on `2026-12-16` — all `FM04`, `FM18`, `CR18`, `BF01`, and `BF02` controls verified with `0` open security defects and `0` high-severity production vulnerabilities.
