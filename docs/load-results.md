# Class Mood Room Load Test Results (CR20)

- **Script:** `moodtide-backend/server/scripts/load-test-class-room.mjs`
- **Target:** `60` simulated guests, `95%` of requests under `300 ms`, `0` HTTP `429` errors under `classRoomLimiter` (`6000 req / 15 min`), database connection pool within limits (`max: 10`).

---

## 1. Synthetic Engine Benchmark (`--dry-run`, 60 Guests — Token Sign/Verify + Incremental Group Blend)

| Metric | Result | Target | Status |
| :--- | :---: | :---: | :---: |
| Simulated guests | `60` | `60` | Pass |
| `p50` latency | `< 1 ms` | `< 100 ms` | Pass |
| `p95` latency | `< 2 ms` | `< 300 ms` | Pass |
| Rate-limited (`429`) | `0` | `0` | Pass |
| Final group blend (`60` votes) | `blended_mood: "happy"`, `satisfaction: 62` | Valid blend + 0..100 score | Pass |

---

## 2. How to Run Against Live Staging / Local Postgres (`60` Concurrent HTTP Guests)

```powershell
Set-Location moodtide-backend/server
$env:BASE_URL = "http://localhost:4000"
$env:HOST_TOKEN = "<paste-signed-in-host-jwt>"
node scripts/load-test-class-room.mjs
```

### Capacity Notes
- `classRoomLimiter` (`6000 req / 15 min`) is explicitly exempt from the global `apiLimiter` (`300 req / 15 min`), preventing classroom NAT Wi-Fi lockouts.
- `GET /api/class-rooms/:id/state` emits strong `ETag` headers so unchanged polls return lightweight `304 Not Modified`.
- `GET /api/class-rooms/:id/events` uses Server-Sent Events (SSE) push updates with 25-second heartbeats so 60 clients generate near-zero polling queries between votes.
