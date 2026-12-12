import { query } from './db.js';

/** History is user-visible storage; learning requires explicit opt-in as well. */
export async function learningPolicy(userId, tx = null) {
  const [profile] = await query(
    `SELECT history_paused, habit_learning_enabled FROM user_profile WHERE user_id = @u${tx ? ' FOR SHARE' : ''}`,
    { u: userId }, tx);
  return {
    history: !profile?.history_paused,
    learning: !profile?.history_paused && profile?.habit_learning_enabled === true,
  };
}
