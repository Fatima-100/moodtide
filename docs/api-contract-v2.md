# MoodTide Phase 2 API Contract (`v2`)

This document is the shared contract between Person A (Backend) and Person B (Frontend) for Phase 2 tasks (**A51–A100**).

## Enhancement A1 — Feedback ownership

`POST /api/plays` and `POST /api/ratings` accept an optional, nullable `suggestionId`. When supplied, it must identify a suggestion whose batch belongs to the authenticated user and whose song matches `songId`. Invalid, empty, missing or foreign references return HTTP 404 with `{ "error": "Suggestion not found for this song" }` before any feedback is written.

`POST /api/plays` also accepts an optional, nullable `decisionId`. When supplied, the decision must belong to the authenticated user and its chosen song must match `songId`. An invalid reference returns HTTP 404 with `{ "error": "Decision not found for this song" }` before any feedback is written. When both IDs are supplied, both must pass validation.

Requests that omit these IDs or set them to `null` retain their existing behavior. `POST /api/next/:decisionId/outcome` derives the song from the authenticated user's decision. A decision that is unavailable to that user returns HTTP 404.

Person B can verify these rules using two accounts and two songs. Rejected requests must leave history, ratings, implicit signals, taste, usage counters and recommendation outcomes untouched. The focused `test/feedback-ownership.test.js` checks the engine and HTTP routes using a transaction double. Verification against disposable PostgreSQL remains part of B2. A1 requires no database migration.

---

## Block 11: Rich Sign-Up, Profile, Password Reset & Fast Home (A51–A55)

### `GET /api/profile` (Auth required)
Returns the authenticated user's profile, personalisation settings, under-18 flag, and seed artists.

**Response `200`:**
```json
{
  "user_id": "usr_...",
  "username": "Fatima",
  "email": "fatima@example.com",
  "tz": "Asia/Karachi",
  "region_pref": "pakistani",
  "explore_rate": 0.25,
  "handle": "fatima_pk",
  "display_name": "Fatima",
  "age_band": "18_24",
  "profession": "student",
  "relationship_status": "prefer_not_to_say",
  "personalise_with_status": false,
  "city": "Lahore",
  "languages": ["urdu", "english"],
  "purposes": ["relax", "focus"],
  "listen_times": ["night"],
  "adventurousness": 0.75,
  "profile_visibility": "friends_only",
  "history_paused": false,
  "autoplay_enabled": true,
  "autoplay_library_only": false,
  "prayer_aware": false,
  "onboarding_step": 4,
  "is_under_18": false,
  "seed_artists": [{ "artist_id": "art_1", "name": "Atif Aslam", "country": "Pakistan" }]
}
```

### `PUT /api/profile` (Auth required)
Updates any subset of profile fields.
- `handle`: `^[a-zA-Z0-9_]{3,20}$` (case-insensitive unique; returns `409` if taken).
- **Under-18 gate:** when `age_band = "under_18"`, the server automatically enforces `relationship_status = "prefer_not_to_say"`, `personalise_with_status = false`, and `profile_visibility = "friends_only"`.

### `GET /api/profile/handle-available?handle=fatima_pk` (Auth required)
Returns `{ "handle": "fatima_pk", "available": true }`.

### `POST /api/onboarding/taste` (Auth required)
Phase 2 Sign-Up Step 3. Seeds genre affinities (`4.0` chosen, `4.5` seed-artist genres, `2.5` others), artist affinities (`4.5`), region preference, and starting `explore_rate` (`0.10 + 0.20 * adventurousness`).

**Body:**
```json
{
  "languages": ["urdu", "english"],
  "genres": ["gen_ghazal", "gen_pop"],
  "artist_ids": ["art_1"],
  "purposes": ["relax", "focus"],
  "listen_times": ["evening", "night"],
  "adventurousness": 0.5
}
```
**Response `201`:** `{ "onboarding_step": 3, "region": "all", "explore_rate": 0.2, "taste_rows_seeded": 12, "seed_artists_saved": 1 }`

### `GET /api/onboarding/mix` (Auth required)
Phase 2 Sign-Up Step 4. Returns `{ "count": 12, "songs": [...] }` matching the user's chosen genres and region so they can pick 3 loved songs.

