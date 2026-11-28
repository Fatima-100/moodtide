// A42 tests: no database and no network needed, everything is passed in as fakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runJobs, deadLinksJob, metricsJob } from '../scripts/lib/nightly.js';

const quiet = () => {};
const looksLikeOutage = (dead, checked, { ratio = 0.25, minChecked = 10 } = {}) => checked >= minChecked && dead / checked > ratio;
const song = (id, state) => ({ song_id: id, source: 'jamendo', artist: 'A', title: id, url: 'x', state, reason: state });

function deps(results) {
  const hidden = [];
  return {
    hidden,
    streamsToCheck: async () => results.map((r) => ({ ...r })),
    checkAll: async () => results,
    looksLikeOutage,
    markDead: async (ids) => { hidden.push(...ids); return ids; },
    log: quiet,
  };
}

test('runJobs: a failing job does not stop the next one', async () => {
  const order = [];
  const res = await runJobs([
    { name: 'a', run: async () => { order.push('a'); throw new Error('boom'); } },
    { name: 'b', run: async () => { order.push('b'); return { ok: true, detail: 'fine' }; } },
  ], { log: quiet });
  assert.deepEqual(order, ['a', 'b']);
  assert.equal(res[0].ok, false);
  assert.match(res[0].detail, /boom/);
  assert.equal(res[1].ok, true);
});

test('dead links: a few dead links are hidden, unverified ones are left alone', async () => {
  const rs = [...Array.from({ length: 18 }, (_, i) => song(`ok${i}`, 'ok')), song('d1', 'dead'), song('u1', 'unverified')];
  const d = deps(rs);
  const r = await deadLinksJob(d);
  assert.equal(r.ok, true);
  assert.deepEqual(d.hidden, ['d1']);
});

test('dead links: an outage hides nothing and fails the job', async () => {
  const rs = [...Array.from({ length: 6 }, (_, i) => song(`ok${i}`, 'ok')), ...Array.from({ length: 6 }, (_, i) => song(`d${i}`, 'dead'))];
  const d = deps(rs);
  const r = await deadLinksJob(d);
  assert.equal(r.ok, false);
  assert.deepEqual(d.hidden, []);
  assert.match(r.detail, /outage/);
});

test('dead links: a small batch is never treated as an outage', async () => {
  const d = deps([song('d1', 'dead'), song('d2', 'dead'), song('ok1', 'ok')]);   // 2 of 3 dead, but fewer than 10 checked
  const r = await deadLinksJob(d);
  assert.equal(r.ok, true);
  assert.deepEqual(d.hidden, ['d1', 'd2']);
});

test('dead links: dry run changes nothing', async () => {
  const d = deps([...Array.from({ length: 19 }, (_, i) => song(`ok${i}`, 'ok')), song('d1', 'dead')]);
  const r = await deadLinksJob({ ...d, dryRun: true });
  assert.equal(r.ok, true);
  assert.deepEqual(d.hidden, []);
});

test('dead links: no streams means nothing to do', async () => {
  const r = await deadLinksJob(deps([]));
  assert.equal(r.ok, true);
});

test('metrics: reads every view, flags a broken one, skips a missing table', async () => {
  const seen = [];
  const query = async (text, params) => {
    seen.push(text);
    if (text.includes('FROM pg_views')) return [{ viewname: 'good_view' }, { viewname: 'bad_view' }];
    if (text.includes('"bad_view"')) throw new Error('column gone');
    if (text.includes('pg_matviews')) return [];
    if (text.includes('to_regclass')) return [{ ok: params.name !== 'public.events' }];
    return [];
  };
  const r = await metricsJob({ query, tables: ['ratings', 'events'], log: quiet });
  assert.equal(r.ok, false);
  assert.match(r.detail, /bad_view/);
  assert.ok(seen.includes('ANALYZE ratings'));
  assert.ok(!seen.includes('ANALYZE events'));
});

test('metrics: all views fine gives ok', async () => {
  const query = async (text) => {
    if (text.includes('FROM pg_views')) return [{ viewname: 'v1' }];
    if (text.includes('pg_matviews')) return [{ matviewname: 'm1' }];
    if (text.includes('to_regclass')) return [{ ok: true }];
    return [];
  };
  const r = await metricsJob({ query, tables: ['ratings'], log: quiet });
  assert.equal(r.ok, true);
});
