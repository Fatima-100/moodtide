# Failure test results (A43)

## Failure test, 2026-11-28 20:23 UTC

Local API http://localhost:4000, database container "moodtide-db" stopped for 30 s.

| Check | Result | Detail |
|---|---|---|
| The API never stopped answering (no crash, no hang over 20 s) | PASS |  |
| Every answer while the database was down was JSON | PASS |  |
| Errors while it was down are 5xx JSON answers | PASS | 240 clean 5xx answers |
| /api/health did not say OK while the database was down | PASS |  |
| No request waited longer than 10 s | PASS | slowest 51 ms |
| The API recovered by itself after the database came back | PASS | about 2 s |

## Failure test, 2026-11-28 20:30 UTC

Local API http://localhost:4000, database container "moodtide-db" stopped for 30 s.

| Check | Result | Detail |
|---|---|---|
| The API never stopped answering (no crash, no hang over 20 s) | PASS |  |
| Every answer while the database was down was JSON | PASS |  |
| Errors while it was down are 5xx JSON answers | PASS | 240 clean 5xx answers |
| /api/health did not say OK while the database was down | PASS |  |
| No request waited longer than 10 s | PASS | slowest 43 ms |
| The API recovered by itself after the database came back | PASS | about 2 s |