### `POST /api/onboarding/complete` (Auth required)
Phase 2 Sign-Up Step 4 finish. Seeds 5-star ratings and artist affinity for up to 5 loved songs, sets `onboarding_step = 4`, and generates the first suggestion batch.

**Body:** `{ "loved_song_ids": ["song_1", "song_2", "song_3"] }`  
**Response `201`:** `{ "onboarding_step": 4, "batch_id": "bat_...", "loved_songs_seeded": 3, "explore_rate": 0.2, "region": "pakistani" }`

### `POST /api/auth/login` (Upgraded)
Accepts optional `stay_signed_in: boolean` (default `true` = 7-day session; `false` = 24-hour session).

### `POST /api/auth/forgot-password` (Public, rate-limited)
**Body:** `{ "email": "fatima@example.com" }`  
**Response `200`:** `{ "ok": true, "message": "If an account exists for that email, a password reset link has been sent." }`

### `POST /api/auth/reset-password` (Public, rate-limited)
**Body:** `{ "token": "<64-char hex>", "new_password": "..." }`  
**Response `200`:** Updates password, marks token used, and revokes all active sessions.

### `GET /api/home` (Auth required)
Single parallel call powering the "Calm Tide" Home screen.

**Response `200`:**
```json
{
  "greeting": { "title": "Good evening, Fatima", "subtitle": "Saturday evening · Pick a mood or talk it through", "time_of_day": "evening", "weekday": "Saturday" },
  "current_mood": { "mood": "calm", "confidence": 0.78, "should_talk_it_through": false, "accent": "calm", "calculated_at": "..." },
  "mood_weather": { "label": "Calm Evening", "icon": "wave", "mood": "calm" },
  "onboarding_step": 4,
  "shelves": [
    { "id": "for_your_mood", "title": "For your calm evening", "items": [] },
    { "id": "continue_listening", "title": "Continue listening", "items": [] },
    { "id": "trending_pakistan", "title": "Trending in Pakistan", "items": [] }
  ],
  "active_program": null
}
```


---

## Block 12: Smart Browsing, Listening History, Activity Detection & Prayer Card (A57–A61)

### `GET /api/browse/shelves` (Auth required)
Returns 7 personalized shelves (`for_your_mood`, `because_you_like`, `continue_listening`, `rediscover`, `try_something_new`, `trending_pakistan`, `new_arrivals`), each card carrying a `reason` string. Cached per user for 60s (`X-Shelf-Cache: HIT | MISS`).

### `POST /api/feedback/taste` (Auth required)
"More like this" / "Less like this" instant steering.
- **Body:** `{ "songId": "song_1", "direction": "more" | "less", "shelfId": "for_your_mood" }`
- **Response `200`:** `{ "ok": true, "song_id": "song_1", "direction": "less", "genre_affinity": 2.1, "artist_affinity": 2.5, "replacement_songs": [...] }`

### `GET /api/history` (Auth required)
- **Legacy mode (no query params):** returns plain array (Phase 1 compatibility).
- **Phase 2 mode (`paged=true` or any of `cursor`, `limit`, `mood`, `genre`, `source`, `from`, `to`, `q`):** returns `{ "items": [...], "next_cursor": "...", "has_more": true, "history_paused": false }`.

### `DELETE /api/history/:id` & `DELETE /api/history` (Auth required)
Deletes one listening history entry (`404` if not owned) or clears all entries for the user.

### `GET /api/context/current` (Auth required)
Returns `{ "context": "focus" | "workout" | "commute" | "wind_down" | "social" | null, "confidence": 0.72, "should_ask_confirm": true, "reason": "...", "prompt": "..." }`.

### `POST /api/context/feedback` (Auth required)
- **Body:** `{ "context": "focus", "confirmed": true | false }`
- Confirming boosts the rule weight; rejecting suppresses that context for 30 days.

### `GET /api/context/prayer-card` (Auth required)
Returns `{ "enabled": true, "city": "Lahore", "card": { "kind": "jummah" | "fajr" | "maghrib", "title": "...", "subtitle": "...", "recommended_content_type": "islamic", "recommended_mood": "calm" } | null }`.


---

## Block 13: The Next Song Brain, Adaptive 80/20 & Taste Profile (A63–A68)

