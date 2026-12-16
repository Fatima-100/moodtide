# Class Mood Room — Spec, Privacy, Safety, SQL & Security (CR01–CR03, CR18, CR22)

- **Owner (Spec, SQL, Backend, Security & Load Test):** Member A
- **Owner (Host Big-Screen UI, Guest `/join/CODE` Phone UI & E2E):** Member B
- **Feature Flag (`BF01`):** `FEATURE_CLASS_MOOD_ROOM=false` by default until all tests pass.

---

## 1. Roles, Flow & Limits (CR01)

| Role | Authentication | Capabilities |
| :--- | :--- | :--- |
| **Host** | Signed-in MoodTide account (`requireAuth`) | Creates room, shows QR code & 6-char code on projector, sees aggregate mood cloud + class satisfaction meter, plays music on host device only, locks/unlocks room, removes a guest, ends room. |
| **Guest** | Anonymous short-lived room-scoped JWT (`2h`, **zero cookies**, no account required) | Scans QR or opens `/join/CODE`, receives a random friendly name (e.g. `Calm Otter`), picks one of 5 moods + energy `0–100` + optional fixed emoji, can update vote at most once every 2 seconds. Phone stays silent. |

### Limits
- **Max guests per room:** `60` (configurable up to `120`, default `60`).
- **Room lifetime:** `90` minutes from creation (auto-closed on expiry; rows deleted after `24` hours by cleanup job).
- **Plan limit (`CR17`):** Free plan = `1` class room/day (`402 LIMIT_REACHED`); Premium = unlimited.
- **What is stored:** Only `class_rooms` metadata (`room_id`, `host_user_id`, `code`, `status`, `max_guests`, `expires_at`) and anonymous `class_room_votes` (`guest_id`, random `guest_name`, `mood_label`, `energy`, optional fixed `emoji`, `voted_at`). Zero guest PII, zero free text, zero audio/video.

---

## 2. Privacy & Safety Design (CR02, CR03)

- **Anonymous Guests (`CR02`):** Guests never sign in or enter a name. The server assigns a random two-word alias (e.g., `Calm Otter`, `Gentle Falcon`).
- **3-Vote Privacy Threshold (`CR02`):** The big screen shows **group totals only** and suppresses mood totals/blend until **at least 3 people have voted**. With `0–2` votes, `/state` returns `waiting_for_more: true` and `blend: null` so no individual student's mood can be singled out on the projector.
- **Zero Free Text (`CR03`):** Guests cannot type any text anywhere. Only the 5 fixed mood labels (`happy`, `calm`, `sad`, `energetic`, `stressed`), integer energy (`0–100`), and an optional emoji from a 6-item allowlist (`🌊`, `✨`, `☀️`, `🌧️`, `⚡`, `🎧`) are accepted—enforced by both Zod `.strict()` and PostgreSQL `CHECK` constraints.
- **Host Controls (`CR03`):** Host can lock the room (blocks new joins), remove any guest (deletes their vote & revokes their guest token immediately), or end the room (invalidates the 6-char code immediately).

---

## 3. Endpoints & Screens (CR01 / CR06)

| Method & Path | Auth | Purpose |
| :--- | :--- | :--- |
| `POST /api/class-rooms` | Host (`requireAuth`) | Create a 90-min room (`max_guests: 60`), returns `room_id`, `code`, `join_path`. Enforces Free plan `1/day` limit (`402`). |
| `GET /api/class-rooms/code/:code` | Public (IP-guarded) | Public room status (`status`, `guest_count`, `max_guests`, `waiting_for_more`). Returns `404` on expired/ended/invalid code; IP locked after 10 wrong codes. |
| `POST /api/class-rooms/code/:code/join` | Public (IP-guarded) | Join open room; returns random `guest_name` + 2h room-scoped `guest_token` (no cookies). |
| `POST /api/class-rooms/:id/vote` | Guest token (room-scoped) | Upsert guest's mood (`INSERT ... ON CONFLICT`), max 1 vote / 2s per token. |
| `GET /api/class-rooms/:id/state` | Host or Guest token | Current aggregate state + group blend + recommended songs (`ETag` / `304` supported). |
| `GET /api/class-rooms/:id/events` | Host or Guest token | Server-Sent Events (SSE) live stream of room updates. |
| `POST /api/class-rooms/:id/lock` | Host only | Lock or unlock room (`{ locked: boolean }`). |
| `DELETE /api/class-rooms/:id/guests/:guestId` | Host only | Remove guest, delete their vote, and revoke their token. |
| `POST /api/class-rooms/:id/end` | Host only | End room and expire its join code immediately. |

