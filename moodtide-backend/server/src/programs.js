// 7-Day Goal Programs API (task A80 — Premium SaaS perk):
//   GET  /api/programs                  -> list programs + user's enrollment & progress
//   POST /api/programs/:id/enroll       -> enroll (Free gets preview programs; Premium gets all)
//   POST /api/programs/:id/complete-day -> mark a day complete (enforces Premium beyond free_preview_days)
import { Router } from 'express';
import { z } from 'zod';
import { query } from './db.js';
import { HttpError, wrap } from './util.js';
import { IN_FORCE, LimitError, PREMIUM_PLAN_ID } from './plans.js';

async function isPremiumUser(userId) {
  const [row] = await query(
    `SELECT s.plan_id FROM subscriptions s
     WHERE s.user_id = @u AND ${IN_FORCE}
     ORDER BY s.started_at DESC LIMIT 1`,
    { u: userId }
  );
  return row?.plan_id === PREMIUM_PLAN_ID;
}

const completeDaySchema = z.object({
  day: z.number().int().min(1).max(30),
});

export const programsRouter = Router();

programsRouter.get('/', wrap(async (req, res) => {
  const userId = req.user.id;
  const [programs, progressRows, premium] = await Promise.all([
    query('SELECT * FROM goal_programs ORDER BY free_preview_days DESC, program_id ASC'),
    query('SELECT * FROM user_program_progress WHERE user_id = @u', { u: userId }),
    isPremiumUser(userId),
  ]);

  const byId = new Map(progressRows.map((p) => [p.program_id, p]));
  res.json({
    has_premium: premium,
    programs: programs.map((p) => {
      const prog = byId.get(p.program_id);
      return {
        ...p,
        enrolled: !!prog,
        current_day: prog?.current_day ?? 0,
        completed_days: prog?.completed_days ?? [],
        completed_at: prog?.completed_at ?? null,
      };
    }),
  });
}));

programsRouter.post('/:id/enroll', wrap(async (req, res) => {
  const userId = req.user.id;
  const [program] = await query('SELECT * FROM goal_programs WHERE program_id = @id', { id: req.params.id });
  if (!program) throw new HttpError(404, 'Program not found');

  const premium = await isPremiumUser(userId);
  if (program.is_premium && program.free_preview_days === 0 && !premium) {
    throw new LimitError('goal_programs', 0, 0);
  }

  const [row] = await query(
    `INSERT INTO user_program_progress (user_id, program_id, current_day, completed_days, started_at, updated_at)
     VALUES (@u, @p, 1, '{}', now(), now())
     ON CONFLICT (user_id, program_id) DO UPDATE SET updated_at = now()
     RETURNING *`,
    { u: userId, p: program.program_id }
  );

  res.status(201).json({ ok: true, program_id: program.program_id, progress: row });
}));

programsRouter.post('/:id/complete-day', wrap(async (req, res) => {
  const parsed = completeDaySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  const userId = req.user.id;
  const { day } = parsed.data;

  const [program] = await query('SELECT * FROM goal_programs WHERE program_id = @id', { id: req.params.id });
  if (!program) throw new HttpError(404, 'Program not found');
  if (day > program.days_count) throw new HttpError(400, `day must be between 1 and ${program.days_count}`);

  const premium = await isPremiumUser(userId);
  if (program.is_premium && day > program.free_preview_days && !premium) {
    throw new LimitError('goal_programs', program.free_preview_days, program.free_preview_days);
  }

  const [existing] = await query(
    'SELECT * FROM user_program_progress WHERE user_id = @u AND program_id = @p',
    { u: userId, p: program.program_id }
  );
  if (!existing) throw new HttpError(400, 'Please enroll in this program first');

  const completed = [...new Set([...(existing.completed_days || []), day])].sort((a, b) => a - b);
  const finished = completed.length >= program.days_count;
  const nextDay = Math.min(program.days_count, Math.max(existing.current_day, day + 1));

  const [updated] = await query(
    `UPDATE user_program_progress
     SET completed_days = @cd,
         current_day = @cur,
         completed_at = CASE WHEN @fin THEN COALESCE(completed_at, now()) ELSE completed_at END,
         updated_at = now()
     WHERE user_id = @u AND program_id = @p
     RETURNING *`,
    { cd: completed, cur: nextDay, fin: finished, u: userId, p: program.program_id }
  );

  res.json({ ok: true, finished, progress: updated });
}));
