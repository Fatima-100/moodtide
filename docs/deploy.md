# Deploying MoodTide

See [backend verification and rollback](backend-verification.md) for the goal and support release.

The backend runs on **Render** (Node web service) and the database on **Neon** (Postgres). Both are in the Singapore region. The frontend is deployed separately by Person B and talks to the backend over HTTPS.

> **Never commit or paste secrets** (the Neon connection string, `JWT_SECRET`, API keys) into the repo, issues, or chat. They live only in Render's environment settings and in your own terminal session.

## 1. Create the Neon database

1. Create a Neon project in the **Singapore** region.
2. In **Connect**, turn **Connection pooling off** and copy the **direct** connection string (the host must not contain `-pooler`). The backend sets `statement_timeout` on connect, which poolers can reject, and the app already pools its own connections.
3. Keep `?sslmode=require` on the string.

## 2. Load the schema and seed

On a fresh database, run all db/init SQL files in lexical order through 28_goals_support.sql. On an existing database apply only the missing migrations. Never rerun 01_schema.sql on an existing database. Keep db/dev fixtures out of production.

```powershell
$NEON = (Read-Host "Paste the Neon connection string").Trim().Trim("'", '"')
# run each db/init/*.sql in order, for example:
docker exec -i moodtide-db psql "$NEON" -v ON_ERROR_STOP=1 < db\init\01_schema.sql
```

Any new migration (for example `06_mood_corrections.sql`, `08_plans.sql`) must also be run on Neon, or the matching endpoints return 500.

## 3. Copy the music catalog

The SQL files only create empty tables. Copy the imported songs from the local Docker database:

```powershell
docker exec moodtide-db sh -c "pg_dump -U moodtide -d moodtide --data-only --column-inserts --on-conflict-do-nothing -t artists -t albums -t songs -t song_features -t song_tags -t song_genres > /tmp/catalog.sql"
docker exec moodtide-db psql "$NEON" -q -v ON_ERROR_STOP=1 -f /tmp/catalog.sql
docker exec moodtide-db psql "$NEON" -c "SELECT (SELECT count(*) FROM songs) AS songs, (SELECT count(*) FROM artists) AS artists;"
```

The counts must match the local database (currently 319 songs, 182 artists).

## 4. Create the Render web service

New, then Web Service, connect the GitHub repo `Fatima-100/moodtide`.

| Setting | Value |
|---|---|
| Region | Singapore |
| Root Directory | `moodtide-backend/server` |
| Build Command | `npm install` |
| Start Command | `npm start` |
| Instance type | Free |
| Health Check Path | `/api/health/live` (see section 10) |

Environment variables:

| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | the direct Neon string |
| `JWT_SECRET` | a new random value: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` (never reuse the local one) |
| `CLIENT_ORIGIN` | the exact address of the deployed frontend |

`CLIENT_ORIGIN` is required in production; the server refuses to start without it. It is currently `http://localhost:5173` and **must be changed to Person B's real site address** once the frontend is deployed (no trailing slash), then redeploy.

API keys such as `YOUTUBE_API_KEY` are only used by the importer scripts, not by the running server, so they are not needed on Render.

## 5. Check the deployment

```powershell
Invoke-RestMethod https://moodtide.onrender.com/api/health
```

Expected: `ok: True`, `db: connected`. The free service sleeps when idle, so the first request after a break can take about a minute.

## 6. Remove the demo accounts and create the admin

The seed creates demo users (`usr_admin`, `usr_fatima`, `usr_marcus`). Remove them from the public database:

1. Register your own account through the deployed API or app.
2. Promote it and delete the demo users:

```powershell
$EMAIL = Read-Host "Your account email"
docker exec moodtide-db psql "$NEON" -c "UPDATE users SET role_id = (SELECT role_id FROM roles WHERE role_name='admin') WHERE email = '$EMAIL';"
docker exec moodtide-db psql "$NEON" -c "DELETE FROM users WHERE user_id IN ('usr_admin','usr_fatima','usr_marcus');"
```

`UPDATE 1` means it worked; `UPDATE 0` means the email wasn't found. Confirm with:

```powershell
docker exec moodtide-db psql "$NEON" -c "SELECT u.email, r.role_name FROM users u JOIN roles r USING (role_id);"
```

> `$NEON` does not carry over to a new PowerShell window. If `psql` says `role "root" does not exist`, the variable is empty; set it again.

## 7. Hand-off to Person B

Give Person B the API base URL: `https://moodtide.onrender.com`. They set it as the frontend's API URL, deploy, and send back the frontend address so `CLIENT_ORIGIN` can be updated (step 4).

## 8. Rotating the database password

In the Neon console: Roles, `neondb_owner`, Reset password. Update `DATABASE_URL` in Render, let it redeploy, and recheck `/api/health`.

## Release 1 checklist

Run with Person B on the **public** link, on a phone as well as a desktop. Tick each line.

