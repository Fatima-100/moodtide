# Load test results (A43)

Server: https://moodtide.onrender.com (Render free plan, Singapore) with Neon free (Singapore). 2026-11-28 to 29. Rate limits switched off for the test, one IP.

## 50 users, 120 s per endpoint (target: p95 under 800 ms)

| Endpoint | Answers | per s | Median ms | p95 ms | Result |
|---|---:|---:|---:|---:|---|
| GET /api/songs?limit=20 | 11754 | 98 | 463 | 754 | PASS |
| GET /api/suggestions | 6400 | 53 | 933 | 1212 | FAIL |
| POST /api/checkins | 1122 | 9 | 9825 | 10760 | INVALID (56% were 502 from Render) |

## Check-in with fewer users

| Users | per s | Median ms | p95 ms |
|---|---:|---:|---:|
| 3 | 4 | 714 | 1023 |
| 10 | 5 | 2103 | 2408 |

## Why check-in and suggestions miss the target

- The database is not the limit. A check-in takes about 15 ms inside Neon (EXPLAIN ANALYZE, scripts/explain-hot.mjs); no query took 100 ms or more.
- Check-in stays at 4 to 5 requests/s however many users there are, so users wait in line. It is limited by the free Render CPU (about 200 ms of server work per check-in: 22 queries, scoring, 12 inserts). While busy, check-ins hold the 10 pool connections, so session checks and the health check queue behind them (slow-query log lines of 3 to 6 s on a 1 ms query), and Render answers 502.
- Login was not tested at 50 users: it is limited by design to 10 attempts per 15 minutes per IP, and bcrypt is CPU heavy.
- Real use is a few check-ins per user per day, so the free plan is enough for the beta. For more load: a paid Render instance.

## Changes made for A43

- Optional catalog cache (CATALOG_CACHE_SECONDS=60 on Render): the song list and tag scores are kept for 60 s. A taken-down song can still appear in suggestions for up to 60 s.
- Database connection timeout 15 s to 8 s, so a request fails sooner when the database is down.

## Database failure

With the Docker database stopped, GET /api/songs returned `{"error":"The service is temporarily unavailable...","code":"DB_UNAVAILABLE"}` (a clean error, no crash). A full 30 s outage run with scripts/failure-run.mjs was not completed.