### `POST /api/next` (Auth required)
4-stage Next Song Brain with devotional/music lock, artist variety, 15-play cooldown, adaptive 80/20 + bandit, and decision logging.
- **Body:** `{ "current_song_id": "song_1", "session_id": "sess_abc", "exclude_song_ids": [] }`
- **Response `200`:**
```json
{
  "decision_id": "dec_...",
  "next_song": { "song_id": "...", "title": "...", "artist_name": "...", "content_type": "music", "score": 0.74 },
  "alternates": [],
  "reason": "Usually flows well next at this hour",
  "confidence": 0.68,
  "is_exploration": false,
  "explore_rate": 0.20,
  "explore_mode": "adaptive",
  "intent": "wind_down",
  "content_type_locked": "music",
  "model_version": "brain_v1_weighted"
}
```

### `POST /api/next/:decisionId/outcome` (Auth required)
Records real autoplay outcome (`completed | quick_skip | skip | liked`) and updates bandit arms.
- **Body:** `{ "completed": false, "listened_sec": 6, "liked": false }`
- **Note:** `POST /api/plays` also accepts optional `decisionId` and resolves the outcome automatically.

### `GET /api/intent/current` (Auth required)
Returns `{ "intent": "focus" | "energise" | "wind_down" | "lift_mood" | "explore" | "comfort_replay", "confidence": 0.72, "label": "...", "reasons": [...] }`.

### `GET /api/explore/settings` & `PUT /api/explore/settings` (Auth required)
Reads or updates the user's "Surprise me" exploration slider (`{ "manual_override": 0.10..0.35 | null }`; `null` = adapt automatically).

### `GET /api/profile/stats` (Auth required)
Returns 30-day private music metrics (`summary`, `top_genres`, `top_artists`, `mood_map`, `time_of_day_curve`).

### `GET /api/profile/styles` & `PUT /api/profile/styles/:key/hide` (Auth required)
Returns evidence-based non-devotional listening style cards (`night_owl`, `explorer`, `comfort_replayer`, `energizer`, `mellow_soul`, `focus_builder`) and lets users hide any card ("This is not me").

### `GET /api/profile/weekly-insight` (Auth required)
Returns a warm 7-day listening headline + counts.

### `GET /api/journal`, `POST /api/journal`, `DELETE /api/journal/:id` (Auth required)
Private 1-line song journal notes (`note` 1–200 chars, optional `mood`).


---

## Block 14: AI Mood Conversation, Prompt-to-Playlist & Voice Check-In (A70–A75)

### `POST /api/mood/conversation/start` (Auth required)
Starts an adaptive 3–5 question mood conversation (Q1 always from `body`, time-window aware, respecting 14-day no-repeat and `world <= 2/week`).
- **Response `201`:** `{ "session_id": "mcs_...", "step": 1, "max_steps": 5, "time_window": "evening", "question": { "question_id": "q_body_1", "text_en": "...", "text_ur": "...", "answer_type": "cards", "options": [...] } }`

### `POST /api/mood/conversation/:id/answer` (Auth required)
- **Body:** `{ "question_id": "q_body_1", "answer_value": "tired", "skipped": false }`
- **Response `200`:** Either `{ "done": false, "step": 2, "confidence": 0.55, "question": {...} }`, `{ "done": true, "result": { "mood": "calm", "confidence": 0.78, "reasons": [...], "ai_assisted": false } }`, or `{ "safety_triggered": true, "done": true }` (never logged to analytics).

### `POST /api/mood/conversation/:id/confirm` (Auth required)
- **Body:** `{ "confirmed": true, "corrected_mood": "calm" }`
- Saves a `source = 'conversation'` check-in, nudges per-user 4D mood weights by `±0.1`, runs 3-hour mood fusion, and returns `{ "checkin_id", "mood", "batch_id", "detected", "weights" }`.

### `POST /api/playlists/from-prompt` (Auth required)
Natural-language playlist concierge (Free: 3/day -> `402 LIMIT_REACHED`, Premium: unlimited).
- **Body:** `{ "prompt": "rainy evening in Lahore with calm ghazals", "limit": 12, "save_as_playlist": false }`
- **Response `201`:** `{ "title": "...", "parsed_intent": {...}, "ai_assisted": false, "playlist_id": null, "songs": [...] }`

