import { config } from './config.js';
import { app } from './app.js';
import { closePool } from './db.js';
import { cleanupExpiredClassRooms } from './class-rooms.js';
import { cleanupExpiredSessions } from './auth.js';

process.on('unhandledRejection', (reason) => console.error('[unhandled rejection]', reason));

const server = app.listen(config.port, () => console.log(`MoodTide API on http://localhost:${config.port}`));

// CR11: Periodically close expired class mood rooms and purge rooms older than 24 hours
const classRoomCleanupTimer = setInterval(() => {
  cleanupExpiredClassRooms().catch((err) => console.error('[class-rooms cleanup]', err.message));
}, 5 * 60 * 1000);
classRoomCleanupTimer.unref?.();

// SEC-08: Periodically purge expired / long-revoked auth sessions
const sessionCleanupTimer = setInterval(() => {
  cleanupExpiredSessions().catch((err) => console.error('[sessions cleanup]', err.message));
}, 60 * 60 * 1000);
sessionCleanupTimer.unref?.();

// close cleanly when the host or you stop the server
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    clearInterval(classRoomCleanupTimer);
    clearInterval(sessionCleanupTimer);
    server.close(() => closePool().finally(() => process.exit(0)));
  });
}
