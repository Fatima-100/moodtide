# Audius Importer (Task A13)

Imports playable, public, un-gated tracks from the Audius v1 API (`https://api.audius.co/v1`) into PostgreSQL using the shared importer library (`scripts/lib/save.js`, `dedupe.js`, `cache.js`, `length.js`).

## Setup

1. Create a free developer app and API key at `https://api.audius.co/plans` (or `https://audius.co/settings`). Read-only calls also work without a key, but a key is recommended.
2. Add it to `moodtide-backend/server/.env` (never commit `.env`):
   ```env
   AUDIUS_API_KEY=your-audius-api-key
   ```
3. Run the tag-source migration once on local Docker Postgres and Neon:
   ```powershell
   docker cp db/init/18_audius_tags.sql moodtide-db:/tmp/18_audius_tags.sql
   docker exec moodtide-db psql -U moodtide -d moodtide -v ON_ERROR_STOP=1 -f /tmp/18_audius_tags.sql
   ```

## Usage (from `moodtide-backend/server`)

```powershell
# Dry run (fetches and prints plan, saves nothing)
node scripts/import-audius.mjs --dry-run

# Real import (~150 tracks across genres)
node scripts/import-audius.mjs --limit 150

# Single genre or search query
node scripts/import-audius.mjs --genre Electronic --limit 40
node scripts/import-audius.mjs --query "lofi chill" --limit 30

# Probe resolved stream URLs during dry run
node scripts/import-audius.mjs --dry-run --check-audio
```

## Rules & Behaviour

- **Playable tracks only:** keeps tracks where `is_streamable`, not `is_stream_gated`, not `is_unlisted`, `is_available`, and `duration > 30` seconds.
- **Credit & licence:** stores `source = 'audius'`, `license = 'audius-platform'`, `attribution_text = "<Artist> (@<handle>) on Audius"`, and `source_url = "https://audius.co<permalink>"`.
- **Stream URLs:** resolves `/tracks/{id}/stream?no_redirect=true` during import and refreshes live via `GET /api/songs/:id/stream` on playback (falling back to stored `audio_url`), so expiring CDN links never break playback.
- **Rate limit & caching:** enforces at least `160 ms` delay between real API calls (~6 req/s, under Audius's 10 req/s limit) and caches responses in `scripts/.audius-cache.json` for 7 days (git-ignored, API key never cached).
- **Features:** estimated from Audius `mood`, `bpm`, `genre`, and `tags` (`feature_source = 'tags'`). **No audio is downloaded.**
- **Sync to Neon:** follow Section 3 of `docs/deploy.md` after running the import locally.
