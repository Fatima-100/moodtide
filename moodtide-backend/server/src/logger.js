// A45: logs as one JSON object per line, so they can be searched in Render's log viewer.
// A request line holds ONLY: req_id, time, method, path (without the query string), status, milliseconds and user id.
// Headers (tokens, cookies, CSRF), bodies (passwords, card data), query strings (search text) and IP addresses are never read.
import crypto from 'node:crypto';

/** Hides credentials, cookies, CSRF tokens, API keys, and PII if they ever appear in a path or error message. */
export function redact(text) {
  return String(text)
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[token]')
    .replace(/Bearer\s+[^\s"']+/gi, 'Bearer [token]')
    .replace(/((?:__Host-)?moodtide_(?:session|csrf))=[^;\s"']+/gi, '$1=[redacted]')
    .replace(/(x-csrf-token|set-cookie|cookie)(\s*[:=]\s*)[^\s,"']+/gi, '$1$2[redacted]')
    .replace(/([?&]token=)[^&\s"']+/gi, '$1[redacted]')
    .replace(/\b(AIza[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z_-]{16,}|re_[0-9A-Za-z_-]{16,})\b/g, '[api-key]')
    .replace(/postgres(ql)?:\/\/[^\s"']+/gi, '[connection string]')
    .replace(/\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}/g, '[hash]')
    .replace(/[^\s/"'()=<>]+(@|%40)[^\s/"'()=<>]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\b\d(?:[ -]?\d){12,18}\b/g, '[number]');
}

const quiet = () => process.env.LOG_REQUESTS === 'false'
  || ((process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT)) && process.env.LOG_REQUESTS !== 'true');

export const requestLogger = ({ write = (line) => process.stdout.write(line + '\n'), enabled = !quiet() } = {}) =>
  (req, res, next) => {
    const incomingId = String(req.headers['x-request-id'] || '').trim();
    const requestId = /^[A-Za-z0-9_-]{8,64}$/.test(incomingId) ? incomingId : crypto.randomUUID();
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    if (!enabled) return next();
    const started = process.hrtime.bigint();
    const path = redact(req.originalUrl.split('?')[0]).slice(0, 200);
    // 'close' fires once for every request, also when the caller gave up before the answer was sent
    res.once('close', () => {
      const line = {
        time: new Date().toISOString(),
        req_id: requestId,
        method: req.method,
        path,
        status: res.statusCode,
        ms: Math.round(Number(process.hrtime.bigint() - started) / 1e6),
        user_id: req.user?.id ?? null,
      };
      if (!res.writableFinished) line.aborted = true;
      write(JSON.stringify(line));
    });
    next();
  };

/** One JSON line for an unexpected error. Only the message, code and stack: database errors also carry row values. */
export function errorLine(err, req) {
  return JSON.stringify({
    time: new Date().toISOString(),
    req_id: req?.requestId,
    level: 'error',
    method: req?.method,
    path: req ? redact(req.originalUrl.split('?')[0]).slice(0, 200) : undefined,
    code: err?.code,
    message: redact(err?.message ?? err).slice(0, 500),
    stack: String(err?.stack ?? '').split('\n').filter((l) => /^\s+at /.test(l)).slice(0, 8).map((l) => l.trim()),
  });
}
