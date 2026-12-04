// Unified Sharing Inbox, Song Requests, Social Reports & Admin Word Filter (tasks A84-A85):
//   GET  /api/inbox?tab=all|requests|shares -> read inbox + unread count
//   PUT  /api/inbox/:id                     -> mark read or dismissed
//   POST /api/shares                        -> share song/playlist/journey with a friend (max 30/day, 140-char note)
//   POST /api/requests                      -> ask a friend for a mood-tagged song
//   POST /api/requests/:id/reply            -> reply to a song request with a song or playlist
//   POST /api/social/reports                -> report playlist/user/inbox item (3 reports auto-hide playlist)
//   GET/POST/DELETE /api/admin/word-filter  -> admin bilingual word-filter editor
import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from './db.js';
import { HttpError, audit, newId, wrap } from './util.js';
import { requireAdmin } from './auth.js';
import { areFriends, checkWordFilter, isBlockedPair } from './social-safety.js';

const MAX_DAILY_SHARES = 30;
const AUTO_HIDE_REPORT_THRESHOLD = 3;

export const inboxRouter = Router();
export const sharesRouter = Router();
export const songRequestsRouter = Router();
export const socialReportsRouter = Router();
export const wordFilterAdminRouter = Router();

inboxRouter.get('/', wrap(async (req, res) => {
  const me = req.user.id;
  const tab = String(req.query.tab || 'all').toLowerCase();
  const kinds = tab === 'requests'
    ? ['friend_request', 'song_request']
    : tab === 'shares'
      ? ['share', 'reply']
      : ['friend_request', 'share', 'song_request', 'reply'];

  const [items, [{ unread }]] = await Promise.all([
    query(
      `SELECT i.item_id, i.kind, i.payload, i.note, i.status, i.created_at,
              i.sender_id, p.handle AS sender_handle, COALESCE(p.display_name, u.username) AS sender_name
       FROM inbox_items i
       JOIN users u ON u.user_id = i.sender_id
       LEFT JOIN user_profile p ON p.user_id = u.user_id
       WHERE i.recipient_id = @u AND i.kind = ANY(@kinds) AND i.status <> 'dismissed'
       ORDER BY i.created_at DESC
       LIMIT 60`,
      { u: me, kinds }
    ),
    query(`SELECT count(*)::int AS unread FROM inbox_items WHERE recipient_id = @u AND status = 'unread'`, { u: me }),
  ]);

  res.json({ tab, unread_count: unread, items });
}));

const inboxUpdateSchema = z.object({ status: z.enum(['read', 'dismissed']) });

inboxRouter.put('/:id', wrap(async (req, res) => {
  const parsed = inboxUpdateSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'status must be read or dismissed');
  const rows = await query(
    `UPDATE inbox_items SET status = @st WHERE item_id = @id AND recipient_id = @u RETURNING item_id, status`,
    { st: parsed.data.status, id: req.params.id, u: req.user.id }
  );
  if (!rows.length) throw new HttpError(404, 'Inbox item not found');
  res.json({ ok: true, ...rows[0] });
}));

const shareSchema = z.object({
  recipient_id: z.string().trim().min(1).max(100),
  item_type: z.enum(['song', 'playlist', 'journey']),
  item_id: z.string().trim().min(1).max(100),
  note: z.string().trim().max(140, 'note must be 140 characters or fewer').optional().default(''),
});

sharesRouter.post('/', wrap(async (req, res) => {
  const parsed = shareSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const me = req.user.id;
  const { recipient_id, item_type, item_id, note } = parsed.data;

  if (await isBlockedPair(me, recipient_id)) throw new HttpError(403, 'Cannot share with this user');
  if (!(await areFriends(me, recipient_id))) throw new HttpError(403, 'You can only share with accepted friends');

  const badWord = await checkWordFilter(note);
  if (badWord) throw new HttpError(400, 'Your note contains a blocked word');

  const [{ n: today }] = await query(
    `SELECT count(*)::int AS n FROM inbox_items
     WHERE sender_id = @u AND kind = 'share' AND created_at >= now() - interval '24 hours'`,
    { u: me }
  );
  if (today >= MAX_DAILY_SHARES) throw new HttpError(429, `Daily share limit (${MAX_DAILY_SHARES}) reached`);

  const id = newId('inb');
  await query(
    `INSERT INTO inbox_items (item_id, recipient_id, sender_id, kind, payload, note, status, created_at)
     VALUES (@id, @rec, @snd, 'share', @pay::jsonb, @note, 'unread', now())`,
    { id, rec: recipient_id, snd: me, pay: JSON.stringify({ item_type, item_id }), note: note || null }
  );
  res.status(201).json({ item_id: id, kind: 'share' });
}));

const songReqSchema = z.object({
  recipient_id: z.string().trim().min(1).max(100),
  mood: z.enum(['happy', 'calm', 'sad', 'energetic', 'stressed']),
  note: z.string().trim().min(1).max(140),
});

