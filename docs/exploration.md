# Exploration tuning (A41)

"Exploration" means songs outside the user's top genres (`suggestions.is_exploration`). How much of a batch is
exploration is now a number per user, and it is measured.

## explore_rate (per user, `users.explore_rate`)
| Rule | Value |
|---|---|
| Start | 0.20 (4 songs of a 20-song batch) |
| Every 20 real plays | minus 0.02, never below 0.10 |
| After a week of low variety | plus 0.05, never above 0.30, at most once every 7 days |

- A **real play** is listening for 30 seconds or to the end. A skip is not a play and never moves the rate.
- **Low variety** means: the account is at least 7 days old, there are at least 10 real plays in the last 7 days,
  and those plays cover 2 genres or fewer.
- The number of exploration songs is `round(rate x 20)`: 0.10 gives 2, 0.20 gives 4, 0.30 gives 6.
  If the catalog has too few candidates the batch is still filled with the next best songs (as before).
- The A40 "next picks" batches (`/api/suggestions/next`) do not use the rate yet.
- Code: `src/explore.js`. The low-variety check runs before every `generateSuggestions`; A42's nightly job can call
  `maybeRaiseExploreRate(tx, userId)` for every user.

## The log: view `exploration_log`
One row per exploration item ever suggested: `suggestion_id, user_id, batch_id, song_id, shown_at, explore_rate_used, outcome`,
and two flags: `played` (a real play linked to that suggestion) and `liked` (a rating of 4 or 5 stars linked to it).
`explore_rate_used` is NULL for batches built before A41 and for A40 next picks.

## Admin metrics: `GET /api/admin/metrics`
New keys next to the old ones:
```json
{ "exploration_shown": 120, "exploration_played": 31, "exploration_liked": 9, "exploration_acceptance_rate": 0.3167 }
```
`exploration_acceptance_rate` = exploration items that were played **or** liked, divided by exploration items shown
(all time). It is `null` while nothing was shown. `GET /api/admin/users` also lists each user's `explore_rate`.

## Frontend note (Person B)
Nothing changes for the app: the batch format is the same. An admin page can show the four new metric keys.
