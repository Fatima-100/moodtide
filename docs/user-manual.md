# MoodTide User Manual

Welcome to **MoodTide**, a mood-aware music player and adaptive recommendation engine built for desktop and mobile browsers (with installable PWA support).

---

## 1. Getting Started: Sign Up, Sign In & Taste Quiz

1. Click **Sign in** in the header bar (`☰` menu on narrow mobile screens).
2. Choose **New here? Create an account** to register with a username, email, and password, or log in with an existing account.
3. New listeners can open the **Taste Quiz** (Onboarding) from the user dropdown menu:
   - **Step 1 — Languages:** Pick one or more languages (`Urdu`, `Punjabi`, `English`, `Hindi`, `Korean`, `Japanese`). Your music region preference is tuned automatically.
   - **Step 2 — Genres:** Choose your favourite genres to seed your initial taste profile.
   - **Step 3 — Listening Times:** Pick when you listen most (`Morning`, `Afternoon`, `Evening`, `Night`).
   - Tap **Finish & Start Listening** (or **Skip for now** at any time) to load your first batch of suggestions.

---

## 2. Mood-First Home

- **Check in with your mood:** Tap one of the five mood cards (**Happy**, **Calm**, **Sad**, **Energetic**, **Stressed**) and adjust the **Energy level** slider (`Very low` to `Very high`). Tapping a mood checks in and immediately starts playing the top matching track.
- **Not my mood?:** If the mix feels off, click **Not my mood?** and choose how you actually feel. Your queue regenerates immediately.
- **Today for you:** View up to 20 ranked suggestions, filter by genre chip, rate tracks (1–5 stars), and tap **Why this song?** to see the transparent reasons behind each pick (and component bars in **Technical** mode).
- **Similar tracks, Continue listening & Trending in Pakistan:** Jump into tracks similar to what is playing, resume your recent listening history, or explore public **Trending in Pakistan** tracks powered by Last.fm.

---

## 3. Playing Music & Now Playing Sheet

- **Multi-source playback:** MoodTide plays full legal audio from **Jamendo** (`CC` licences), uploaded **Creator** tracks, and embedded **YouTube** tracks through a single unified player bar. Licence attribution is shown right under the track title.
- **Now Playing screen:** Tap the track artwork, title, or expand (`⤢`) icon on the sticky bottom player bar to open the full-screen **Now Playing** sheet:
  - Live 32-bar frequency waveform (Web Audio `AnalyserNode`, with smooth energy-driven CSS fallback for streams without CORS or YouTube).
  - Swipe down to close; swipe left or right to skip or go back.
  - **Show lyrics:** Fetches synced `[mm:ss.xx]` karaoke-style lyrics or plain text from **LRCLIB** (clickable lines seek directly to that timestamp; nothing is stored permanently).
  - **Report track:** Tap the flag icon if a link is broken, mislabelled, or problematic.
- **Keyboard shortcuts:** When focus is not inside a text input:
  - `Space` — Play / Pause
  - `Shift + ArrowRight` — Skip to next song
  - `Shift + ArrowLeft` — Previous song / restart track
  - `M` — Mute / Unmute volume

---

## 4. Discovering, Saving & Sharing Music

- **Browse:** Search by keyword or filter by category (`Music` / `Islamic`), region (`Pakistani`, `Punjabi`, `Asian`, `Universal`), source (`Jamendo`, `YouTube`, `Creator`), genre, track length, and sort order.
- **Playlists:** Create custom playlists, add tracks from any recommendation card or the player bar, and remove songs whenever you like.
- **Mood Journey:** Pick a starting mood and target mood (for example *Stressed → Calm*) to generate an 8-track emotional bridge visualised on an 8-dot gradient path. Click **Share** to export or share a `1080 × 1920` summary card image.
- **Artist & Creator Pages:** Tap any artist name on the player bar, Home cards, or Browse cards to open their profile page and copy a shareable direct link.
- **Mood Diary & Islamic Library:** Review past mood check-ins over time or explore curated Nasheed / Naat / Qawwali / Recitation tracks.

---

## 5. Short-Clip Feed

