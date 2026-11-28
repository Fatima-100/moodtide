#!/usr/bin/env bash
# A44: restore the latest backup into a fresh, temporary PostgreSQL container, compare row counts,
# log in with a demo account, and record the result in docs/deploy.md.
#   bash moodtide-backend/server/scripts/restore-test.sh [backup.dump]   (--keep leaves the container running)
# It only ever creates and removes the container "moodtide-restore". Your moodtide-db is not touched.
set -euo pipefail
export MSYS_NO_PATHCONV=1
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
SERVER="$ROOT/moodtide-backend/server"
NAME="moodtide-restore"
PORT="${RESTORE_PORT:-5433}"
DOC="${DEPLOY_DOC:-$ROOT/docs/deploy.md}"

KEEP=0; FILE=""
for arg in "$@"; do
  case "$arg" in --keep) KEEP=1 ;; *) FILE="$arg" ;; esac
done
if [ -z "$FILE" ]; then
  FILE="$(ls -1 "${BACKUP_DIR:-$ROOT/backups}"/moodtide-*.dump 2>/dev/null | sort | tail -n 1 || true)"
fi
[ -n "$FILE" ] && [ -s "$FILE" ] || { echo "No backup found. Run backup.sh first." >&2; exit 1; }
BASE="${FILE%.dump}"
[ -f "$BASE.counts.txt" ] && [ -f "$BASE.version.txt" ] || { echo "$BASE.counts.txt or .version.txt is missing." >&2; exit 1; }
MAJOR="$(tr -d '\r\n ' < "$BASE.version.txt")"
IMAGE="${PG_IMAGE:-pgvector/pgvector:pg$MAJOR}"
[ "$MAJOR" = 16 ] && IMAGE="${PG_IMAGE:-pgvector/pgvector:pg16-trixie}"

if [ -z "${LOGIN_EMAIL:-}" ]; then read -r -p "Demo account email (it must exist in the backup): " LOGIN_EMAIL; fi
if [ -z "${LOGIN_PASSWORD:-}" ]; then read -rs -p "Demo account password: " LOGIN_PASSWORD; echo; fi

START=$(date +%s)
echo "Restoring $(basename "$FILE") into a new $IMAGE container..."
docker rm -f -v "$NAME" >/dev/null 2>&1 || true
PASSWORD="$(node -e "process.stdout.write(require('crypto').randomBytes(18).toString('hex'))")"
POSTGRES_PASSWORD="$PASSWORD" docker run -d --name "$NAME" -e POSTGRES_PASSWORD -e POSTGRES_USER=moodtide -e POSTGRES_DB=moodtide \
  -p "127.0.0.1:$PORT:5432" "$IMAGE" >/dev/null
cleanup() {
  if [ "$KEEP" = 1 ]; then echo "Container kept. Remove it with: docker rm -f -v $NAME"
  else docker rm -f -v "$NAME" >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT

# -h 127.0.0.1: the server that only runs during first-time setup does not listen on the network
for i in $(seq 1 60); do
  docker exec "$NAME" pg_isready -h 127.0.0.1 -U moodtide -d moodtide >/dev/null 2>&1 && break
  [ "$i" = 60 ] && { echo "The new database did not start." >&2; docker logs "$NAME" >&2; exit 1; }
  sleep 1
done

docker exec -i "$NAME" pg_restore -U moodtide -d moodtide --no-owner --no-privileges --exit-on-error < "$FILE"

# one "table rows" line per table (\gexec runs each generated count)
COUNTS_SQL="SELECT format('SELECT %L, count(*) FROM public.%I', tablename, tablename) FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename \\gexec"
RESTORED="$(printf '%s\n' "$COUNTS_SQL" | docker exec -i "$NAME" psql -U moodtide -d moodtide -At -F ' ' -v ON_ERROR_STOP=1 | tr -d '\r')"
if ! diff <(tr -d '\r' < "$BASE.counts.txt") <(printf '%s\n' "$RESTORED"); then
  echo "ROW COUNTS DIFFER (< backup time, > restored). If the app was in use during the backup, run backup.sh again." >&2
  exit 1
fi
TABLES=$(printf '%s\n' "$RESTORED" | wc -l | tr -d ' ')
ROWS=$(printf '%s\n' "$RESTORED" | awk '{s+=$2} END {print s}')
count_of() { printf '%s\n' "$RESTORED" | awk -v t="$1" '$1==t {print $2}'; }
echo "Row counts match: $TABLES tables, $ROWS rows."

echo "Logging in against the restored database..."
(cd "$SERVER" && \
  DATABASE_URL="postgresql://moodtide:$PASSWORD@127.0.0.1:$PORT/moodtide" DB_SSL=false NODE_ENV=test \
  JWT_SECRET="$(node -e "process.stdout.write(require('crypto').randomBytes(48).toString('hex'))")" \
  LOGIN_EMAIL="$LOGIN_EMAIL" LOGIN_PASSWORD="$LOGIN_PASSWORD" node scripts/login-check.mjs)

SECONDS_TAKEN=$(( $(date +%s) - START ))
LINE="| $(date '+%Y-%m-%d %H:%M') | $(basename "$FILE") | $MAJOR | $TABLES | $ROWS | $(count_of songs) | $(count_of users) | passed | ${SECONDS_TAKEN} s |"
grep -q '^## 9\. Backups and restore' "$DOC" || { echo "docs/deploy.md has no backup section; add this line yourself:"; echo "$LINE"; exit 0; }
[ -z "$(tail -c 1 "$DOC")" ] || echo >> "$DOC"
echo "$LINE" >> "$DOC"
echo
echo "RESTORE TEST PASSED in ${SECONDS_TAKEN} s. Recorded in docs/deploy.md:"
echo "$LINE"
