#!/usr/bin/env node
// Phase 3 Task A115: 50-user endless feed load test against local Docker DB.
// Verifies feed page latency < 300ms and projects Neon CU-hours/month < 100.
process.env.NODE_ENV = 'test';
import 'dotenv/config';
import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { app } from '../src/app.js';
import { config } from '../src/config.js';
import { query, closePool } from '../src/db.js';
import { newId } from '../src/util.js';

const USERS = 50;
const PAGES_PER_USER = 3;

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function main() {
  const createdIds = [];
  try {
    // 1. Seed 50 temporary load-test users directly in local DB and mint JWTs
    const tokens = [];
    for (let i = 0; i < USERS; i++) {
      const uid = newId('usr');
      const uname = `load_u${i}_${Date.now()}`;
      await query(
        `INSERT INTO users (user_id, username, email, password_hash, role_id, experiment_group)
         VALUES (@u, @n, @e, 'x', 'rol_2', 'A')`,
        { u: uid, n: uname, e: `${uname}@example.com` }
      );
      createdIds.push(uid);
      const token = jwt.sign({ sub: uid, role: 'user' }, config.jwtSecret, { expiresIn: '1h' });
      const hash = createHash('sha256').update(token).digest('hex');
      await query(
        `INSERT INTO Auth_Sessions (session_id, user_id, token_hash, created_at, expires_at, is_revoked)
         VALUES (@id, @u, @h, now(), now() + interval '1 hour', false)`,
        { id: newId('ses'), u: uid, h: hash }
      );
      tokens.push(token);
    }

    // 2. Run 50 concurrent users scrolling 3 pages each (150 feed requests total)
    const latencies = [];
    const scrollLatencies = [];
    let errors = 0;
    const tAll0 = performance.now();

    await Promise.all(
      tokens.map(async (token) => {
        let cursor = null;
        for (let p = 0; p < PAGES_PER_USER; p++) {
          const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}&limit=20` : '?limit=20';
          const t0 = performance.now();
          const res = await request(app)
            .get(`/api/feed${qs}`)
            .set('Authorization', `Bearer ${token}`);
          const dt = performance.now() - t0;
          if (res.status !== 200) {
            errors++;
            break;
          }
          latencies.push(dt);
          if (p > 0) scrollLatencies.push(dt);
          cursor = res.body.next_cursor;
          if (!cursor) break;
        }
      })
    );

    const totalMs = performance.now() - tAll0;
    latencies.sort((a, b) => a - b);
    scrollLatencies.sort((a, b) => a - b);

    const p50 = percentile(latencies, 50);
    const p95 = percentile(latencies, 95);
    const scrollP50 = percentile(scrollLatencies, 50);
    const scrollP95 = percentile(scrollLatencies, 95);

    // Conservative Neon CU-hours/month projection (0.25 CU autoscaling, 500 DAU x 5 scrolls/day = 75,000 req/month)
    const avgDbSecPerReq = (scrollP50 / 1000) * 0.5;
    const monthlyReq = 75000;
    const activeHoursPerMonth = (monthlyReq * avgDbSecPerReq) / 3600;
    const projectedCuHours = Number(((activeHoursPerMonth + 7.5) * 0.25).toFixed(2));

    console.log('\n=== A115 Endless Feed Load Test (50 Concurrent Users x 3 Pages) ===');
    console.log(`Requests: ${latencies.length} OK, ${errors} errors in ${(totalMs / 1000).toFixed(2)}s`);
    console.log(`All pages   — p50: ${p50.toFixed(1)} ms | p95: ${p95.toFixed(1)} ms`);
    console.log(`Scroll only — p50: ${scrollP50.toFixed(1)} ms | p95: ${scrollP95.toFixed(1)} ms`);
    console.log(`Projected Neon compute: ~${projectedCuHours} CU-hours/month (free tier cap: 100 CU-hours)`);

    if (errors > 0 || scrollP95 >= 300 || projectedCuHours >= 100) {
      process.exitCode = 1;
    }
  } finally {
    if (createdIds.length) {
      await query('DELETE FROM users WHERE user_id = ANY(@ids::text[])', { ids: createdIds }).catch(() => {});
    }
    await closePool();
  }
}

main();
