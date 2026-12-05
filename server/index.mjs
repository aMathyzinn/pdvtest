import { createApp } from './app.mjs';
import { openDatabase } from './database/index.mjs';
import { scheduleBackups } from './services/backups.mjs';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const db = openDatabase();
const app = createApp(db, {
  publicOrigin: process.env.PUBLIC_ORIGIN,
  secure: process.env.COOKIE_SECURE === '1',
  production: process.env.NODE_ENV === 'production' || process.argv.includes('--production')
});
const stopBackups = scheduleBackups(db);
const server = app.listen(port, host, () => {
  console.log(JSON.stringify({ level: 'info', event: 'listening', host, port }));
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(async () => { await stopBackups(); db.close(); }));
}
