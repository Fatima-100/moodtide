import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { app } from '../src/app.js';
import {
  generateRoomCode,
  generateGuestName,
  signGuestToken,
  verifyGuestToken,
  checkWrongCodeLockout,
  recordWrongCodeAttempt,
  checkGuestVoteThrottle,
  computeGroupBlend,
  guestVoteSchema,
  createClassRoomSchema,
  resetClassRoomGuards,
} from '../src/class-rooms.js';

const ROOT = path.resolve(process.cwd(), '..', '..');

describe('Class Mood Room (CR02-CR11, CR17, CR18) & Feature Switches (BF01)', () => {
  const prevClassFlag = process.env.FEATURE_CLASS_MOOD_ROOM;
  const prevFaceFlag = process.env.FEATURE_FACE_MOOD_DJ;

  beforeEach(() => {
    resetClassRoomGuards();
    process.env.FEATURE_CLASS_MOOD_ROOM = 'true';
  });

  afterEach(() => {
    if (prevClassFlag === undefined) delete process.env.FEATURE_CLASS_MOOD_ROOM;
    else process.env.FEATURE_CLASS_MOOD_ROOM = prevClassFlag;
    if (prevFaceFlag === undefined) delete process.env.FEATURE_FACE_MOOD_DJ;
    else process.env.FEATURE_FACE_MOOD_DJ = prevFaceFlag;
  });

  test('BF01: feature switches default to false, hide Class Mood Room with 503 when off, and expose true when enabled', async () => {
    delete process.env.FEATURE_FACE_MOOD_DJ;
    delete process.env.FEATURE_CLASS_MOOD_ROOM;

    const offFlags = await request(app).get('/api/features');
    assert.equal(offFlags.status, 200);
    assert.deepEqual(offFlags.body, { face_mood_dj: false, class_mood_room: false });

    const blockedRoom = await request(app).get('/api/class-rooms/code/ABCDEF');
    assert.equal(blockedRoom.status, 503);

    process.env.FEATURE_FACE_MOOD_DJ = 'true';
    process.env.FEATURE_CLASS_MOOD_ROOM = 'true';
    const onFlags = await request(app).get('/api/features');
    assert.equal(onFlags.status, 200);
    assert.deepEqual(onFlags.body, { face_mood_dj: true, class_mood_room: true });
  });

  test('CR08: room codes are 6 chars without look-alike letters (0/O/1/I)', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateRoomCode();
      assert.equal(code.length, 6);
      assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
      assert.doesNotMatch(code, /[01OI]/);
    }
  });

  test('CR02: anonymous guest names follow two-word alias format', () => {
    const name = generateGuestName();
    assert.match(name, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
  });

  test('CR07: guest token is strictly scoped to its own room and refused on other rooms & endpoints', async () => {
    const token = signGuestToken({ guestId: 'gst_1', roomId: 'crm_roomA', guestName: 'Calm Otter' });
    const parsed = verifyGuestToken(token);
    assert.equal(parsed.guestId, 'gst_1');
    assert.equal(parsed.roomId, 'crm_roomA');

    // Guest token refused on a different room (403)
    const otherRoomRes = await request(app)
      .post('/api/class-rooms/crm_roomB/vote')
      .set('Authorization', `Bearer ${token}`)
      .send({ mood: 'calm', energy: 50 });
    assert.equal(otherRoomRes.status, 403);

    // Guest token refused on host-only endpoints (401/403 — no Auth_Sessions row)
    const lockRes = await request(app)
      .post('/api/class-rooms/crm_roomA/lock')
      .set('Authorization', `Bearer ${token}`)
      .send({ locked: true });
    assert.ok(lockRes.status === 401 || lockRes.status === 403 || lockRes.status === 503);
  });

  test('CR08: IP is locked out after 10 wrong room code attempts', () => {
    const ip = '203.0.113.55';
    const now = Date.now();
    for (let i = 1; i <= 9; i++) {
      recordWrongCodeAttempt(ip, now);
      assert.equal(checkWrongCodeLockout(ip, now).locked, false);
    }
    recordWrongCodeAttempt(ip, now);
    assert.equal(checkWrongCodeLockout(ip, now).locked, true);
    // Unlocks after 15-minute window
    assert.equal(checkWrongCodeLockout(ip, now + 16 * 60 * 1000).locked, false);
  });

  test('CR10: guest vote throttle limits to 1 vote every 2 seconds per token', () => {
    const t0 = 1_700_000_000_000;
    assert.equal(checkGuestVoteThrottle('gst_spam', t0).allowed, true);
    const rapid = checkGuestVoteThrottle('gst_spam', t0 + 500);
    assert.equal(rapid.allowed, false);
    assert.ok(rapid.retryAfterMs > 0);
    assert.equal(checkGuestVoteThrottle('gst_spam', t0 + 2100).allowed, true);
  });

  test('CR02 & CR05: group blend waits for >= 3 votes and computes accurate mood & satisfaction for 1, 3, and 60 votes', () => {
    // 1 vote -> waiting_for_more: true, totals suppressed
    const one = computeGroupBlend([{ mood_label: 'sad', energy: 20 }]);
    assert.equal(one.vote_count, 1);
    assert.equal(one.waiting_for_more, true);
    assert.equal(one.blended_mood, null);
    assert.equal(one.mood_counts, null);

    // 2 votes -> still suppressed
    const two = computeGroupBlend([
      { mood_label: 'calm', energy: 40 },
      { mood_label: 'calm', energy: 45 },
    ]);
    assert.equal(two.waiting_for_more, true);
    assert.equal(two.blended_mood, null);

    // 3 unanimous calm votes -> calm, high satisfaction (100)
    const three = computeGroupBlend([
      { mood_label: 'calm', energy: 40 },
      { mood_label: 'calm', energy: 50 },
      { mood_label: 'calm', energy: 60 },
    ]);
    assert.equal(three.vote_count, 3);
    assert.equal(three.waiting_for_more, false);
    assert.equal(three.blended_mood, 'calm');
    assert.equal(three.avg_energy, 50);
    assert.equal(three.class_satisfaction, 100);

    // 60 mixed votes -> non-null mood, valid 0..100 satisfaction, counts sum to 60
    const sixtyVotes = Array.from({ length: 60 }, (_, i) => ({
      mood_label: i < 35 ? 'happy' : i < 50 ? 'calm' : 'energetic',
      energy: 65,
    }));
    const sixty = computeGroupBlend(sixtyVotes);
    assert.equal(sixty.vote_count, 60);
    assert.equal(sixty.waiting_for_more, false);
    assert.equal(sixty.blended_mood, 'happy');
    assert.ok(sixty.class_satisfaction >= 50 && sixty.class_satisfaction <= 100);
    const totalCounted = Object.values(sixty.mood_counts).reduce((a, b) => a + b, 0);
    assert.equal(totalCounted, 60);
  });

  test('CR03: guestVoteSchema rejects free text, invalid moods, bad emojis, and out-of-range energy', () => {
    assert.equal(guestVoteSchema.safeParse({ mood: 'calm', energy: 65, emoji: '🌊' }).success, true);
    assert.equal(guestVoteSchema.safeParse({ mood: 'calm', energy: 65, comment: 'free text!' }).success, false);
    assert.equal(guestVoteSchema.safeParse({ mood: 'angry', energy: 65 }).success, false);
    assert.equal(guestVoteSchema.safeParse({ mood: 'calm', energy: 120 }).success, false);
    assert.equal(guestVoteSchema.safeParse({ mood: 'calm', energy: 50, emoji: '💩' }).success, false);
    assert.equal(createClassRoomSchema.safeParse({ max_guests: 60 }).success, true);
    assert.equal(createClassRoomSchema.safeParse({ max_guests: 2 }).success, false);
  });

  test('CR04, CR05 & CR17: migration 31_class_rooms.sql defines PK, CHECK, ON DELETE CASCADE, blend view, and plan limits', () => {
    const sql = fs.readFileSync(path.join(ROOT, 'db', 'init', '31_class_rooms.sql'), 'utf8');
    assert.match(sql, /CREATE TABLE IF NOT EXISTS class_rooms/i);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS class_room_votes/i);
    assert.match(sql, /ON DELETE CASCADE/i);
    assert.match(sql, /PRIMARY KEY \(room_id, guest_id\)/i);
    assert.match(sql, /CREATE OR REPLACE VIEW v_class_room_blend/i);
    assert.match(sql, /class_rooms_per_day/i);
  });
});
