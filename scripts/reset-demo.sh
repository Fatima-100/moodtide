#!/usr/bin/env bash
# A50: Restore the local MoodTide demo package to a clean state with fresh demo accounts
# (admin, free user, premium user) and verify everything is ready in under 2 minutes.
#
# Usage (from repo root, in Git Bash on Windows or bash on macOS/Linux):
#   bash scripts/reset-demo.sh
#
# Prerequisites: Docker Desktop running, db/demo.dump present.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

DEMO_PORT="${DEMO_PORT:-8080}"
DEMO_PASSWORD="${DEMO_PASSWORD:-moodtide-demo}"
BASE_URL="http://localhost:${DEMO_PORT}"
SECONDS=0

if [ ! -s "db/demo.dump" ]; then
  echo "ERROR: db/demo.dump is missing." >&2
  echo "Build it first with: node moodtide-backend/server/scripts/make-demo-dump.mjs" >&2
  exit 1
fi

echo "==> 1/3 Stopping old demo containers and removing demo volume..."
docker compose -p moodtide-demo down -v

echo "==> 2/3 Starting fresh demo stack (db restores db/demo.dump automatically)..."
docker compose -p moodtide-demo up -d

echo "==> 3/3 Waiting for ${BASE_URL}/api/health ..."
READY=0
for _ in $(seq 1 60); do
  if curl -fsS "${BASE_URL}/api/health" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 2
done

if [ "$READY" -ne 1 ]; then
  echo "ERROR: API did not become healthy within 120s. Check: docker compose -p moodtide-demo logs db api web" >&2
  exit 1
fi

echo "==> Verifying fresh demo accounts..."
for email in admin.demo@example.com free.demo@example.com premium.demo@example.com; do
  STATUS=$(curl -sS -o /dev/null -w "%{http_code}" \
    -X POST "${BASE_URL}/api/auth/login" \
    -H "Content-Type: application/json" \
    -d "{\"email\":\"${email}\",\"password\":\"${DEMO_PASSWORD}\"}")
  if [ "$STATUS" -ne 200 ]; then
    echo "ERROR: Demo login failed for ${email} (HTTP ${STATUS})" >&2
    exit 1
  fi
  echo "  OK  ${email}"
done

echo ""
echo "MoodTide demo reset complete in ${SECONDS}s."
echo "  App:   ${BASE_URL}"
echo "  Docs:  ${BASE_URL}/docs"
echo "  Users: admin.demo@example.com | free.demo@example.com | premium.demo@example.com (password: ${DEMO_PASSWORD})"