songRequestsRouter.post('/', wrap(async (req, res) => {
  const parsed = songReqSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const me = req.user.id;
  const { recipient_id, mood, note } = parsed.data;

  if (await isBlockedPair(me, recipient_id)) throw new HttpError(403, 'Cannot message this user');
  if (!(await areFriends(me, recipient_id))) throw new HttpError(403, 'You can only send song requests to friends');

  const badWord = await checkWordFilter(note);
  if (badWord) throw new HttpError(400, 'Your request contains a blocked word');

  const id = newId('inb');
  await query(
    `INSERT INTO inbox_items (item_id, recipient_id, sender_id, kind, payload, note, status, created_at)
     VALUES (@id, @rec, @snd, 'song_request', @pay::jsonb, @note, 'unread', now())`,
    { id, rec: recipient_id, snd: me, pay: JSON.stringify({ mood }), note }
  );
  res.status(201).json({ item_id: id, kind: 'song_request', mood });
}));

const replySchema = z.object({
  item_type: z.enum(['song', 'playlist']),
  item_id: z.string().trim().min(1).max(100),
  note: z.string().trim().max(140).optional().default(''),
});

songRequestsRouter.post('/:id/reply', wrap(async (req, res) => {
  const parsed = replySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const me = req.user.id;
  const { item_type, item_id, note } = parsed.data;
  const badWord = await checkWordFilter(note);
  if (badWord) throw new HttpError(400, 'Your reply contains a blocked word');

  const out = await withTx(async (tx) => {
    const [orig] = await query(
      `SELECT item_id, sender_id FROM inbox_items
       WHERE item_id = @id AND recipient_id = @u AND kind = 'song_request'`,
      { id: req.params.id, u: me }, tx
    );
    if (!orig) throw new HttpError(404, 'Song request not found');

    await query(`UPDATE inbox_items SET status = 'answered' WHERE item_id = @id`, { id: orig.item_id }, tx);
    const replyId = newId('inb');
    await query(
      `INSERT INTO inbox_items (item_id, recipient_id, sender_id, kind, payload, note, status, created_at)
       VALUES (@id, @rec, @snd, 'reply', @pay::jsonb, @note, 'unread', now())`,
      {
        id: replyId,
        rec: orig.sender_id,
        snd: me,
        pay: JSON.stringify({ in_reply_to: orig.item_id, item_type, item_id }),
        note: note || null,
      },
      tx
    );
    return { reply_item_id: replyId, original_request_id: orig.item_id };
  });

  res.status(201).json(out);
}));

/* ------------------------------------------------------------ Social reports (3-report auto-hide) */
const socialReportSchema = z.object({
  target_type: z.enum(['playlist', 'user', 'inbox_item']),
  target_id: z.string().trim().min(1).max(100),
  reason: z.enum(['spam', 'harassment', 'inappropriate', 'impersonation', 'other']),
  note: z.string().trim().max(500).optional().default(''),
});

socialReportsRouter.post('/', wrap(async (req, res) => {
  const parsed = socialReportSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const { target_type, target_id, reason, note } = parsed.data;

  const out = await withTx(async (tx) => {
    const id = newId('srp');
    await query(
      `INSERT INTO social_reports (report_id, reporter_id, target_type, target_id, reason, note, status, created_at)
       VALUES (@id, @u, @tt, @tid, @r, @n, 'open', now())
       ON CONFLICT (reporter_id, target_type, target_id) DO UPDATE SET reason = EXCLUDED.reason, note = EXCLUDED.note`,
      { id, u: req.user.id, tt: target_type, tid: target_id, r: reason, n: note || null }, tx
    );

    let autoHidden = false;
    if (target_type === 'playlist') {
      const [{ n }] = await query(
        `SELECT count(*)::int AS n FROM social_reports WHERE target_type = 'playlist' AND target_id = @tid AND status = 'open'`,
        { tid: target_id }, tx
      );
      autoHidden = n >= AUTO_HIDE_REPORT_THRESHOLD;
      await query(
        `UPDATE playlists SET report_count = @n, is_hidden = (is_hidden OR @hide) WHERE playlist_id = @tid`,
        { n, hide: autoHidden, tid: target_id }, tx
      );
    }
    await audit(tx, req.user.id, 'social_reports', id, 'INSERT', null, { target_type, target_id, reason, autoHidden });
    return { report_id: id, auto_hidden: autoHidden };
  });

  res.status(201).json(out);
}));

/* ------------------------------------------------------------ Admin word filter */
wordFilterAdminRouter.get('/', requireAdmin, wrap(async (_req, res) => {
  const rows = await query('SELECT word, lang, created_at FROM word_filter ORDER BY word ASC');
  res.json({ count: rows.length, words: rows });
}));

const wordSchema = z.object({
  word: z.string().trim().min(2).max(50).transform((s) => s.toLowerCase()),
  lang: z.enum(['en', 'ur']).optional().default('en'),
});

wordFilterAdminRouter.post('/', requireAdmin, wrap(async (req, res) => {
  const parsed = wordSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'word (2-50 chars) and lang (en|ur) required');
  await query(
    `INSERT INTO word_filter (word, lang, added_by, created_at) VALUES (@w, @l, @u, now()) ON CONFLICT (word) DO NOTHING`,
    { w: parsed.data.word, l: parsed.data.lang, u: req.user.id }
  );
  res.status(201).json({ ok: true, word: parsed.data.word, lang: parsed.data.lang });
}));

wordFilterAdminRouter.delete('/:word', requireAdmin, wrap(async (req, res) => {
  await query('DELETE FROM word_filter WHERE word = @w', { w: String(req.params.word || '').toLowerCase() });
  res.json({ ok: true, removed: String(req.params.word || '').toLowerCase() });
}));