---

## 4. ER Diagram & Group Blend SQL (CR04, CR05, CR22)

```mermaid
erDiagram
    USERS ||--o{ CLASS_ROOMS : hosts
    CLASS_ROOMS ||--o{ CLASS_ROOM_VOTES : receives
    CLASS_ROOMS ||--o{ CLASS_ROOM_REMOVED_GUESTS : blocks

    CLASS_ROOMS {
        varchar room_id PK
        varchar host_user_id FK
        char code UK
        varchar status
        int max_guests
        timestamptz expires_at
        timestamptz created_at
        timestamptz ended_at
    }
    CLASS_ROOM_VOTES {
        varchar room_id PK,FK
        varchar guest_id PK
        varchar guest_name
        varchar mood_label
        int energy
        varchar emoji
        timestamptz voted_at
    }
    CLASS_ROOM_REMOVED_GUESTS {
        varchar room_id PK,FK
        varchar guest_id PK
        timestamptz removed_at
    }
```

### Why Totals Wait for 3 Votes & How Blend Works (`v_class_room_blend`)
- Each mood maps to its 4D centroid `(pleasantness, arousal, stress, social)`.
- `v_class_room_blend` computes the room mean across votes, caps any single vote's pull to `1 / GREATEST(vote_count, 3)`, snaps the blended vector to the nearest of the 5 moods, and calculates **class satisfaction (`0–100`)** as `ROUND(100 * (1 - avg_distance / 2.0))`.
- When `vote_count < 3`, the API sets `waiting_for_more: true` and hides individual/aggregate mood breakdowns so nobody's vote is exposed on the classroom screen.

---

## 5. Security Threat Table (CR18)

| Threat | Protection | Verification / Test |
| :--- | :--- | :--- |
| **Fake joins / room stuffing** | `max_guests` enforced in transaction (`60` default), host can lock room & remove guests (`class_room_removed_guests`). | `test/class-rooms.test.js` (lock & remove guest tests) |
| **Room code guessing** | 6-char unambiguous alphabet (`32^6 ≈ 1.07B` codes); IP locked out for 15 min after `10` wrong codes (`429`); codes die immediately when ended/expired (`404`). | `test/class-rooms.test.js` (10 wrong codes -> `429`; ended code -> `404`) |
| **Stolen guest token used elsewhere** | Signed JWT has `scope: 'class_room_guest'` & `room_id`; `requireAuth` rejects it (`401`) on all app endpoints because it has no `Auth_Sessions` row; `requireClassRoomGuest` rejects it (`403`) on other rooms. | `test/class-rooms.test.js` (guest token refused on `/api/profile` & other rooms) |
| **Someone posing as host** | Host routes (`lock`, `remove guest`, `end`) require full `requireAuth` AND verify `room.host_user_id === req.user.id` (`403` otherwise). | `test/class-rooms.test.js` (guest & non-host refused `401`/`403`) |
| **Flooding live updates / votes** | Dedicated `classRoomLimiter` (`6000 req / 15m`, exempt from `apiLimiter`) prevents classroom Wi-Fi 429s; vote endpoint enforces `1 vote / 2s` per guest token (`429`) and `INSERT ... ON CONFLICT` upsert. | `test/class-rooms.test.js` + `scripts/load-test-class-room.mjs` (60 guests) |
| **Group data leaks (< 3 votes / free text)** | Zero free-text fields in Zod `.strict()` & DB `CHECK`; group blend/totals hidden when `vote_count < 3`; expired votes purged by cleanup job (`24h` max retention). | `test/class-rooms.test.js` (3-vote rule, bad mood/text rejected, cleanup) |
