# MoodTide

A music app that suggests songs for your mood. React frontend, Node.js API, PostgreSQL (with pgvector).
Database course project, COMSATS University Islamabad, Lahore Campus.

## Run the demo (only Docker needed)

**You need**

- Docker Desktop (Windows or macOS) or Docker Engine with Compose (Linux), started.
- The package `moodtide-demo.zip`, which contains the demo data `db/demo.dump`. A plain `git clone` does **not** contain it.
- Internet for the **first** start (Docker downloads and builds, about 5 to 10 minutes). Free port 8080.

**Start**

1. Unzip `moodtide-demo.zip` and open a terminal in the `moodtide` folder.
2. Run:

   ```
   docker compose up --build
   ```

3. When the log shows `MoodTide API on http://localhost:4000`, open **http://localhost:8080** (that 4000 is inside Docker).
   API documentation: http://localhost:8080/docs

**Demo accounts** (password for all: `moodtide-demo`)

| Account | Email | Has |
|---|---|---|
| Admin | `admin.demo@example.com` | the admin dashboard |
| Free user | `free.demo@example.com` | daily limits, some history |
| Premium user | `premium.demo@example.com` | no limits, some history |

These accounts exist only in the local demo. Never load `demo.dump` into the hosted database.

**Stop:** press Ctrl+C. Next time `docker compose up` is enough, and your changes are still there.

**Start again with fresh demo data** (removes only the demo's data):

```
docker compose -p moodtide-demo down -v
docker compose up
```

**Without internet** (after one successful start): the app, accounts and suggestions work with `docker compose up`.
Songs stream from YouTube and other sites, so they do **not** play without internet.

**Problems**

| Problem | Fix |
|---|---|
| `db/demo.dump is missing` | Use the package zip, then run the fresh-data commands above. |
| Port 8080 is in use | Windows PowerShell: `$env:DEMO_PORT="8090"; docker compose up`, then open that port. |
| Something else | `docker compose logs db api web` shows why. |

## Make the package (on the development computer)

Needs Node.js 22, Git and the development database with the music catalog. Commit your work first.

```
docker compose -f docker-compose.dev.yml up -d
cd moodtide-backend/server
npm install
cd ../..
node moodtide-backend/server/scripts/make-demo-dump.mjs
```

It writes `db/demo.dump` (music catalog and demo accounts only) and `moodtide-demo.zip`. Both stay out of Git.
Share them privately.

## Develop

| What | Command |
|---|---|
| Database | `docker compose -f docker-compose.dev.yml up -d` (needs `POSTGRES_PASSWORD` in `.env`) |
| API (http://localhost:4000) | in `moodtide-backend/server`: copy `.env.example` to `.env`, fill it in, `npm install`, `npm start` |
| Website (http://localhost:5173) | in the project folder: `npm install`, `npm run dev` |
| API tests | in `moodtide-backend/server`: `npm test` |
| SQL migrations (Windows `psql`) | Set `$env:PGCLIENTENCODING='UTF8'` (and `Get-Content -Encoding UTF8` when piping) so Urdu/emoji seed files like `db/init/22_block14_mood_conversation.sql` load cleanly |

## Feature Switches (BF01)

Optional experimental features stay **off (`false`) by default** until enabled in `moodtide-backend/server/.env` (or Render Environment Variables) and queried by the frontend via `GET /api/features`:

| Variable | Default | Controls |
|---|---|---|
| `FEATURE_FACE_MOOD_DJ` | `false` | On-device Face Mood DJ camera check-ins (`source: "camera"` on `POST /api/checkins`). Requires 18+ account and accepted camera notice. |
| `FEATURE_CLASS_MOOD_ROOM` | `false` | Classroom Mood Room (`/api/class-rooms/*`, host QR + anonymous 2h guest tokens, 3-vote privacy threshold). |
| `SUPPORT_CHAT` | `false` | Ephemeral Support Companion chat (`POST /api/support/chat`). |
| `SUPPORT_EXTERNAL` | `false` | Optional external AI activity/reply selection in Support Companion (requires user opt-in). |

Never commit `.env` files, backups or connection strings. Hosting, backups and monitoring: [docs/deploy.md](docs/deploy.md).
