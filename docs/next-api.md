# Next picks API (A40) — for the frontend

`GET /api/suggestions/next?session=<id>&after=<songId>` — what to play next. Needs the login token.

| parameter | rule |
|---|---|
| `session` | required: the same `session_id` you send with events (at most 64 characters) |
| `after` | optional: the song that was just played or skipped. It is never returned |
| `limit` | optional: 1 to 10, default 5 |

**Send the events first.** The endpoint reads the session's events from the database. If your event queue
has not been sent yet, flush it with `POST /api/events` and then call this endpoint.

## Response `200`

```json
{
  "rule": { "name": "skip_streak", "text": "Two skips in a row: ...", "skipped_song_ids": ["a", "b"] },
  "batch": { "batch_id": "nxt_...", "variant": "B", "created_at": "...", "target_mood": "energetic" },
  "suggestions": [ { "suggestion_id": "sug_...", "rank_position": 1, "song_id": "...", "title": "...", "reasons": [] } ]
}
```

`rule` is `null` when no rule applies. Each suggestion has the same fields as in `GET /api/suggestions`;
send its `suggestion_id` with plays and events. `GET /api/suggestions` still returns the user's main list.

## The skip rule

- The session's `skip`, `play_end` and `replay` events are read as listens (several events in a row for
  one song are one listen). The last 5 listens are looked at.
- Two skips in a row switch the rule on. It stays on until 3 more songs have been listened to.
- While it is on, songs that share a genre with a skipped song, or whose energy is within 0.15 of one,
  score 40% lower, and exploration rises from 20% to 40% of the picks (1 of 5 becomes 2 of 5).
- Every pick then carries a reason of type `skip_rule`.
- While the rule is on, the reserved familiar and exploration places go to songs unlike the skipped ones;
  similar songs only fill places that nothing else scores higher for.
- Exploration means a genre outside the user's top 3. A user with no listening history has no top genres
  yet, so none of their picks is marked as exploration.
- If all of a user's top genres were just skipped, more than 40% of the picks can be exploration, because
  there is nothing familiar left that is unlike the skipped songs.
- Songs already played or skipped in the session are not offered again. The user's region still goes first.
