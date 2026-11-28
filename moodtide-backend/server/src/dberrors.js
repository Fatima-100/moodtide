// A43: is this error "the database cannot be reached right now" (as opposed to a bug or a bad query)?
// Used by the error handler in app.js to answer 503 instead of 500.

// Node network codes, and PostgreSQL codes for: admin shutdown, crash shutdown, cannot connect now,
// connection exception (class 08), too many connections.
const DOWN_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE',
  '57P01', '57P02', '57P03', '53300', '08000', '08001', '08003', '08004', '08006',
]);
const DOWN_MESSAGES = /connection terminated|timeout exceeded when trying to connect|connection refused|server closed the connection|cannot use a pool after calling end/i;

export function isDbDown(err) {
  if (!err) return false;
  if (DOWN_CODES.has(err.code)) return true;
  if (Array.isArray(err.errors) && err.errors.some((e) => DOWN_CODES.has(e?.code))) return true; // AggregateError (IPv4 + IPv6 both failed)
  return DOWN_MESSAGES.test(String(err.message || ''));
}
