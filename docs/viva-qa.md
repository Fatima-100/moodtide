# MoodTide — Teacher / Viva Q&A Sheet (BF05)

One-page concise answers for likely grading and viva questions about **Face Mood DJ** and **Class Mood Room**.

---

### 1. Why does Face Mood DJ run on-device instead of sending photos to a server or AI API?
- **Privacy by architecture:** Facial video is sensitive biometric data. Running MediaPipe Face Landmarker in WebAssembly/WebGL inside the browser means **zero images, frames, or landmarks ever leave the user's phone**.
- **Zero CDN leaks & offline speed:** Both `face_landmarker.task` (~3.76 MB) and the WASM runtime are self-hosted in `public/models/` and cached by our service worker (`CacheFirst`), so it works offline after the first load with zero third-party requests.
- **Cost & latency:** No GPU server bills and no upload round-trip delay; the API only receives a ~60-byte JSON check-in (`{ mood, energy, source: "camera" }`).
- **Provable:** `e2e/face-mood.spec.ts` (`FM18`) intercepts every `/api/*` request during the flow and fails if any `image`, `video`, `frame`, `base64`, or `landmarks` payload appears, and the backend Zod schema uses `.strict()` to reject unknown fields with HTTP `400`.

### 2. How is the mood calculated from a face?
1. MediaPipe outputs 52 numeric **blendshape** scores (`0..1`) such as `mouthSmileLeft/Right`, `cheekSquint`, `browDown`, `browInnerUp`, `eyeWide`, `jawOpen`, and `mouthPress`.
2. **2-second neutral calibration (`FM08`):** The user relaxes their face for 2 seconds; we average those frames into a resting baseline and measure **change from baseline** so glasses, facial hair, or a serious resting face aren't misread as sad or stressed.
3. **3-second averaging (`FM07`):** Over ~3 seconds, we map each valid frame (ignoring frames where no face is detected) into 4 normalized numbers — **pleasantness, arousal, stress, and social** (`0..1`) — and average them.
4. **Classification:** We compute Euclidean distance to MoodTide's 5 mood centroids (`happy`, `calm`, `sad`, `energetic`, `stressed`), return the nearest mood + confidence `%` + energy (`0–100`), and always show **3 one-tap override buttons** so the user's choice wins.

### 3. How does Class Mood Room blend everyone's votes into one song?
- Each vote's mood maps to its 4D centroid `(pleasantness, arousal, stress, social)`.
- `v_class_room_blend` computes the room average, caps any single vote's pull to `1 / GREATEST(vote_count, 3)`, snaps the blended vector to the nearest of the 5 moods, and calculates **class satisfaction (`0–100%`)** from the average distance of each student's vote to the blended center.
- The backend queries active music tracks ordered by closeness to the blended energy & happiness.
- On the host laptop, mood shifts **queue the next song** rather than abruptly cutting the currently playing track, and guests' phones stay completely silent.

### 4. How do you stop abuse, trolling, and spam?
- **Zero free text (`CR03`):** Guests in Class Mood Room cannot type anything — only 5 mood buttons, an integer energy slider (`0–100`), and 6 fixed emojis.
- **No account required, zero cookies, scoped tokens (`CR07`):** Guests receive a 2-hour JWT with `scope: 'class_room_guest'` and `room_id`. It is rejected (`401`) on all regular app endpoints and (`403`) on other rooms.
- **Brute-force protection (`CR08`):** 6-character unambiguous codes (`32^6 ≈ 1.07 billion` combinations); an IP is locked out for 15 minutes after 10 wrong codes (`429`). Codes die immediately when the room ends.
- **Classroom Wi-Fi & vote throttling (`CR09`, `CR10`):** A dedicated `classRoomLimiter` (`6,000 req / 15 min`) prevents 60 students on one school Wi-Fi IP from hitting the global `300 / 15 min` limit. Each guest token can vote at most **once every 2 seconds**, and `INSERT ... ON CONFLICT` guarantees one vote per guest.
- **Host moderation (`CR16`):** The host can lock the room (blocks new joins), remove any guest (revokes their token and deletes their vote immediately), pause blending, freeze the mix, or end the room.
- **Anonymous search hardening (`N01`, `N02`):** Unauthenticated search is strictly local-only (zero external Audius/YouTube/AI calls); non-admin auto-imports are held inactive for admin review and capped daily per user and IP.

### 5. What does the database itself enforce (not just the frontend)?
- **`30_face_source.sql`:** `CHECK (source IN ('manual', 'voice', 'camera'))` on `mood_checkins`, plus `camera_mood_notice_accepted BOOLEAN NOT NULL DEFAULT false` on `user_profile`. Zero image/video columns exist anywhere.
- **`31_class_rooms.sql`:** `PRIMARY KEY`s, `UNIQUE` room code, `FOREIGN KEY ... ON DELETE CASCADE` (so deleting a room deletes all votes and removed-guest records), `CHECK` constraints on `status`, `mood_label`, `energy (0..100)`, `emoji`, and `max_guests`.
- **Upsert & cleanup:** `ON CONFLICT (room_id, guest_id) DO UPDATE` prevents duplicate votes under concurrency; a scheduled cleanup job closes expired rooms (90 min), deletes their votes, and purges rooms older than 24 hours.
- **Under-18 protection (`FM03`):** Enforced in both `GET /api/profile` (`face_mood_eligible`) and `POST /api/checkins` (`403` if `under_18` or notice unaccepted).

### 6. What are the honest limits?
- **Expressions ≠ internal feelings:** A tired or serious resting face, dim lighting, backlighting, or cultural differences can misread a mood. That is why we calibrate and let the user override in one tap.
- **Not a medical tool (`FM14`):** Face Mood DJ is explicitly labelled *"Fun mode, expressions only — not a diagnosis."* It never claims someone is depressed or anxious; repeated low readings only offer the existing optional *"Talk it through"* support path.
- **Hardware & HTTPS:** Camera access requires HTTPS (or `localhost`) and WebGL/WASM; unsupported devices fall back to Mood Quiz, Voice Check-in, or clearly labelled Demo mode.
- **3-vote privacy threshold (`CR02`):** With fewer than 3 votes, the projector shows *"Waiting for more votes"* so no single student is exposed.
- **Simulated vs. live classroom data:** Automated tests verify 5/5 saved blendshape reference samples (`src/lib/faceMood.test.ts`), 20 concurrent guest windows (`e2e/class-room.spec.ts`), and 60-guest load (`scripts/load-test-class-room.mjs`). Live multi-person accuracy across lighting/glasses/beards/hijab is tracked in the manual trial table in `docs/face-mood-dj.md`.
