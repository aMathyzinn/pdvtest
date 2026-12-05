import { randomUUID } from 'node:crypto';
import { DatabaseSync, backup } from 'node:sqlite';
import { mkdir, readdir, rename, rm, stat, link } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const snapshotName = /^pl-\d{8}T\d{9}Z-[a-f0-9-]{36}\.sqlite$/;
const directory = () => resolve(process.env.BACKUP_DIR || 'backups');

export function verifyDatabase(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').all();
    if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').all().length ||
      !db.prepare("SELECT 1 FROM migrations WHERE name='001-foundation.sql'").get()) {
      throw new Error('A cópia não passou na validação do SQLite.');
    }
  } finally { db.close(); }
}
export function backupPath(name, folder = directory()) {
  if (typeof name !== 'string' || !snapshotName.test(name)) return null;
  return join(folder, name);
}
export async function listBackups(folder = directory()) {
  await mkdir(folder, { recursive: true });
  const names = (await readdir(folder)).filter(name => snapshotName.test(name)).sort().reverse();
  return Promise.all(names.map(async name => {
    const result = await stat(join(folder, name));
    return { name, size: result.size, createdAt: result.mtime.toISOString() };
  }));
}
function finalizeCopy(path, revokeSessions = false) {
  const copy = new DatabaseSync(path);
  try {
    if (revokeSessions) copy.exec('DELETE FROM sessions');
    copy.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;');
  } finally { copy.close(); }
  verifyDatabase(path);
}
async function cleanTemporary(path) {
  await Promise.all(['','-wal','-shm','-journal'].map(suffix => rm(path + suffix, { force: true })));
}
export async function makeBackup(db, folder = directory(), keep = 14) {
  await mkdir(folder, { recursive: true });
  const name = 'pl-' + new Date().toISOString().replace(/[-:.]/g, '') + '-' + randomUUID() + '.sqlite';
  const target = join(folder, name);
  const temporary = target + '.partial';
  try {
    await backup(db, temporary);
    finalizeCopy(temporary);
    await rename(temporary, target);
  } finally { await cleanTemporary(temporary); }
  const copies = await listBackups(folder);
  await Promise.all(copies.slice(Math.max(1, keep)).map(copy => rm(join(folder, copy.name), { force: true })));
  return name;
}

export async function restoreBackup(source, target) {
  const destination = resolve(target);
  verifyDatabase(resolve(source));
  await mkdir(dirname(destination), { recursive: true });
  const temporary = destination + '.' + randomUUID() + '.partial';
  const db = new DatabaseSync(resolve(source), { readOnly: true });
  try {
    await backup(db, temporary);
    finalizeCopy(temporary, true);
    await link(temporary, destination);
  } finally {
    db.close();
    await cleanTemporary(temporary);
  }
  return destination;
}
export function scheduleBackups(db, logger = console) {
  const hours = Number(process.env.BACKUP_INTERVAL_HOURS || 24);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 168) throw new Error('BACKUP_INTERVAL_HOURS inválido.');
  let running;
  const work = () => {
    if (running) return;
    running = (async () => {
      try {
        const latest = (await listBackups())[0];
        if (!latest || Date.now() - Date.parse(latest.createdAt) >= hours * 3600000) {
          const name = await makeBackup(db);
          logger.log(JSON.stringify({ level: 'info', event: 'backup_completed', name }));
        }
      } catch (error) {
        logger.error(JSON.stringify({ level: 'error', event: 'backup_failed', code: error.code, message: error.message }));
      }
    })().finally(() => { running = null; });
  };
  work();
  const interval = setInterval(work, Math.min(hours * 3600000, 3600000));
  interval.unref();
  return async () => { clearInterval(interval); await running; };
}
