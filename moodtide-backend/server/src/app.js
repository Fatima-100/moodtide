import { assessmentRouter } from './support-routing.js';
import { chatRouter } from './support-chat.js';
import { centralAiRouter } from './central-ai.js';
import { classRoomsRouter } from './class-rooms.js';
// The Express app, without starting a server. index.js starts it; the tests (supertest) import it.
import { config, getFeatureFlags } from './config.js';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { authRouter, requireAuth } from './auth.js';
import { csrfProtection } from './csrf.js';
import { api, admin } from './routes.js';
import { dbHealth } from './health.js';
import { requestLogger, errorLine } from './logger.js';
import { authLimiter, apiLimiter, roomLimiter, classRoomLimiter } from './ratelimit.js';
import { onboardingRouter } from './onboarding.js';
import { profileRouter } from './profile.js';
import { homeRouter } from './home.js';
import { shelvesRouter, tasteFeedbackRouter } from './shelves.js';
import { historyRouter } from './history.js';
import { contextRouter } from './context-detector.js';
import { prayerRouter } from './prayer.js';
import { nextBrainRouter } from './next-brain.js';
import { intentRouter } from './intent.js';
import { exploreRouter } from './adaptive-explore.js';
import { profileStatsRouter, journalRouter } from './profile-stats.js';
import { moodConversationRouter } from './mood-conversation.js';
import { promptPlaylistRouter, voiceCheckinRouter } from './prompt-playlist.js';
import { wellbeingRouter } from './wellbeing.js';
import { programsRouter } from './programs.js';
import { privacyRouter } from './privacy.js';
import { usersSocialRouter, friendsRouter, blocksRouter } from './friends.js';
import { inboxRouter, sharesRouter, songRequestsRouter, socialReportsRouter, socialReportsAdminRouter, wordFilterAdminRouter } from './inbox.js';
import { playlistSocialRouter, publicPlaylistsRouter } from './public-playlists.js';
import { collabRouter, buddiesRouter, roomsRouter } from './collab-rooms.js';
import { adminPhase2Router } from './admin-phase2.js';
import { creatorRouter } from './creator.js';
import { languageProfileRouter } from './phase3-language.js';
import { feedRouter } from './phase3-feed.js';
import { habitsRouter } from './phase3-habits.js';
import { wellbeingSignalRouter } from './phase3-wellbeing-signal.js';
import { isDbDown } from './dberrors.js';
import { docsRouter } from './docs.js';
export const app = express();
// Behind a trusted hosting proxy (Render, Nginx, etc.) forward hops determine real client IP for rate limiting (SEC-02/SEC-14).
app.set('trust proxy', config.trustProxyHops);

app.use(requestLogger()); // A45/SEC-20: first, assigns req_id & logs refused requests (400, 413, 429) without secrets