### `POST /api/mood/voice-checkin` (Auth required)
Accepts on-device transcribed text only (zero raw audio stored).
- **Body:** `{ "transcript": "Feeling peaceful after a quiet walk" }`
- **Response `200`:** `{ "safety_triggered": false, "proposed_mood": "calm", "confidence": 0.76, "ai_assisted": false, "reasons": [...] }`


---

## Block 15: Wellbeing Check, Safety Path, Goal Programs & Privacy Control Center (A76–A81)

### `GET /api/wellbeing/safety-resources?country=PK` (Auth required)
Returns verified local emergency number & crisis helplines. **Never writes to `events` or `audit_log`.**

### `GET /api/wellbeing/consent` & `POST /api/wellbeing/consent` (Auth required)
Reads or saves opt-in wellbeing consent (`age_18_confirmed`, `keep_raw_answers`, `use_for_calmer_music`). Under-18 profiles are locked to `age_18_confirmed = false`.

### `POST /api/wellbeing/gentle` (Auth required)
Level 1 weekly check (`{ sleep, energy, connection, overwhelmed }` each `1..5`). Returns non-diagnostic band (`doing_okay | bit_stretched | carrying_a_lot`), `offer_level_2`, and mandatory non-diagnosis disclaimer.

### `POST /api/wellbeing/questionnaire` (Auth required, 18+ opt-in only)
Level 2 standard questionnaires (`phq2 | phq9 | gad2 | gad7`). PHQ-9 Q9 `> 0` immediately returns the Safety Path response with zero analytics logging. Raw answers are stored only if `keep_raw_answers = true`.

### `GET /api/wellbeing/suggestions` & `POST /api/wellbeing/suggestions/:key/dismiss` (Auth required)
Returns at most 2 kindness suggestion cards (`call_friend`, `breathing_break`, `walk_or_trip`, `sleep_mode`, `professional_directory`, `share_mood`). Dismiss accepts `{ "mode": "snooze" | "never" }`.

### `GET /api/wellbeing/directory?city=&language=`, `GET /api/wellbeing/history`, `GET /api/wellbeing/export`, `DELETE /api/wellbeing/data` (Auth required)
Curated local directory (with sample demo flags), user's own summaries, JSON export, and one-tap deletion.

### `GET /api/programs`, `POST /api/programs/:id/enroll`, `POST /api/programs/:id/complete-day` (Auth required)
7-Day Goal Programs (`prog_calm_7` with Day 1 free preview, `prog_focus_7`, `prog_sleep_7`). Enforces Premium via `402 LIMIT_REACHED`.

### `GET /api/privacy/overview`, `PUT /api/privacy/settings`, `GET /api/privacy/export`, `DELETE /api/privacy/account` (Auth required)
Full transparency & data control dashboard, JSON archive export, and password-confirmed full cascade account deletion.

---

## Block 16: Social Layer, Public Playlists, Collaborative Playlists & Listening Rooms (A82–A88)

- **Friends & Blocks:** `GET /api/users/by-handle/:handle`, `POST/PUT /api/friends/requests`, `GET/DELETE /api/friends`, `POST /api/friends/invite-link`, `POST /api/friends/invite/:token/accept`, `GET/POST/DELETE /api/blocks`.
- **Sharing Inbox & Requests:** `GET/PUT /api/inbox`, `POST /api/shares` (30/day, 140-char word-filtered note), `POST /api/requests`, `POST /api/requests/:id/reply`, `POST /api/social/reports` (3 reports auto-hide playlist), `GET/POST/DELETE /api/admin/word-filter`.
- **Public Playlists & Discover:** `PUT /api/playlists/:id/visibility` (Free max 3 public, under-18 blocked from public), `POST /api/playlists/:id/like`, `POST /api/playlists/:id/copy`, `GET /api/public/playlists` (14-day decay), `GET /api/public/playlists/:slug`.
- **Collaborators, Mood Buddies & Rooms:** `POST/DELETE /api/playlists/:id/collaborators`, `POST /api/playlists/:id/collab-songs`, `GET/POST /api/buddies`, `POST /api/buddies/nudge`, `POST/GET/DELETE /api/rooms`, `POST /api/rooms/:id/join`, `POST /api/rooms/:id/sync`.

