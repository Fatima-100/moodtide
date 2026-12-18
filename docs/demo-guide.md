# MoodTide — 5-Minute Live Demo Script, Rehearsal & Day-Before Checklist (FM21, CR21, BF04, BF06)

- **Feature flags required on demo server (`.env` / Render):**
  ```env
  FEATURE_FACE_MOOD_DJ=true
  FEATURE_CLASS_MOOD_ROOM=true
  ```
- **Target runtime:** **5 minutes** (rehearse 3 times with a stopwatch; keep 30s buffer for Q&A).

---

## 1. The 5-Minute Demo Script (BF04)

| Time | Segment | What to Show on Screen | What to Say | Backup if Live Fails |
| :--- | :--- | :--- | :--- | :--- |
| **0:00 – 0:40** | **1. Hook & Overview** | Home (`/`) logged in as demo listener. | *"MoodTide is a mood-aware, Pakistan-first music and wellbeing app in English and Urdu. Today we'll demo two privacy-first live features: Face Mood DJ and Class Mood Room."* | Open pre-loaded tab; refresh once beforehand. |
| **0:40 – 2:00** | **2. Face Mood DJ (with teacher)** (`FM21`) | Tap **Read my mood** on Home -> show EN/Urdu privacy notice -> tap **Allow camera & read my mood** -> point out red **Camera on** badge, 2s calibration (*"Relax your face"*), 3s scan -> result card (*"You look: Happy (XX%)"*) -> show override buttons -> tap **Play mix** -> show *"Chosen from your expression, on this device"* badge. | *"Everything runs on this device using a self-hosted MediaPipe model — zero CDN calls, zero pictures saved or sent. We calibrate 2 seconds of your neutral face first so glasses or a serious resting face aren't misread, and your override always wins."* | Tap **Demo mode (simulated)** (clearly labelled simulated) OR play the pre-recorded 45-second screen capture video stored locally on Desktop. |
| **2:00 – 3:45** | **3. Class Mood Room (whole class)** (`CR21`) | Open **More → Class Mood Room** (`/class-room`) -> click **Start Class Mood Room** -> show huge QR code + 6-char code -> invite 1–2 students first to show **Waiting for more votes (2 / 3)** -> invite rest of class to scan -> watch bubble cloud, split bar, and **Class Satisfaction %** appear -> click **Start music** (host device only) -> toggle **Lock room** or **Pause blend**. | *"Students scan with zero sign-in and zero cookies — they get a random name like Calm Otter and can't type free text. Totals stay hidden until 3 votes arrive. Music plays only on my projector laptop, and mood shifts queue the next song smoothly without cutting audio."* | If classroom Wi-Fi drops, click **Demo crowd (15 simulated)** — clearly labelled as simulated — to walk through the bubble cloud, split bar, satisfaction meter, and host controls with zero guest network traffic. |
| **3:45 – 4:40** | **4. Under the Hood (SQL & Security)** | Open `docs/face-mood-dj.md` (SQL snippet) & `docs/class-mood-room.md` (ER diagram + `v_class_room_blend` + threat table). Optionally open DevTools Network tab showing `POST /api/checkins` is ~60 bytes (`{ mood, energy, source: "camera" }`). | *"Only a 60-byte JSON object ever leaves the phone. PostgreSQL enforces the 5 moods, `0–100` energy, `source IN ('manual','voice','camera')`, one-vote-per-guest `ON CONFLICT`, and 24-hour auto-cleanup. Both features sit behind server feature flags."* | Keep `docs/face-mood-dj.md` and `docs/class-mood-room.md` open in two pinned browser tabs. |
| **4:40 – 5:00** | **5. Wrap-Up & Limits** | Switch back to Home or Privacy & Ethics (`/ethics`). | *"Face Mood DJ is clearly labelled fun mode, expressions only — never a diagnosis. If someone needs real support, MoodTide routes straight to verified Pakistan helplines offline with zero tracking. Happy to take questions!"* | — |

---

## 2. Classroom Rehearsal Guide (FM21, CR21)

### Face Mood DJ Setup (`FM21`)
- **Lighting:** Stand facing a window or bright ceiling light; avoid standing directly in front of a bright projector beam or window (backlighting lowers landmark confidence).
- **Pre-warm model:** Open **Read my mood** once on the demo laptop before class starts so the service worker caches `/models/face_landmarker.task` (~3.76 MB) and WASM files (`< 3s` load on repeat).
- **Recorded video backup:** Record one 45-second MP4 of a full successful scan (consent → calibration → reading → override → mix starts) and save it locally in case a webcam driver fails.

### Class Mood Room Rehearsal (`CR21`)
- **Network check:** Test once on **school Wi-Fi** (60 devices sharing one NAT IP — verified safe by `classRoomLimiter = 6000 req / 15 min` and `e2e/class-room.spec.ts` 20-window test) and once on **mobile data hotspot**.
- **Projector colors & resolution:** Verify at **1280×720** and **1920×1080** that the white QR card has high contrast and bubble numbers are readable from the back row.
- **QR size test:** Walk to the back row of the classroom and scan the projected QR with both an Android and iOS phone camera. If distance is too far, read out the 6-character code (`moodtide.../join/CODE`).
- **Two full rehearsals:**
  - [ ] Rehearsal 1 (date/time: __________, duration: ___m ___s, issues: ____________________)
  - [ ] Rehearsal 2 (date/time: __________, duration: ___m ___s, issues: ____________________)

---

## 3. Day-Before Final Checklist (BF06)

- [ ] **Live site & API health:** `GET /api/health` returns `{"ok":true,"db":"connected"}` and `GET /api/features` returns `{"face_mood_dj":true,"class_mood_room":true}`.
- [ ] **Database migrations:** Confirm `29_central_ai.sql`, `30_face_source.sql`, and `31_class_rooms.sql` are applied on the live Neon database.
- [ ] **HTTPS & camera permission:** Test camera permission in Chrome/Edge on the exact demo laptop over HTTPS (or `localhost`); confirm no `Permissions-Policy` or CSP errors in DevTools console.
- [ ] **Demo account ready:** Host account signed in (or credentials saved in password manager); under-18 account NOT used for Face Mood DJ; `camera_mood_notice_accepted` works smoothly.
- [ ] **Audio output:** Test laptop speakers / classroom HDMI or 3.5 mm audio cable with a Jamendo/Audius track; confirm guest phones stay silent.
- [ ] **Projector & QR from back row:** Verify 1280×720 projector fit and back-row QR scan (no horizontal scrolling).
- [ ] **Backups verified:**
  - [ ] `Demo mode (simulated)` button works on Face Mood DJ.
  - [ ] `Demo crowd (15 simulated)` button works on Class Mood Room (even with Wi-Fi turned off).
  - [ ] Recorded 45-second Face Mood DJ fallback video plays offline.
- [ ] **Hardware & power:** Laptop at 100% + charger packed; phone at 100% + mobile hotspot ready; **spare device** (second laptop/phone) charged and tested.
