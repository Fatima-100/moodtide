# Track embeddings (task A37)

`GET /api/songs/:id/similar` finds the nearest neighbours of a song with pgvector:
`ORDER BY embedding <=> (the song's embedding)` (cosine distance), within the same section.

## The 12 numbers

| # | Value |
|---|---|
| 1 to 5 | energy, happiness, tempo ((BPM - 40) / 180), danceability, acousticness, each moved from 0..1 to -1..1 |
| 6 to 10 | one-hot mood (happy, calm, sad, energetic, stressed): 0.5 for the mood the song's tags point to most, all 0 without such tags |
| 11 | section: 0.25 Islamic, -0.25 music |
| 12 | region: 0.25 South Asian (Pakistani, Punjabi, Indian), -0.25 otherwise |

The task asks for `vector(12)` but the features and moods it lists make 10 numbers. Numbers 11 and 12 are this
project's addition. Features are centred on 0 because cosine distance compares direction: with all-positive values,
a quiet and a loud song in the same proportions would look identical.

## Keeping them current

Triggers on `song_features`, `song_tags` and `songs` (region, section) refresh a song's vector.
After changing `tag_mood_map`, run `SELECT refresh_all_song_embeddings();`.

## Index

Two HNSW cosine indexes, one per section. On a catalog this small PostgreSQL may choose a plain scan instead.
The search takes 40 candidates, drops hidden songs and returns up to 20.

## Without pgvector

`15_embeddings.sql` does nothing and the API uses the SQL ranking from task A23.

## Limits

- Islamic and YouTube features are estimates, so "calm" is not measured for them.
- Genre only breaks exact ties.
- Cosine distance ignores how far from the centre a song is.
