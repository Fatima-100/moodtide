# MoodTide v2.0.0 — 12-Minute Flagship Demo Script (B103)

Use the 4 Phase 2 demo accounts seeded via `node scripts/seed-phase2-demo.mjs` (`amna_demo`, `fatima_demo`, `zain_demo`, `admin`).

## Timeline

- **0:00–2:00 — Fresh Sign-Up & Calm Tide Home (`amna_demo`)**
  - Show Landing/Auth modal -> Register/Sign in -> walk through the 5-step Taste Quiz + Under-18 protection explanation -> play First Mix on Calm Tide Home.
- **2:00–4:00 — Smart Browse & Next Song Brain Autoplay**
  - Open **Browse** shelves -> click **More / Less like this** -> open bottom player bar -> scrub past 70% so **Up Next** appears with reason chip & alternates -> tap **Not for me** to trigger instant rerank.
- **4:00–6:00 — Mood Conversation, Prompt Playlists & Music Profile**
  - Open **Mood Conversation** -> toggle `اردو` RTL mid-flow -> confirm mood.
  - Type `"Rainy evening tea in Lahore"` into **Prompt-to-Playlist**.
  - Open **Your Music Profile** -> inspect Mood Map + hide one Listening Style (`Undo`) + open **Song Journal**.
- **6:00–8:00 — Wellbeing Gentle Check, Offline Crisis Safety & Privacy**
  - Open **Wellbeing Check** -> demonstrate consent toggle & Level 1 Gentle Check -> show **Q9 Safety Intercept** launching `/safety` (**I need help now**), automatically pausing audio with `1122` / Umang links offline.
  - Open **Privacy & Data** -> pause history and trigger **Download all my data (JSON)**.
- **8:00–10:00 — Safe Social Layer & Listening Rooms (`fatima_demo` + `zain_demo`)**
  - Sign in as `fatima_demo` in Window A and `zain_demo` in Window B.
  - Connect via exact `@handle`, send a Song Request from Sharing Inbox, reply with a playlist, copy a `/p/:slug` link in incognito, and start/join a **Listening Room** to show synced seek + floating emoji reactions.
- **10:00–12:00 — Admin Intelligence v2 (`admin`) & Q&A**
  - Open **Admin Dashboard** -> **Phase 2 A/B** tab (95% CI ErrorBar charts & Ablation table) -> **Word Filter** tab (add/remove EN/UR blocked term) -> **Review** queue.

## Backup #3 Checklist
- Record one clean 1080p OBS capture (`MP4`) walking through all 6 segments above before final presentation.