| # | Step | Expected result | Pass |
|---|---|---|---|
| 1 | `/api/health` | `ok: True`, `db: connected` | [ ] |
| 2 | Register a new user | account created, logged in | [ ] |
| 3 | Log in again with the same account | token returned | [ ] |
| 4 | Check in with a mood | mood detected, suggestions appear | [ ] |
| 5 | Play a track | the stream plays | [ ] |
| 6 | Hit a free-plan limit (for example skip 11 times) | the 11th request returns 402 | [ ] |
| 7 | Upgrade to Premium | the limit no longer applies | [ ] |
| 8 | Log in as admin and open the admin view | users, usage, subscriptions and metrics load | [ ] |
| 9 | Log in as a non-admin on an admin endpoint | 403 | [ ] |
| 10 | Open the public link on a phone | the app loads and steps 2 to 5 work | [ ] |

**Done when** the public link works on a phone and every line passes.

## 9. Backups and restore

**Back up once a week (Fridays, with the weekly report), and before any database change on Neon.** In PowerShell, from the project folder, with Docker Desktop running:

```powershell
& "C:\Program Files\Git\bin\bash.exe" moodtide-backend/server/scripts/backup.sh
```

Paste the direct Neon connection string at the prompt (nothing is shown). The dump and its row counts go to `backups/`.

- A dump holds **emails and password hashes**. Keep it private and copy it somewhere other than this computer. Never commit it, attach it to an issue or upload it as a GitHub Actions artifact: this repository is public, which is why the backup is run by hand.

**Test a restore** (monthly, and after changes to the backup scripts):

```powershell
& "C:\Program Files\Git\bin\bash.exe" moodtide-backend/server/scripts/restore-test.sh
```

It starts an empty PostgreSQL container (`moodtide-restore`, port 5433), restores the newest dump, checks that every table has the same number of rows as at backup time, logs in with the demo account you enter, adds a line to the table below and removes the container. `moodtide-db` is not touched.

**After a real data loss**

1. In Neon, create a new database (or project) with the same PostgreSQL version.
2. Restore into it (the dump file must be in the `backups` folder):

```powershell
$NEW = (Read-Host "Paste the NEW database's direct connection string").Trim().Trim("'", '"')
docker run -d --name moodtide-recover -e POSTGRES_PASSWORD=temporary pgvector/pgvector:pg<version>
docker cp backups\<file>.dump moodtide-recover:/tmp/r.dump
docker exec moodtide-recover pg_restore -d "$NEW" --no-owner --no-privileges --exit-on-error /tmp/r.dump
docker rm -f -v moodtide-recover
```

   Replace `<version>` with the number in the backup's `.version.txt` file, and `<file>` with the backup's name.
3. Put the new string in `DATABASE_URL` on Render, redeploy, and check `/api/health` and a login.

Data written after the backup is lost, so a weekly backup can lose up to a week.

### Restore tests

| Date | Backup file | Postgres | Tables | Rows | Songs | Users | Demo login | Time |
|---|---|---|---|---|---|---|---|---|
| 2026-11-29 04:28 | moodtide-20261129-042638.dump | 16 | 43 | 33527 | 2859 | 3 | passed | 13 s |

## 10. Monitoring and logs

| Address | Checks | Used by |
|---|---|---|
| `/api/health/live` | the server answers (no database) | Render's **Health Check Path** |
| `/api/health` | server **and** database; `503` if the database fails | the uptime monitor |

**Render setting.** Service, Settings, Health Checks: set the path to `/api/health/live`. Render calls this every few seconds and restarts a service that fails it, which does not help when only the database is down.

**Neon compute.** In production a successful database check is reused for 30 minutes (`HEALTH_DB_CACHE_SECONDS`, default 1800), so the monitor does not keep Neon awake. `checked_at` shows when the database was really asked. A database outage with no user traffic can therefore take about 35 minutes to be reported; a server outage is reported within about 5 minutes. When a user request finds the database down, the next check asks it again.

**Uptime monitor** (UptimeRobot, free plan): monitor type HTTP(s), URL `https://moodtide.onrender.com/api/health`, interval 5 minutes, email alert contact switched on.

The monitor also keeps the free Render service awake. One service running all month uses up to 744 of the 750 free instance hours, so do not run a second free service in the same Render workspace.

**Logs** (Render, Logs tab): one JSON line per request with `time`, `method`, `path`, `status`, `ms`, `user_id`. Query strings, headers, bodies and IP addresses are not logged, so passwords, tokens and card data never are. Unexpected errors are one JSON line with `"level":"error"`. Set `LOG_REQUESTS=false` to switch request lines off.

**When an alert arrives:** open `/api/health`; check the Render Logs and Events tabs and the Neon console (status and compute hours used).

### Outage tests

| Date | What was broken | Down email received | Recovery email received |
|---|---|---|---|
| 2026-11-29 | Render web service suspended | 05:07 | 05:17 |
