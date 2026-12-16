import { config } from './config.js';
import { app } from './app.js';
import { closePool } from './db.js';
import { cleanupExpiredClassRooms } from './class-rooms.js';

process.on('unhandledRejection', (reason) => console.error('[unhandled rejection]', reason));

const server = app.listen(config.port, () => console.log(`MoodTide API on http://localhost:${config.port}`));

// CR11: Periodically close expired class mood rooms and purge rooms older than 24 hours
const classRoomCleanupTimer = setInterval(() => {
  cleanupExpiredClassRooms().catch((err) => console.error('[class-rooms cleanup]', err.message));
}, 5 * 60 * 1000);
classRoomCleanupTimer.unref?.();

// close cleanly when the host or you stop the server
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    clearInterval(classRoomCleanupTimer);
    server.close(() => closePool().finally(() => process.exit(0)));
  });
}
