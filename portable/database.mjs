import { zlibSync, unzlibSync } from 'fflate';
import { Buffer } from 'buffer';
import migrations from 'portable:migrations';
import { transaction } from '../server/database/transaction.mjs';

export function pack(bytes) { return Buffer.from(zlibSync(bytes)).toString('base64'); }
export function unpack(value) { return unzlibSync(Buffer.from(value, 'base64')); }

export function database(SQL, bytes) {
  const raw = new SQL.Database(bytes);
  function rows(sql, args, first) {
    const stmt = raw.prepare(sql);
    try {
      stmt.bind(args);
      if (first) return stmt.step() ? stmt.getAsObject() : undefined;
      const result = [];
      while (stmt.step()) result.push(stmt.getAsObject());
      return result;
    } finally { stmt.free(); }
  }
  const db = { raw, exec: sql => raw.run(sql), prepare(sql) {
    return {
      all: (...args) => rows(sql, args, false),
      get: (...args) => rows(sql, args, true),
      run(...args) {
        raw.run(sql, args);
        return { changes: raw.getRowsModified(), lastInsertRowid: rows('SELECT last_insert_rowid() AS id', [], true).id };
      }
    };
  } };
  try {
    raw.run('PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF');
    db.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY) STRICT');
    const applied = db.prepare('SELECT name FROM migrations ORDER BY name').all();
    if (applied.some((row, i) => migrations[i]?.name !== row.name)) throw Error('Versão do banco incompatível.');
    for (const migration of migrations.slice(applied.length)) transaction(db, () => {
      db.exec(migration.sql);
      db.prepare('INSERT INTO migrations VALUES (?)').run(migration.name);
    });
    return db;
  } catch (err) { raw.close(); throw err; }
}

export function exportBytes(db) {
  const bytes = db.raw.export();
  // sql.js reopens the connection after export and resets its pragmas.
  db.exec('PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF');
  return bytes;
}

export function validateBackup(SQL, bytes) {
  if (bytes.length > 32 * 1024 * 1024 || Buffer.from(bytes.subarray(0, 16)).toString() !== 'SQLite format 3\0') throw Error('Arquivo SQLite inválido.');
  const expected = database(SQL);
  let candidate;
  try {
    candidate = database(SQL, bytes);
    const schema = "SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name";
    if (JSON.stringify(candidate.prepare(schema).all()) !== JSON.stringify(expected.prepare(schema).all()) ||
        candidate.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
        candidate.prepare('PRAGMA foreign_key_check').get() ||
        !candidate.prepare("SELECT id FROM users WHERE role_id='admin' AND active=1").get()) throw Error('Backup inválido ou incompatível.');
    candidate.exec('DELETE FROM sessions');
    return exportBytes(candidate);
  } finally { expected.raw.close(); if (candidate) candidate.raw.close(); }
}
