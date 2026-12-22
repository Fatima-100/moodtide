import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { app } from '../src/app.js';
import { checkinSchema } from '../src/schemas.js';
import { normalizeCheckinEnergy } from '../src/routes.js';
import { profilePatchSchema } from '../src/profile.js';

const ROOT = path.resolve(process.cwd(), '..', '..');

describe('Face Mood DJ (Member A: FM03, FM04, FM15, FM16, FM18)', () => {
  test('FM04: Express app and docker/nginx.conf set Permissions-Policy camera=(self)', async () => {
    const res = await request(app).get('/api/health/live');
    assert.equal(res.status, 200);
    assert.match(String(res.headers['permissions-policy'] || ''), /camera=\(self\)/);

    const nginxConf = fs.readFileSync(path.join(ROOT, 'docker', 'nginx.conf'), 'utf8');
    assert.match(nginxConf, /Permissions-Policy\s+"[^"]*camera=\(self\)/);
  });

  test('FM15: checkinSchema allows only 5 moods, energy 0-100, valid source, and rejects any media fields', () => {
    assert.equal(checkinSchema.safeParse({ mood: 'calm', energy: 78, source: 'camera' }).success, true);
    assert.equal(checkinSchema.safeParse({ mood: 'happy', energy: 4, source: 'manual' }).success, true);
    assert.equal(checkinSchema.safeParse({ mood: 'stressed', energy: 0, source: 'voice' }).success, true);
    assert.equal(checkinSchema.safeParse({ mood: 'energetic', energy: 100, source: 'camera' }).success, true);

    // Bad values rejected
    assert.equal(checkinSchema.safeParse({ mood: 'depressed', energy: 50, source: 'camera' }).success, false);
    assert.equal(checkinSchema.safeParse({ mood: 'calm', energy: -1, source: 'camera' }).success, false);
    assert.equal(checkinSchema.safeParse({ mood: 'calm', energy: 101, source: 'camera' }).success, false);
    assert.equal(checkinSchema.safeParse({ mood: 'calm', energy: 50, source: 'webcam_raw' }).success, false);

    // Media / image / video fields strictly rejected (FM01 / FM15 / FM18)
    assert.equal(
      checkinSchema.safeParse({ mood: 'calm', energy: 60, source: 'camera', image: 'data:image/png;base64,AAA' }).success,
      false
    );
    assert.equal(
      checkinSchema.safeParse({ mood: 'calm', energy: 60, source: 'camera', frame: [1, 2, 3] }).success,
      false
    );
    assert.equal(
      checkinSchema.safeParse({ mood: 'calm', energy: 60, source: 'camera', video: 'blob:xyz' }).success,
      false
    );
  });

  test('FM15: normalizeCheckinEnergy maps legacy 1-5 and 0-100 scales cleanly into 1-5', () => {
    assert.equal(normalizeCheckinEnergy(undefined), 3);
    assert.equal(normalizeCheckinEnergy(1), 1);
    assert.equal(normalizeCheckinEnergy(5), 5);
    assert.equal(normalizeCheckinEnergy(0), 1);
    assert.equal(normalizeCheckinEnergy(50), 3);
    assert.equal(normalizeCheckinEnergy(100), 5);
    assert.throws(() => normalizeCheckinEnergy(-5));
    assert.throws(() => normalizeCheckinEnergy(120));
  });

  test('FM03: profilePatchSchema accepts camera_mood_notice_accepted boolean', () => {
    assert.equal(profilePatchSchema.safeParse({ camera_mood_notice_accepted: true }).success, true);
    assert.equal(profilePatchSchema.safeParse({ camera_mood_notice_accepted: 'yes' }).success, false);
  });

  test('FM15 & FM16: migration 30_face_source.sql is idempotent, enforces source CHECK, and holds zero media columns', () => {
    const sql = fs.readFileSync(path.join(ROOT, 'db', 'init', '30_face_source.sql'), 'utf8');
    assert.match(sql, /ADD COLUMN IF NOT EXISTS source/i);
    assert.match(sql, /CHECK\s*\(\s*source\s+IN\s*\('manual',\s*'conversation',\s*'voice',\s*'camera'\)\s*\)/i);
    assert.match(sql, /camera_mood_notice_accepted/i);
    // No image/video/photo/frame/blob columns anywhere in executable SQL
    const sqlNoComments = sql.replace(/--.*$/gm, '');
    assert.doesNotMatch(sqlNoComments, /\b(image|photo|video|frame|blob|bytea|base64)\b/i);

    // Export uses to_jsonb(t) on every user_id table (including mood_checkins.source) and delete removes users
    const privacySrc = fs.readFileSync(path.join(process.cwd(), 'src', 'privacy-data.js'), 'utf8');
    assert.match(privacySrc, /to_jsonb\(t\)/);
    assert.match(privacySrc, /DELETE FROM users WHERE user_id=@u/);
  });
});
