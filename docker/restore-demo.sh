#!/bin/bash
# A48: runs once, when the demo database volume is new: loads db/demo.dump.
set -e
if [ ! -s /seed/demo.dump ]; then
  echo "ERROR: db/demo.dump is missing. Create it with: node moodtide-backend/server/scripts/make-demo-dump.mjs" >&2
  echo "Then run: docker compose down -v   and start again." >&2
  exit 1
fi
pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges --exit-on-error /seed/demo.dump
echo "MoodTide demo data restored."
