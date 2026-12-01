# MoodTide Live Demo Guide & Failure Drills (Task A50)

## 1. Quick Reset Before Every Demo (< 2 minutes)

From the repository root (Git Bash on Windows, or terminal on macOS/Linux) with Docker Desktop running:

```bash
bash scripts/reset-demo.sh
```

This wipes the `moodtide-demo` volume, restores `db/demo.dump`, waits for `/api/health`, and verifies login for all three fresh demo accounts (password for all: `moodtide-demo`):

| Role | Email | Password | Notes |
|---|---|---|---|
| Admin | `admin.demo@example.com` | `moodtide-demo` | Access to `/api/admin/*` and Admin Dashboard |
| Free user | `free.demo@example.com` | `moodtide-demo` | Daily limits active (10 skips, 5 refreshes, 2 journeys, 3 playlists) |
| Premium user | `premium.demo@example.com` | `moodtide-demo` | Unlimited skips, refreshes, journeys, playlists |

---

## 2. Three Rehearsed Mood Scenarios (Known Results)

### Scenario 1: Mood Check-In & Correction ("Sad" -> "Energetic")
- **Account:** `premium.demo@example.com`
- **Steps:**
  1. Submit a **Sad** check-in (energy 2/5) via `POST /api/checkins`.
  2. Observe the 20-song batch: low-energy, low-happiness tracks (ghazal / acoustic / melancholic) with mood match explanations showing low BPM and energy.
  3. Click **"Not my mood"** (`POST /api/mood/correct` with `{ "mood": "energetic" }`).
- **Expected result:** Batch immediately regenerates with high-energy, upbeat tracks (target energy 0.88, tempo ~138 BPM); the old batch is replaced and a `not_my_mood` event is logged.

### Scenario 2: Intra-Session Skip-Aware Re-Ranking (A40)
- **Account:** `premium.demo@example.com`
- **Steps:**
  1. Start a session with an **Energetic** check-in.
  2. Skip **2 fast/high-energy tracks in a row** (`POST /api/events` with `skip` events in the same `session_id`).
  3. Request next picks (`GET /api/suggestions/next?after=<songId>&session=<id>`).
- **Expected result:** Response includes `rule.name = "skip_streak"`; tracks sharing the skipped genre or within $\pm 0.15$ energy are penalised by 40%, exploration rises from 20% to 40%, and calmer/different tracks appear at the top with the `skip_rule` explanation.

### Scenario 3: SaaS Free Limit -> Mock Upgrade -> Admin Dashboard (A25–A27)
- **Account:** `free.demo@example.com`, then `admin.demo@example.com`
- **Steps:**
  1. As `free.demo@example.com`, trigger 10 skips (or 3 playlists / 2 mood journeys) and attempt one more.
  2. Observe HTTP `402` with `{ code: "LIMIT_REACHED", metric, limit, used }` and the upgrade prompt.
  3. Upgrade using test card `4242 4242 4242 4242` (`POST /api/billing/checkout`). Verify the action now succeeds and an invoice appears in `GET /api/billing/invoices`.
  4. Switch to `admin.demo@example.com` and open the Admin Dashboard (`GET /api/admin/metrics`, `GET /api/admin/users`, `GET /api/admin/uploads`, `GET /api/admin/reports`).
- **Expected result:** Premium count and mock monthly revenue increment; no card number appears in logs or database; non-admin gets `403`.

---

## 3. Failure Drills (Practice Twice with Person B)

| Failure | What to do live |
|---|---|
| **1. Wi-Fi off / venue internet drops** | Switch browser tab to `http://localhost:8080` (already running via `bash scripts/reset-demo.sh`). Login, check-ins, suggestions, limits, billing, and admin dashboard all run 100% locally. Note honestly that external YouTube/Jamendo streams require internet. |
| **2. YouTube video blocked or unavailable** | Click a **Jamendo** track (filter by `Lo-Fi Chillhop` or `Indie Folk & Acoustic`, or open the Short-Clip Feed `/api/feed/clips` which uses Jamendo/creator audio only and never YouTube). |
| **3. Hosted Render server asleep (cold start)** | 2 minutes before going on stage, wake the hosted API by hitting `https://moodtide.onrender.com/api/health` until it returns `{"ok":true,"db":"connected"}`. |

---

## 4. Rehearsal Log (Complete with Person B)

- [ ] **Rehearsal 1** (date: ______, duration: ___ min, all 3 scenarios + 3 failure drills)
- [ ] **Rehearsal 2** (date: ______, duration: ___ min, within time limit)
- [ ] **Reset timing verified:** `bash scripts/reset-demo.sh` finished in ___ s (< 120 s)
