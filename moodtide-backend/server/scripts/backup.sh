#!/usr/bin/env bash
# A44: back up a MoodTide database with pg_dump (run from anywhere, needs Docker).
#   bash moodtide-backend/server/scripts/backup.sh
# Asks for the connection string (nothing is shown while you paste), or uses DATABASE_URL if it is set.
# Writes backups/moodtide-<date>.dump and .counts.txt in the project folder.
# A dump holds emails and password hashes: keep it private. backups/ is ignored by git.
set -euo pipefail
export MSYS_NO_PATHCONV=1   # Git Bash on Windows: do not rewrite paths given to docker
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
OUT="${BACKUP_DIR:-$ROOT/backups}"
PROBE_IMAGE="${PROBE_IMAGE:-pgvector/pgvector:pg16-trixie}"

if [ -z "${DATABASE_URL:-}" ]; then
  read -rs -p "Paste the connection string of the database to back up: " DATABASE_URL; echo
fi
DATABASE_URL="$(printf '%s' "$DATABASE_URL" | tr -d "\r\n\"' ")"
case "$DATABASE_URL" in
  postgres://*|postgresql://*) ;;
  *) echo "That is not a postgresql:// connection string." >&2; exit 1 ;;
esac
export DATABASE_URL         # passed to the containers by name, so it never appears in a command line

# psql / pg_dump in a throwaway container
sql() { printf '%s\n' "$2" | docker run --rm -i -e DATABASE_URL "$1" sh -c 'psql "$DATABASE_URL" -At -F " " -v ON_ERROR_STOP=1'; }

echo "Connecting..."
VERSION_NUM="$(sql "$PROBE_IMAGE" 'SHOW server_version_num;' | tr -d '\r')"
MAJOR=$((VERSION_NUM / 10000))
# pg_dump must not be older than the server, so use the matching image
IMAGE="${PG_IMAGE:-pgvector/pgvector:pg$MAJOR}"
[ "$MAJOR" = 16 ] && IMAGE="${PG_IMAGE:-$PROBE_IMAGE}"
echo "Server runs PostgreSQL $MAJOR; using $IMAGE"

mkdir -p "$OUT"
STAMP="$(date +%Y%m%d-%H%M%S)"
FILE="$OUT/moodtide-$STAMP.dump"
trap 'rm -f "$FILE.part"' EXIT

# one "table rows" line per table (\gexec runs each generated count)
COUNTS_SQL="SELECT format('SELECT %L, count(*) FROM public.%I', tablename, tablename) FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename \\gexec"
sql "$IMAGE" "$COUNTS_SQL" | tr -d '\r' > "$OUT/moodtide-$STAMP.counts.txt"

echo "Dumping..."
docker run --rm -e DATABASE_URL "$IMAGE" sh -c 'pg_dump "$DATABASE_URL" -Fc --no-owner --no-privileges' > "$FILE.part"
[ -s "$FILE.part" ] || { echo "The dump is empty." >&2; exit 1; }
mv "$FILE.part" "$FILE"
echo "$MAJOR" > "$OUT/moodtide-$STAMP.version.txt"

echo "Backup written: $FILE ($(du -h "$FILE" | cut -f1), $(wc -l < "$OUT/moodtide-$STAMP.counts.txt" | tr -d ' ') tables)"
echo "Test it with:   bash moodtide-backend/server/scripts/restore-test.sh"
