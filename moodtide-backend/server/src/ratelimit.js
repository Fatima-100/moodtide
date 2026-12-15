/* A30: Rate limiters using express-rate-limit.
   Location: moodtide-backend/server/src/ratelimit.js */
import rateLimit from 'express-rate-limit';

// Detect whether we are running tests (NODE_ENV === 'test' or node --test runner).
// Avoid scanning script file paths (process.argv) so production deploy paths containing "test" never bypass limits.
export function isTestRuntime(env = process.env, execArgv = process.execArgv) {
  return (
    env.NODE_ENV === 'test' ||
    Boolean(env.NODE_TEST_CONTEXT) ||
    (Array.isArray(execArgv) && execArgv.includes('--test'))
  );
}
const isTest = isTestRuntime();

// A43: for load tests only. One computer sending 50 users' traffic looks like one IP, so the limits would block
// the test at once. Set RATE_LIMIT_DISABLED=true on the server for the length of the test, then REMOVE it.
// It is never set in .env.example, and the server logs a warning at start-up while it is on.
const loadTestMode = process.env.RATE_LIMIT_DISABLED === 'true';
if (loadTestMode) console.warn('[rate limit] DISABLED by RATE_LIMIT_DISABLED=true (load test mode). Remove it when the test is over.');

/**
 * Auth rate limiter: 10 attempts per 15 minutes per IP on login and register.
 * Returns 429 Too Many Requests with readable JSON.
 */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 10,                 // 10 attempts per window
  standardHeaders: true,     // Return standard RateLimit-* headers
  legacyHeaders: false,      // Disable X-RateLimit-* headers
  skip: () => isTest || loadTestMode,
  message: {
    error: 'Too many authentication attempts from this IP, please try again after 15 minutes.',
    code: 'RATE_LIMIT_EXCEEDED',
  },
  validate: { trustProxy: false },
});

/**
 * Global API rate limiter: 300 requests per 15 minutes per IP overall.
 * Returns 429 Too Many Requests with readable JSON.
 */
export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 300,                // 300 requests per window
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => isTest || loadTestMode || req.path.startsWith('/rooms') || req.path.startsWith('/class-rooms'),
  message: {
    error: 'Too many requests from this IP, please try again after 15 minutes.',
    code: 'RATE_LIMIT_EXCEEDED',
  },
  validate: { trustProxy: false },
});

/**
 * F09: Dedicated higher-ceiling limiter for active Listening Room polling/sync
 * so rooms remain open smoothly for 30+ minutes without hitting the general API cap.
 */
export const roomLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 1200,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => isTest || loadTestMode,
  message: {
    error: 'Room sync rate limit reached — retrying momentarily.',
    code: 'RATE_LIMIT_EXCEEDED',
  },
  validate: { trustProxy: false },
});

/**
 * N01/N02: Dedicated search & auto-import limiter (per user when signed in, else per IP).
 */
export const searchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user?.id ? `u:${req.user.id}` : `ip:${req.ip || 'unknown'}`),
  skip: () => isTest || loadTestMode,
  message: {
    error: 'Too many search requests. Please wait a few minutes and try again.',
    code: 'SEARCH_RATE_LIMIT_EXCEEDED',
  },
  validate: { trustProxy: false, keyGeneratorIpFallback: false },
});

/**
 * FM15: Per-account mood check-in rate limit (12 check-ins per minute)
 * to prevent automated flooding from Live DJ or scripted requests.
 */
export const checkinLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  limit: 12,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user?.id ? `u:${req.user.id}` : `ip:${req.ip || 'unknown'}`),
  skip: () => isTest || loadTestMode,
  message: {
    error: 'Too many mood check-ins. Please wait a moment before checking in again.',
    code: 'CHECKIN_RATE_LIMIT_EXCEEDED',
  },
  validate: { trustProxy: false, keyGeneratorIpFallback: false },
});

/**
 * CR09: High-ceiling limiter for Class Mood Room live updates & voting
 * so 60 phones on shared classroom Wi-Fi never hit the 300/15m general API cap.
 */
export const classRoomLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 6000,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => isTest || loadTestMode,
  message: {
    error: 'Class room traffic limit reached — retrying momentarily.',
    code: 'CLASS_ROOM_RATE_LIMIT_EXCEEDED',
  },
  validate: { trustProxy: false },
});