Open **Clips** for a vertical, swipe-friendly preview feed using snap scrolling. Only the clip currently in view plays automatically; tap to mute/unmute, like, or open **Play full track** in the main player.

---

## 6. Free & Premium Plans (Mock Checkout)

MoodTide offers **Free** (daily limits on skips, suggestion refreshes, mood journeys, and playlists) and **Premium** (unlimited across all four metrics):

1. Open **Pricing** from the navigation bar (or click **See Premium** when a daily limit dialog appears).
2. Click **Upgrade to Premium** to open the **Test Checkout** form (academic prototype — no real money is charged, and card data is validated in-browser only and never stored or logged):
   - Test card (succeeds): `4242 4242 4242 4242`
   - Test card (declined): `4000 0000 0000 0002`
   - Any future `MM/YY` expiry and 3-digit CVC.
3. Visit **Account & Invoices** to view today's limit meters, inspect mock billing invoices, change region/language preferences, or cancel Premium at period end.

---

## 7. Creator Studio (Uploading Tracks)

1. Open **Creator Studio** and sign in.
2. Complete the **Become a creator** form with your artist display name, optional bio, and rights policy confirmation.
3. Select an **MP3** (`audio/mpeg`) or **AAC** (`audio/aac`) file up to **15 MB**, enter a title, choose a genre and Creative Commons licence (`CC0`, `CC BY`, `CC BY-SA`, `CC BY-NC`, `CC BY-NC-SA`), check the rights consent box, and submit.
4. Track your submission under **My uploads** (`Pending review`, `Approved`, or `Rejected` with moderator feedback).

---

## 8. Urdu & English (RTL) Layout

- Click **اردو** / **EN** in the header bar (or switch under **Account & Settings → Interface language**) at any time, both before and after sign-in.
- Switching to Urdu sets `dir="rtl"`, mirrors layout alignment and directional icons, and applies **Noto Nastaliq Urdu** with comfortable line height while preserving mixed-language song and artist titles via `dir="auto"`.

---

## 9. Installing as an App (PWA) & Lock-Screen Controls

- On your second visit in Chrome, Edge, or Android, MoodTide offers an **Install MoodTide app** prompt (you can also install from the browser address bar or **Add to Home screen**).
- While playing legal audio (**Jamendo** or approved **Creator** tracks), your device lock screen and media shade display track metadata, artwork, play/pause, next/previous, and seek controls via the Media Session API.
- **Important limitation:** Background playback of embedded **YouTube** videos is not reliable when your phone screen locks or when the browser tab is backgrounded. For uninterrupted lock-screen listening, choose **Jamendo** or **Creator** tracks.


---

## 10. Phase 2 Calm Tide Features (v2.0.0)

- **5-Step Sign-Up & Under-18 Protections:** Choose your display name, `@handle`, languages, favourite genres, listening windows, and an adventurousness slider. Accounts in the `under_18` age band are automatically kept private (public playlists, stranger lookup, and Level 2 wellbeing questionnaires are disabled).
- **Smart Browse & Pausable Listening History:** Explore 7 curated shelves, steer suggestions immediately with **More / Less like this**, search or pause history recording from **Listening History**, and see optional **Prayer-aware** calm cards for Pakistani cities.
- **Next Song Brain & Surprise Me Slider:** At 70% playback progress, **Up Next** preloads the next track with a plain-language reason chip, two alternate picks, and **"Not for me"** instant replacement. Adjust your exploration balance (`Surprise me`) in Account Settings.
- **Private Music Profile & Song Journal:** Inspect your listening mood map, 24-hour energy curve, top style cards (with **This is not me** undo hide), Song Journal diary notes, Weekly Insight, and downloadable **1080x1920 Monthly Recap** card.
- **Mood Conversation, Prompt Playlists & Voice Check-in:** Answer up to 5 conversational mood questions in English or Urdu (`اردو`), type prompts like *"Rainy evening in Lahore"*, or use on-device Web Speech voice transcription.
- **Offline Crisis Safety Screen & Ethical Wellbeing:** Tap **I need help now** anytime (even offline) for Pakistani emergency numbers (`1122`, Umang, Rozan, Taskeen) and on-device **My People** contacts with zero analytics logging. Adults 18+ can opt in to gentle checks, 7-day programs, and verified provider directories.
- **Privacy & Data Control Dashboard + Ethics Page:** Pause tracking, edit inferred styles, download your entire JSON export, delete wellbeing records, or delete your account cleanly. Read full plain-language commitments on **Privacy & Ethics** in the footer.
- **Safe Social Layer:** Connect only with known friends via exact `@handle` lookup or 7-day QR invite links, exchange song requests and playlist shares in the **Sharing Inbox**, collaborate on playlists, send quiet **Mood Buddy** waves, share `/p/:slug` public playlists, and listen together in synced **Listening Rooms** (emoji reactions only).
- **Admin Intelligence v2:** Authorized admins can inspect live 95% CI A/B comparison charts (`Weighted` vs `Learned`, `Fixed` vs `Adaptive` vs `Bandit`), Mood Conversation confirm rates, Sign-Up Ablation tables, Moderation Reports, and live English/Urdu Word Filters.

