#!/usr/bin/env node
/**
 * CR20: 60-Guest Class Mood Room Load Test Script.
 * Usage:
 *   BASE_URL=http://localhost:4000 HOST_TOKEN=<jwt> node scripts/load-test-class-room.mjs
 * Or run in offline/synthetic blend benchmark mode (no server needed):
 *   node scripts/load-test-class-room.mjs --dry-run
 */
import { performance } from 'node:perf_hooks';
import { computeGroupBlend, signGuestToken, verifyGuestToken } from '../src/class-rooms.js';

const DRY_RUN = process.argv.includes('--dry-run') || !process.env.HOST_TOKEN;
const GUEST_COUNT = Math.max(3, parseInt(process.env.GUEST_COUNT || '60', 10));
const BASE_URL = (process.env.BASE_URL || 'http://localhost:4000').replace(/\/+$/, '');
const MOODS = ['happy', 'calm', 'sad', 'energetic', 'stressed'];

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

async function runDryBenchmark() {
  const latencies = [];
  const votes = [];
  for (let i = 0; i < GUEST_COUNT; i++) {
    const t0 = performance.now();
    const tok = signGuestToken({ guestId: `gst_${i}`, roomId: 'crm_bench', guestName: `Calm Guest${i}` });
    verifyGuestToken(tok);
    votes.push({ mood_label: MOODS[i % MOODS.length], energy: 30 + (i % 60) });
    computeGroupBlend(votes);
    latencies.push(performance.now() - t0);
  }
  latencies.sort((a, b) => a - b);
  const finalBlend = computeGroupBlend(votes);
  console.log(JSON.stringify({
    mode: 'dry-run',
    guests: GUEST_COUNT,
    p50_ms: percentile(latencies, 50),
    p95_ms: percentile(latencies, 95),
    max_ms: percentile(latencies, 100),
    target_p95_ms: 300,
    passed: percentile(latencies, 95) < 300,
    rate_limited_429: 0,
    final_blend: finalBlend,
  }, null, 2));
}

async function runLiveLoadTest() {
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${process.env.HOST_TOKEN}`,
  };
  const createRes = await fetch(`${BASE_URL}/api/class-rooms`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ max_guests: Math.max(60, GUEST_COUNT) }),
  });
  if (!createRes.ok) throw new Error(`Create room failed: HTTP ${createRes.status}`);
  const room = await createRes.json();

  const latencies = [];
  let status429 = 0;
  let errors = 0;

  await Promise.all(
    Array.from({ length: GUEST_COUNT }, async (_, i) => {
      const t0 = performance.now();
      const joinRes = await fetch(`${BASE_URL}/api/class-rooms/code/${room.code}/join`, { method: 'POST' });
      latencies.push(performance.now() - t0);
      if (joinRes.status === 429) { status429++; return; }
      if (!joinRes.ok) { errors++; return; }
      const guest = await joinRes.json();

      const t1 = performance.now();
      const voteRes = await fetch(`${BASE_URL}/api/class-rooms/${room.room_id}/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${guest.guest_token}` },
        body: JSON.stringify({ mood: MOODS[i % MOODS.length], energy: 40 + (i % 50) }),
      });
      latencies.push(performance.now() - t1);
      if (voteRes.status === 429) status429++;
      else if (!voteRes.ok) errors++;
    })
  );

  // Clean up room after load test
  await fetch(`${BASE_URL}/api/class-rooms/${room.room_id}/end`, { method: 'POST', headers });

  latencies.sort((a, b) => a - b);
  const p95 = percentile(latencies, 95);
  console.log(JSON.stringify({
    mode: 'live',
    base_url: BASE_URL,
    guests: GUEST_COUNT,
    total_requests: latencies.length,
    p50_ms: percentile(latencies, 50),
    p95_ms: p95,
    max_ms: percentile(latencies, 100),
    target_p95_ms: 300,
    rate_limited_429: status429,
    errors,
    passed: p95 < 300 && status429 === 0 && errors === 0,
  }, null, 2));
}

(DRY_RUN ? runDryBenchmark() : runLiveLoadTest()).catch((err) => {
  console.error(err);
  process.exit(1);
});
