# Item-based collaborative filtering (A47, optional)

**Decision (2026-11-29): not attempted.**

The task applies only once the beta has a few thousand plays. On 2026-11-29 the hosted database had:

| Beta users | Plays | Ratings | Likes |
|---|---|---|---|
| 0 | 0 | 0 | 0 |

Beta users are accounts with the `user` role, without the `@example.com` demo accounts (view `beta_users`).

With no plays there is nothing to say which songs are played by the same people, so no neighbour table was built and the
method was not evaluated. This is **not** a result about whether collaborative filtering would help.

## Future work

When there are a few thousand real plays:

1. Build a user-by-song matrix from plays, likes and ratings.
2. Compute cosine similarity between songs and keep the top 20 neighbours of each song in `song_neighbors`.
3. Add the neighbours as a fifth score component with a small weight.
4. Compare hit rate at 10 with and without it using the evaluation harness in `eval/`.
