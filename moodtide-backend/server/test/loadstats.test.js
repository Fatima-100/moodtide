// A43: the maths behind the load test report. No database, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { percentile, summarise, verdict, parseArgs, intArg } from '../scripts/lib/loadstats.js';

test('percentile: nearest rank on a sorted list, null when empty', () => {
  const xs = Array.from({ length: 100 }, (_, i) => i + 1);     // 1..100
  assert.equal(percentile(xs, 50), 50);
  assert.equal(percentile(xs, 95), 95);
  assert.equal(percentile(xs, 100), 100);
  assert.equal(percentile([7], 95), 7);
  assert.equal(percentile([], 95), null);
});

test('summarise: only 2xx answers give the times, every status is counted', () => {
  const s = summarise([
    { status: 200, ms: 30 }, { status: 201, ms: 10 }, { status: 200, ms: 20 },
    { status: 429, ms: 1 }, { status: 500, ms: 2 },
  ]);
  assert.equal(s.total, 5);
  assert.equal(s.ok, 3);
  assert.equal(s.non2xx, 2);
  assert.deepEqual(s.statuses, { 200: 2, 201: 1, 429: 1, 500: 1 });
  assert.equal(s.median, 20);
  assert.equal(s.max, 30);
});

test('verdict: pass, fail on slow p95, invalid when many requests failed, no data', () => {
  const fast = summarise(Array.from({ length: 200 }, () => ({ status: 200, ms: 100 })));
  assert.equal(verdict(fast).pass, true);
  const slow = summarise(Array.from({ length: 200 }, () => ({ status: 200, ms: 900 })));
  assert.match(verdict(slow).label, /^FAIL/);
  const walls = summarise([...Array.from({ length: 50 }, () => ({ status: 200, ms: 50 })), ...Array.from({ length: 50 }, () => ({ status: 429, ms: 1 }))]);
  assert.match(verdict(walls).label, /^INVALID/);
  assert.match(verdict(fast, { errors: 50 }).label, /^INVALID/, 'time-outs count as failures');
  assert.equal(verdict(summarise([])).label, 'NO DATA');
  assert.equal(verdict(slow, { limitMs: 1000 }).pass, true, 'the limit can be changed');
});

test('parseArgs and intArg', () => {
  const a = parseArgs(['--url', 'http://x', '--users', '5', '--cleanup', '--down', '30']);
  assert.deepEqual(a, { url: 'http://x', users: '5', cleanup: true, down: '30' });
  assert.equal(intArg(a, 'users', 50), 5);
  assert.equal(intArg(a, 'missing', 50), 50);
  assert.throws(() => intArg({ n: '0' }, 'n', 1, 1, 10), /must be a whole number/);
  assert.throws(() => intArg({ n: 'abc' }, 'n', 1), /must be a whole number/);
});