app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  frameguard: { action: 'deny' },
  hsts: config.isProduction ? { maxAge: 31536000 } : false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
}));
app.use((_req, res, next) => {
  // FM04: Restrict camera/microphone permissions strictly to same-origin MoodTide
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  next();
});
// SEC-14: Exact origin allowlist with credentialed CORS only for configured frontend origins (never wildcard '*').
app.use(cors({
  origin(origin, cb) {
    if (!origin || config.clientOrigins.includes(origin)) return cb(null, true);
    return cb(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-MoodTide-Client', 'If-None-Match'],
}));
app.use(express.json({ limit: '100kb' }));                                   // refuse huge request bodies

// SEC-23: Prevent browser/proxy caching of sensitive personal, auth, wellbeing, and admin responses.
app.use((req, res, next) => {
  if (/^\/api\/(auth|profile|privacy|me|wellbeing|support|admin|inbox|journal|history)\b/.test(req.path)) {
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
});

// A45: health checks come before the rate limiter, so the uptime monitor is never answered 429
app.get('/api/health/live', (_req, res) => res.set('Cache-Control', 'no-store').json({ ok: true }));
app.get('/api/features', (_req, res) => res.set('Cache-Control', 'no-store').json(getFeatureFlags()));
app.get('/api/health', async (_req, res) => {
  const h = await dbHealth.check();
  res.set('Cache-Control', 'no-store');
  if (h.ok) return res.json({ ok: true, db: 'connected', checked_at: new Date(h.checkedAt).toISOString() });
  // 503, so an uptime monitor sees an outage (A43/A45)
  res.status(503).json({ ok: false, db: config.isProduction ? 'unreachable' : h.error.message });
});

app.use('/docs', docsRouter); // A46: API documentation (public, outside the /api rate limit)

// A30: Global rate limiting (300 req / 15 min per IP) on /api routes
app.use('/api', apiLimiter);

// SEC-07: Enforce CSRF token + Origin verification on state-changing browser cookie requests
app.use('/api', csrfProtection);

// A30/A54/SEC-09: Auth rate limiting (10 attempts / 15 min per IP) on login, register, password reset, and MFA verify
app.use('/api/auth/register', authLimiter);
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/forgot-password', authLimiter);
app.use('/api/auth/reset-password', authLimiter);
app.use('/api/auth/mfa/verify', authLimiter);
app.use('/api/auth', authRouter);
app.use('/api/admin', requireAuth, admin);
app.use('/api/onboarding', requireAuth, onboardingRouter);
app.use('/api/profile', requireAuth, profileRouter);
app.use('/api/profile', requireAuth, profileStatsRouter);
app.use('/api/journal', requireAuth, journalRouter);
app.use('/api/home', requireAuth, homeRouter);
app.use('/api/browse', requireAuth, shelvesRouter);
app.use('/api/feedback', requireAuth, tasteFeedbackRouter);
app.use('/api/history', requireAuth, historyRouter);
app.use('/api/context', requireAuth, contextRouter);
app.use('/api/context', requireAuth, prayerRouter);
app.use('/api/next', requireAuth, nextBrainRouter);
app.use('/api/intent', requireAuth, intentRouter);
app.use('/api/explore', requireAuth, exploreRouter);
app.use('/api/mood/conversation', requireAuth, moodConversationRouter);
app.use('/api/mood', requireAuth, voiceCheckinRouter);
app.use('/api/playlists', requireAuth, promptPlaylistRouter);
app.use('/api/wellbeing', requireAuth, assessmentRouter, wellbeingRouter);
app.use('/api/support', requireAuth, chatRouter);
app.use('/api/ai', requireAuth, centralAiRouter);
app.use('/api/wellbeing', requireAuth, wellbeingSignalRouter);
app.use('/api/feed', requireAuth, feedRouter);
app.use('/api/me', requireAuth, languageProfileRouter);
app.use('/api/me', requireAuth, habitsRouter);
app.use('/api/programs', requireAuth, programsRouter);
app.use('/api/privacy', requireAuth, privacyRouter);
app.use('/api/playlists', requireAuth, playlistSocialRouter);
app.use('/api/playlists', requireAuth, collabRouter);
app.use('/api/public/playlists', publicPlaylistsRouter);
app.use('/api/users', requireAuth, usersSocialRouter);
app.use('/api/friends', requireAuth, friendsRouter);
app.use('/api/blocks', requireAuth, blocksRouter);
app.use('/api/inbox', requireAuth, inboxRouter);
app.use('/api/shares', requireAuth, sharesRouter);
app.use('/api/requests', requireAuth, songRequestsRouter);
app.use('/api/social/reports', requireAuth, socialReportsRouter);
app.use('/api/admin/social-reports', requireAuth, socialReportsAdminRouter);
app.use('/api/admin/word-filter', requireAuth, wordFilterAdminRouter);
app.use('/api/admin', requireAuth, adminPhase2Router);
app.use('/api/buddies', requireAuth, buddiesRouter);
app.use('/api/rooms', roomLimiter, requireAuth, roomsRouter);
app.use('/api/class-rooms', classRoomLimiter, classRoomsRouter);
app.use('/api/creator', requireAuth, creatorRouter);
app.use('/api', api);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// PostgreSQL error codes -> friendly HTTP errors (details are shown only outside production)
app.use((err, req, res, _next) => {
  const detail = config.isProduction ? undefined : err.message;
  // A43: the database is stopped, restarting or unreachable: a clean 503 and one short log line, not a 500 with a stack trace
  if (isDbDown(err)) {
    dbHealth.forget(); // A45: the next health check asks the database again
    console.error(`[database] unavailable: ${err.code || err.message}`);
    res.set('Retry-After', '5');
    return res.status(503).json({ error: 'The service is temporarily unavailable. Please try again in a moment.', code: 'DB_UNAVAILABLE' });
  }
  if (err.code === 'LIMIT_REACHED') return res.status(err.status).json(err.body); // A25: 402 { error, code, metric, limit, used }
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request body too large' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Request body is not valid JSON' });
  if (err.code === '23505') return res.status(409).json({ error: 'Already exists (unique/primary key violation)', detail });
  if (err.code === '23503') return res.status(400).json({ error: 'Constraint violation (foreign key)', detail });
  if (err.code === '23514' || err.code === '23502') return res.status(400).json({ error: 'Constraint violation (CHECK or NOT NULL)', detail });
  if (err.code === '22P02') return res.status(400).json({ error: 'Invalid input format', detail });
  const status = err.status || 500;
  if (status === 500) console.error(errorLine(err, req));
  res.status(status).json({
    error: status === 500 && config.isProduction ? 'Server error' : (err.message || 'Server error'),
    ...(err.code ? { code: err.code } : {}),
  });
});
