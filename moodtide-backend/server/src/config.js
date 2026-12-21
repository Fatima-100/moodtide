/**
 * MoodTide configuration (A9, SEC-05, SEC-06, SEC-14).
 * Reads .env, validates required and production-safety settings, and refuses to start
 * with a clear message if anything critical is missing or unsafe.
 */
import 'dotenv/config';

const WEAK = /change-?me|paste-a|dev-secret|your-secret|example|password/i;
const VALID_SAMESITE = new Set(['lax', 'strict', 'none']);

/**
 * Pure validator (exported so automated tests can verify production startup refusals).
 */
export function validateConfig(env = process.env) {
  const problems = [];
  const isProduction = env.NODE_ENV === 'production';

  // ---- JWT / session signing secret: required, >= 32 chars, not a placeholder
  const jwtSecret = env.JWT_SECRET || '';
  if (!jwtSecret) {
    problems.push(`JWT_SECRET is missing. Create one with:  node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"  and put it in .env`);
  } else if (jwtSecret.length < 32) {
    problems.push(`JWT_SECRET is too short (${jwtSecret.length} characters, at least 32 are needed).`);
  } else if (WEAK.test(jwtSecret)) {
    problems.push('JWT_SECRET looks like a placeholder. Replace it with a random value.');
  }

  // ---- Database: a connection string, or the separate DB_* values
  if (!env.DATABASE_URL && !(env.DB_USER && env.DB_PASSWORD)) {
    problems.push('Database settings are missing. Set DATABASE_URL, or DB_USER and DB_PASSWORD (with DB_SERVER, DB_PORT, DB_NAME).');
  }
  if (isProduction && env.DB_SSL_ALLOW_INSECURE === 'true') {
    problems.push('DB_SSL_ALLOW_INSECURE=true is forbidden in production (SEC-04).');
  }

  // ---- CORS origins: exact addresses, comma separated, no trailing slash, no wildcard
  let clientOrigins = (env.CLIENT_ORIGIN || '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  if (clientOrigins.length === 0) {
    if (isProduction) problems.push('CLIENT_ORIGIN is missing (the HTTPS address of your website, e.g. https://moodtide.netlify.app).');
    else clientOrigins = ['http://localhost:5173'];
  }
  for (const o of clientOrigins) {
    if (o === '*') {
      problems.push('CLIENT_ORIGIN must not contain wildcard "*" (SEC-14).');
      continue;
    }
    try {
      const parsed = new URL(o);
      if (!/^https?:$/.test(parsed.protocol)) throw new Error();
      if (isProduction && parsed.protocol !== 'https:') {
        problems.push(`CLIENT_ORIGIN must use https:// in production (got "${o}").`);
      }
    } catch {
      problems.push(`CLIENT_ORIGIN has an invalid address: "${o}" (use for example http://localhost:5173).`);
    }
  }

  // ---- Rate limit & security kill-switches refused in production (SEC-14, SEC-15)
  if (isProduction && env.RATE_LIMIT_DISABLED === 'true') {
    problems.push('RATE_LIMIT_DISABLED=true is forbidden in production (SEC-14/SEC-15).');
  }

  // ---- Cookie attributes (SEC-06)
  const rawSameSite = String(env.COOKIE_SAMESITE || 'lax').trim().toLowerCase();
  if (!VALID_SAMESITE.has(rawSameSite)) {
    problems.push(`COOKIE_SAMESITE must be lax, strict, or none (got "${env.COOKIE_SAMESITE}").`);
  }
  const cookieSecure = isProduction ? true : env.COOKIE_SECURE === 'true';
  if (isProduction && env.COOKIE_SECURE === 'false') {
    problems.push('COOKIE_SECURE=false is forbidden in production (SEC-06).');
  }
  if (rawSameSite === 'none' && !cookieSecure) {
    problems.push('COOKIE_SAMESITE=none requires COOKIE_SECURE=true / HTTPS (SEC-06).');
  }

  // ---- Port
  const port = Number(env.PORT || 4000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    problems.push(`PORT must be a number between 1 and 65535 (got "${env.PORT}").`);
  }

  const cookie = {
    // SEC-06: __Host- prefix enforces Secure, Path=/, and no Domain attribute in production
    sessionName: cookieSecure ? '__Host-moodtide_session' : 'moodtide_session',
    csrfName: cookieSecure ? '__Host-moodtide_csrf' : 'moodtide_csrf',
    secure: cookieSecure,
    sameSite: rawSameSite,
    path: '/',
  };

  return {
    problems,
    port,
    clientOrigins,
    jwtSecret,
    isProduction,
    cookie,
    trustProxyHops: env.TRUST_PROXY_HOPS !== undefined ? Number(env.TRUST_PROXY_HOPS) : (isProduction ? 1 : 0),
  };
}

const validated = validateConfig(process.env);
if (validated.problems.length) {
  console.error('\nMoodTide cannot start. Fix these in moodtide-backend/server/.env:\n');
  for (const p of validated.problems) console.error(`  - ${p}`);
  console.error('\nSee .env.example for the full list of settings.\n');
  process.exit(1);
}

/** BF01: Feature flags default to OFF (false) until explicitly enabled via env vars. */
export function isFeatureEnabled(name) {
  return process.env[name] === 'true';
}

export function getFeatureFlags() {
  return {
    face_mood_dj: isFeatureEnabled('FEATURE_FACE_MOOD_DJ'),
    class_mood_room: isFeatureEnabled('FEATURE_CLASS_MOOD_ROOM'),
  };
}

export const config = {
  port: validated.port,
  clientOrigins: validated.clientOrigins,
  jwtSecret: validated.jwtSecret,
  isProduction: validated.isProduction,
  cookie: validated.cookie,
  trustProxyHops: validated.trustProxyHops,
  features: getFeatureFlags(),
};
