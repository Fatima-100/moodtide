# Face Mood DJ — Technical Spec, Privacy Rules & Viva Summary (FM01, FM02, FM03, FM22)

- **Owner (Spec, Privacy, Headers, Server & Security):** Member A
- **Owner (On-Device MediaPipe Model, Camera Hook & UI):** Member B
- **Feature Flag (`BF01`):** `FEATURE_FACE_MOOD_DJ=false` by default until all tests pass.

---

## 1. User Flow & State Machine (FM01)

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> asking_permission : Tap "Read my mood" (18+ & notice accepted)
    asking_permission --> reading : Camera granted
    asking_permission --> error : Denied / missing / busy / non-HTTPS
    reading --> result : 2s neutral calibration + 3s blendshape average
    reading --> error : WebGL / model load failure
    reading --> idle : User taps Stop or hides tab (< 1s camera off)
    result --> idle : User confirms or overrides mood -> POST /api/checkins
    error --> idle : Fallback to Mood Quiz or Voice Check-in
```

### States
1. **`idle`**: Camera is completely off. No media tracks allocated.
2. **`asking_permission`**: Plain-language camera notice is shown before every session; user must explicitly grant browser camera permission (`navigator.mediaDevices.getUserMedia`).
3. **`reading`**: Front camera runs locally at low resolution with a visible **"Camera on"** badge. First 2 seconds capture a neutral baseline (calibration for glasses/resting face), followed by ~3 seconds of on-device MediaPipe Face Landmarker blendshape averaging. Frames without a face are ignored.
4. **`result`**: Camera turns off immediately (unless user opts into Live DJ mode). Displays *"You look: Happy (78%)"* (clearly labeled **"fun mode, expressions only — not a diagnosis"**) plus buttons to override with any of the 5 moods. **The user's choice always wins.**
5. **`error`**: Clear plain-language message for denied, missing, busy, or non-HTTPS camera, offering one-tap fallback to Mood Quiz or Voice Check-in.

---

## 2. Exact Network Contract — What Leaves the Phone (FM01 / FM15 / FM18)

**ONLY a tiny JSON object leaves the device** when the user confirms their mood:

```json
POST /api/checkins
{
  "mood": "calm",
  "energy": 64,
  "source": "camera",
  "goal": "match"
}
```

### Hard Schema Guarantees
- `mood`: strictly one of `happy`, `calm`, `sad`, `energetic`, `stressed`.
- `energy`: number `0–100` (or legacy `1–5`), mapped to `energy_level (1..5)` in PostgreSQL.
- `source`: strictly one of `manual`, `voice`, `camera`.
- **`.strict()` validation:** Any unknown field (e.g., `image`, `photo`, `frame`, `video`, `base64`, `landmarks`, `blendshapes`) is **rejected with HTTP `400`**.
- **Zero image/video columns** exist anywhere in the MoodTide database.

---

## 3. Privacy Rules & Eligibility (FM02, FM03, FM04)

| Rule | Enforcement |
| :--- | :--- |
| **Asks every time** | Camera permission and on-screen consent notice are required before starting. |
| **No pictures saved or sent** | All MediaPipe inference runs locally in WebAssembly/WebGL. Zero frames leave the browser; enforced by `e2e/face-mood.spec.ts` (`FM18`). |
| **No identifying people** | Only anonymous facial expression blendshape scores are read; no face recognition or identity embeddings exist. |
| **No recording** | Stream tracks are stopped within 1 second of leaving the view, hiding the tab, or pressing Stop. |
| **Under-18 & Notice Gate (`FM03`)** | Off by default for `under_18` accounts and anyone who has not accepted the camera notice (`camera_mood_notice_accepted = false`). Enforced on both `GET /api/profile` (`face_mood_eligible`) and `POST /api/checkins` (`403` when `source = 'camera'`). |
| **Camera Header Policy (`FM04`)** | `Permissions-Policy: camera=(self)` set on both Nginx (`docker/nginx.conf`) and Express (`app.js`) so third-party iframes can never access the camera. |
| **Rate Limit (`FM15`)** | `POST /api/checkins` is capped at **12 check-ins / minute per account** (`checkinLimiter`). |
| **Export & Delete (`FM16`)** | `GET /api/me/data-export` includes `mood_checkins.source`; `DELETE /api/me/personal-data` deletes all check-ins and profile camera preferences via `ON DELETE CASCADE`. |

---

## 4. Viva / Report Summary (FM22)

### How It Works
1. The browser loads the self-hosted MediaPipe Face Landmarker model + WASM runtime from `/models/` (zero third-party CDN calls after first load).
2. On-device blendshapes (smile, brow furrow, eye widen, jaw drop) are calibrated against a 2-second neutral baseline and mapped to MoodTide's 4D mood coordinates (`pleasantness, arousal, stress, social`), then snapped to the nearest of the 5 mood labels + energy (`0–100`).
3. Only after the user reviews and confirms (or overrides) the label does the client send `{ mood, energy, source: "camera" }` to `POST /api/checkins`.

### Check-In SQL (`db/init/30_face_source.sql`)
```sql
ALTER TABLE mood_checkins
  ADD COLUMN IF NOT EXISTS source VARCHAR(16) NOT NULL DEFAULT 'manual';