---

## Block 17 & 18: Learned ML Ranker, Item2Vec & Online A/B Analytics (A89–A100)

- **A89 Pure-JS ML Ranker:** `POST /api/next` automatically A/B splits users between `brain_v1_weighted` and `ranker_v1` (loaded from `models/ranker_v1.json`, trained via `eval/train_ranker.py`).
- **A90–A91 Offline Scripts:** `eval/train_item2vec.py` (16-dim session embeddings -> `song_embeddings_seq`) and `eval/run_phase2.py` (Next-State Hit@1/3/5, NDCG@10, Quick-Skip Rate & Sign-Up Ablation Study).
- **A92 Online A/B Endpoint:** `GET /api/admin/experiments/phase2` (Admin only) returning 95% confidence intervals for Ranker A/B, Exploration A/B (`fixed | adaptive | bandit`), and Mood Conversation confirm rate.

## Music goals and attribution

Member B can use the following request sequence. Keep the current track playing, discard queued tracks and old cursors when the goal changes, then request a fresh queue. The client owns the goal until the user clears it or the session ends. It never changes the reported mood. Each response echoes the applied goal or null. Invalid values return 400 even if the rollout switch is off.

* POST /api/checkins with `{"mood":"calm","energy":3,"goal":"lift"}` builds one batch with a gentle energy increase from the reported energy. Null or omission uses legacy scoring.
* GET /api/feed?goal=focus&limit=20 starts a queue. Send the same goal on every page. A changed or omitted goal starts a fresh queue even with the old cursor. Goal queues use ten-minute in-memory sessions and restart on cache loss. The feed uses the mood energy as its starting point. Omit the query parameter to clear it.
* POST /api/next accepts optional goal (match, settle, lift, focus). Send it on each request until playback ends or the listener changes it. Omission or null clears it. Replace upcoming tracks on change and finish the current track. Example body `{"current_song_id":"dev_s_01","goal":"lift","exclude_song_ids":["dev_s_02"]}`. A goal blends 42% goal fit with 58% existing weights. Missing energy gives 0.5. The result includes goal, reason_code and model_version. A small pool relaxes cooldown and artist variety only. No eligible track returns 404.

Learning requires enabled habits and unpaused history. Otherwise decision_id is null and event acceptance is zero. Explicit ratings and playlists remain available. A decision receives one reward. A later like upgrades a skip or completion, and an earlier success cannot regress. Use a unique client_event_id per event and reuse it on retry. Send decision_id, song_id, position (zero-based) and event_type impression when actually displayed. Send playback_error for failed playback instead of a skip or play. The server checks ownership and supplies model_version. A failure excludes the decision from evaluation.

## Support pilot

POST /api/wellbeing/consent accepts age_18_confirmed, keep_raw_answers, use_for_calmer_music and external_processing (optional booleans default false except required age confirmation). DELETE /api/wellbeing/data revokes and removes summaries, preferences and usage. The gentle check remains the first structured check. PHQ-2, PHQ-9, GAD-2 and GAD-7 require exactly 2, 9, 2 and 7 integer answers respectively, each 0 through 3. Invalid forms return 400. Positive PHQ-9 item 9 takes priority over scoring and storage.

POST /api/wellbeing/assess takes safety (safe, unsure, unsafe), optional country, text, preference (self, friend, professional), daily_life_affected and isolated. Unclear safety prompts clarification. Explicit immediate concern returns URGENT_SUPPORT. Other routes are SELF_CARE, TALK_TO_FRIEND and PROFESSIONAL_SUPPORT. This routes user requests without diagnosing. Responses include actions and reason_code. No assessment is stored.

POST /api/support/chat accepts message (1?500 characters), previous (up to three strings from this session only), optional country, safety and preference. Clear previous on exit. Ordinary chat requires adult consent. Missing consent returns 403, invalid input 400, disabled chat 503 and exhausted budgets 429. Safety responses precede these ordinary processing gates for valid authenticated inputs. Only fixed activity IDs select text. No generated links. Decline a music offer by doing nothing. After explicit acceptance POST /api/next with `{"goal":"settle","support_handoff":true}`. Never send history, scores or chat text to ranking.
