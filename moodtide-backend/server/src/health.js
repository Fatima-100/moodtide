// A45: health checks for Render and the uptime monitor.
//   GET /api/health/live   the server process answers (no database). Render's Health Check Path.
//   GET /api/health        the server AND the database. The uptime monitor watches this one.
// Neon's free plan sleeps after 5 idle minutes and has limited compute hours each month, so a monitor that
// queried the database every 5 minutes would keep it awake and use them up. In production a SUCCESSFUL database
// check is therefore reused for 30 minutes (HEALTH_DB_CACHE_SECONDS). A failure is never reused, and when any
// request finds the database down the stored success is dropped, so the next check looks again.
import { query } from './db.js';

export function createHealthCheck({ ping, cacheMs = 0, timeoutMs = 5000, now = Date.now }) {
  let okAt = null;      // time of the last successful check
  let running = null;   // checks that arrive together share one query

  const probe = async () => {
    let timer;
    const tooSlow = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer in ${timeoutMs} ms`)), timeoutMs); });
    try {
      await Promise.race([ping(), tooSlow]);
      okAt = now();
      return { ok: true, checkedAt: okAt };
    } catch (error) {
      okAt = null;
      return { ok: false, checkedAt: now(), error };
    } finally {
      clearTimeout(timer);
    }
  };

  return {
    check() {
      if (okAt !== null && now() - okAt < cacheMs) return Promise.resolve({ ok: true, checkedAt: okAt });
      running ??= probe().finally(() => { running = null; });
      return running;
    },
    forget() { okAt = null; },
  };
}

const seconds = Number(process.env.HEALTH_DB_CACHE_SECONDS ?? (process.env.NODE_ENV === 'production' ? 1800 : 0));
export const dbHealth = createHealthCheck({
  ping: () => query('SELECT 1 AS ok'),
  cacheMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0,
});