ALTER TABLE mood_checkins
  ADD CONSTRAINT chk_mood_checkins_source
  CHECK (source IN ('manual', 'voice', 'camera'));

ALTER TABLE user_profile
  ADD COLUMN IF NOT EXISTS camera_mood_notice_accepted BOOLEAN NOT NULL DEFAULT false;
```

### Honest Limitations
- **Expressions ≠ internal feelings:** A serious resting face, dim lighting, glasses, or cultural expression norms can misread a mood; that is why MoodTide runs a 2-second neutral calibration and always lets the user override the label.
- **Not a medical or clinical tool:** Face Mood DJ is labeled *"fun mode, expressions only"*. It never diagnoses depression, anxiety, or any mental health condition; sustained low moods only offer the existing optional non-diagnostic Support Companion pathway.
- **Hardware & HTTPS requirement:** Requires a camera-enabled device over HTTPS (or `localhost`) with WebGL/WASM; browsers without camera access fall back cleanly to Mood Quiz or Voice Check-in.

---

## 5. Accuracy Check & Performance Notes (FM19, FM20)

> **Status (automated vs. manual):** Automated unit tests (`src/lib/faceMood.test.ts`) verify 5/5 saved blendshape reference profiles (`happy`, `calm`, `sad`, `energetic`, `stressed`), null-frame filtering, and 2-second baseline calibration for a serious resting face. Live multi-person classroom accuracy trials (`~10` volunteers across lighting, glasses, beards, and hijab) should be recorded in the table below before flipping `FEATURE_FACE_MOOD_DJ=true` permanently.

| Tester # | Lighting | Glasses / Beard / Hijab | Happy | Calm | Sad | Energetic | Stressed | Notes / Override Used? |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| 1 | Bright / window | None | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | |
| 2 | Bright / window | Glasses | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Check eye-squint vs. baseline |
| 3 | Indoor warm | Beard | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Check jaw/mouth landmark stability |
| 4 | Indoor warm | Hijab | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Check oval alignment |
| 5 | Dim / backlit | Glasses | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Expect lower confidence / fallback |
| 6–10 | Mixed | Mixed | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | Aggregate accuracy % |

### Performance & Offline Caching (`FM20`)
- **Self-hosted assets (`public/models/`):** `face_landmarker.task` (~3.76 MB float16) and MediaPipe WASM files (`public/models/wasm/*`). Zero requests to third-party CDNs.
- **Service Worker caching:** `vite.config.ts` (`Workbox`) caches `/models/*.{task,wasm,js}` with a **`CacheFirst`** strategy (`moodtide-face-models-v1`, 30-day TTL) so subsequent visits load offline without re-downloading.
- **Low-power adaptation (`FM13`):** On devices with `<= 4` CPU cores or `<= 2 GB` RAM, `useCamera` drops capture resolution from `320×240` to `240×180` and throttles frame processing to `10 FPS` (default `15 FPS`).
- **Memory safety:** `FaceLandmarker` is lazily loaded once and reused across sessions; video tracks are explicitly stopped on stop, tab hide, `pagehide`, and component unmount.