---

## 11. Listening Goals, Support Companion & Failure Recovery (v2.1 Updates)

### Choosing or Switching a Listening Goal
- On **Home**, **Browse**, and inside the **Now Playing** sheet, you can optionally choose a **Listening goal**:
  - **Match my mood** — stay close to how you feel right now.
  - **Help me settle** — gradually soften energy into calmer tracks.
  - **Lift my energy** — gradually build momentum and brightness.
  - **Help me focus** — steady, low-distraction tracks for concentration.
- **Switching mid-play:** Changing or clearing a goal while a song is already playing **keeps your current song uninterrupted**, discards stale upcoming picks, and refreshes **Up Next** / **For You** around your new goal.
- **Why a track appears:** Tap **Why?** on the **Up Next** bar or view reason badges on track cards to see why a song was picked (for example *Selected for closeness to your mood*, *Selected for a steady focus session*, or *Aiming for a gradual drop in energy*). If a stream fails to load, MoodTide skips safely and logs a playback error separately so broken links do not count as dislikes.

### Support Companion, Consented Music Handoff & Privacy Controls
- Open **Wellbeing Check** or **Support Companion** from the Account menu (adult **18+** confirmation required for Level 2 check-ins and Support Companion):
  - **Third-party AI opt-out:** Choose **Continue with fixed templates only (No external AI)** to keep every reply local and template-based, or toggle external AI off anytime.
  - **Session-only chat:** Support Companion keeps at most your last 3 turns in memory only. Tap **End chat & clear session** anytime to wipe the screen immediately with zero history stored.
  - **Consented settling mix:** When Support Companion offers **Play a settling mix**, you must explicitly confirm **Help me settle** before your player queue updates; clicking **No thanks, keep current queue** leaves your music untouched. No chat text, scores, or wellbeing history ever goes to music ranking.
  - **Export & revocation:** Inside **Wellbeing Check**, use **Export my wellbeing data (JSON)** or **Revoke consent & delete data** (or visit **Privacy & Data** to pause history/learning and export or delete your account).

### Accessing Help Offline & Recovering from Errors
- Tap **I need help now** from the top menu, Wellbeing screens, Breathing Break, Directory, or the page Footer at any time (signed in or signed out, online or offline):
  - Shows verified Pakistan helplines (`Rescue 1122`, `Umang 0311-7786264`, `Rozan 0800-22444`, `Taskeen 0316-8275336`, Registry `v2026-12-12.2`) completely offline with zero activity tracking.
  - Switch inline between **English** and **اردو** (RTL layout), view the Roman Urdu helper line, or choose **Location unknown** to show the global **Find A Helpline** fallback.
- If Support Companion times out or returns a paused (`503`) / rate-limit (`429`) notice, tap **Retry last message** or switch directly to **2-Min Breathing** or **Open Safety Help**.
- **QA & Ops References:** See [`docs/release-test-report-signoff.md`](release-test-report-signoff.md), [`docs/integrated-verification-report.md`](integrated-verification-report.md), and [`docs/staged-deployment-rollback-checklist.md`](staged-deployment-rollback-checklist.md).

