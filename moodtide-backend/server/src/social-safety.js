// Shared Social Safety & Moderation Helpers (tasks A82-A85).
import crypto from 'node:crypto';
import { query } from './db.js';

/** Pure word-filter check (whole-word / substring case-insensitive match). */
export function findBlockedWord(text, blockedWords = []) {
  if (!text || typeof text !== 'string') return null;
  const lower = text.toLowerCase();
  for (const raw of blockedWords) {
    const w = String(raw || '').trim().toLowerCase();
    if (w && lower.includes(w)) return w;
  }
  return null;
}

/** Pure URL-safe slug generator for public playlists. */
export function makePlaylistSlug(name, suffix = null) {
  const base = String(name || 'playlist')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36) || 'playlist';
  const rand = suffix || crypto.randomBytes(3).toString('hex');
  return `${base}-${rand}`;
}

/** Pure 14-day Discover ranking score. */
export function discoverScore({ likes14d = 0, copies14d = 0, ageDays = 0 }) {
  return +((likes14d + 2 * copies14d) / Math.pow(Math.max(0, ageDays) + 2, 1.3)).toFixed(4);
}

/** Checks DB word_filter table against text; returns matched word or null. */
export async function checkWordFilter(text, tx = null) {
  if (!text || !String(text).trim()) return null;
  const rows = await query('SELECT word FROM word_filter', {}, tx);
  return findBlockedWord(text, rows.map((r) => r.word));
}

export async function isBlockedPair(userA, userB, tx = null) {
  const rows = await query(
    `SELECT 1 FROM user_blocks
     WHERE (blocker_id = @a AND blocked_id = @b) OR (blocker_id = @b AND blocked_id = @a)
     LIMIT 1`,
    { a: userA, b: userB }, tx
  );
  return rows.length > 0;
}

export async function areFriends(userA, userB, tx = null) {
  const rows = await query(
    `SELECT 1 FROM friendships
     WHERE status = 'accepted'
       AND LEAST(requester_id, addressee_id) = LEAST(@a, @b)
       AND GREATEST(requester_id, addressee_id) = GREATEST(@a, @b)
     LIMIT 1`,
    { a: userA, b: userB }, tx
  );
  return rows.length > 0;
}
