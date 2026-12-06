import 'core-js/stable';
import { Buffer } from 'buffer';
import { token, publicUser, hashPassword, verify, validPassword, validUsername } from './auth.mjs';
import { createHash } from './crypto.mjs';
import { database, exportBytes, pack, unpack, validateBackup } from './database.mjs';
import { exclusive, storageKey } from './storage.mjs';
import { dispatch } from './router.mjs';
import { orderRoutes } from '../server/routes/orders.mjs';
import { cashRoutes } from '../server/routes/cash.mjs';
import { adminRoutes } from '../server/routes/admin.mjs';
import { readMenu } from '../server/services/menu.mjs';

let db, snapshot, namespace, routes, SQL;
const sessionKey = 'paulinho-portable-session';
const ready = Promise.resolve().then(() => window.initSqlJs()).then(module => { SQL = module; });
const fail = (status, message) => Object.assign(Error(message), { status });
function reload() {
  const saved = localStorage.getItem(storageKey);
  if (db && saved === snapshot) return;
  const split = saved && saved.indexOf(':');
  if (saved && split !== 32) throw Error('Banco local inválido.');
  if (snapshot && (!saved || saved.slice(0, split) !== namespace)) {
    throw fail(409, 'Os dados deste aparelho mudaram. Recarregue a página para continuar.');
  }
  const fresh = database(SQL, saved ? unpack(saved.slice(split + 1)) : undefined);
  if (db) db.raw.close();
  db = fresh;
  snapshot = saved;
  namespace = saved ? saved.slice(0, split) : token();
  routes = [...orderRoutes(db), ...cashRoutes(db), ...adminRoutes(db)];
}
function persist(bytes, id = namespace) {
  const value = id + ':' + pack(bytes);
  localStorage.setItem(storageKey, value);
  snapshot = value;
}
function sessionHash(secret) { return createHash().update(secret || '').digest('hex'); }
function currentUser() {
  return db.prepare('SELECT u.* FROM users u JOIN sessions s ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1')
    .get(sessionHash(sessionStorage.getItem(sessionKey)), Date.now());
}
function request(method, path, body, key) {
  if (path === '/health') return { ok: true };
  const first = !db.prepare('SELECT id FROM users LIMIT 1').get();
  if (path === '/session' && method === 'POST') {
    if (!validUsername(body.username) || !validPassword(body.password)) throw fail(400, 'Use um usuário de 3 a 40 caracteres e uma senha de 12 a 200 caracteres.');
    if (first) {
      const name = (body.brand || '').trim();
      if (!name || name.length > 60) throw fail(400, 'Informe o nome do estabelecimento.');
      db.prepare("INSERT INTO users(username,display_name,role_id,password_hash) VALUES(?,?,'admin',?)")
        .run(body.username, body.username, hashPassword(body.password));
      db.prepare("UPDATE settings SET value=? WHERE key='brand_name'").run(name);
    }
    const user = db.prepare('SELECT * FROM users WHERE username=? AND active=1').get(body.username);
    if (!user || (!first && !verify(body.password, user.password_hash))) throw fail(401, 'Usuário ou senha inválidos.');
    const secret = token();
    db.prepare('DELETE FROM sessions WHERE expires_at<=? OR token_hash=?').run(Date.now(), sessionHash(sessionStorage.getItem(sessionKey)));
    db.prepare('INSERT INTO sessions(token_hash,user_id,csrf,expires_at) VALUES(?,?,?,?)')
      .run(sessionHash(secret), user.id, token(), Date.now() + 43200000);
    sessionStorage.setItem(sessionKey, secret);
    return { user: publicUser(user) };
  }
  const user = currentUser();
  if (!user) throw Object.assign(fail(401, 'Entre para continuar.'), { first });
  if (path.startsWith('/admin/') && user.role_id !== 'admin') throw fail(403, 'Acesso reservado à administração.');
  if (path === '/session') {
    if (method === 'DELETE') {
      db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sessionHash(sessionStorage.getItem(sessionKey)));
      sessionStorage.removeItem(sessionKey);
      return { ok: true };
    }
    return { user: publicUser(user) };
  }
  if (path === '/menu') return readMenu(db);
  return dispatch(routes, method, path, body, user, key);
}

function api(method, path, body, callback, key) {
  ready.then(() => exclusive(() => {
    reload();
    try {
      const value = request(method, path, body, key);
      if (method !== 'GET') persist(exportBytes(db));
      return value;
    } catch (error) {
      if (method !== 'GET') { db.raw.close(); db = null; }
      throw error;
    }
  })).then(value => callback(200, value), error => callback(error.status || 503, {
    first: error.first, error: { code: error.code || 'LOCAL', message: error.status ? error.message :
      'Não foi possível acessar ou gravar os dados neste navegador. Verifique o espaço disponível e a permissão de armazenamento.' }
  }));
}
function download(data, name, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url; link.download = name;
  document.body.appendChild(link); link.click(); document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
function restore(file) {
  if (!file || file.size > 32 * 1024 * 1024) return Promise.reject(Error('Selecione um backup de até 32 MB.'));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result));
    reader.onerror = () => reject(Error('Falha ao ler arquivo.'));
    reader.readAsArrayBuffer(file);
  }).then(bytes => exclusive(() => {
    reload();
    if (snapshot && currentUser()?.role_id !== 'admin') throw Error('Entre como administrador para restaurar.');
    const valid = validateBackup(SQL, bytes);
    persist(valid, token());
    db.raw.close(); db = null;
    sessionStorage.removeItem(sessionKey);
  }));
}
function backup() {
  return exclusive(() => {
    reload();
    if (currentUser()?.role_id !== 'admin') throw Error('Entre como administrador.');
    const copy = database(SQL, exportBytes(db));
    try {
      copy.exec('DELETE FROM sessions');
      download(exportBytes(copy), 'paulinho-' + new Date().toISOString().slice(0, 10) + '.sqlite', 'application/octet-stream');
    } finally { copy.raw.close(); }
  });
}
function image(path) {
  if (!/^\/assets\/uploads\/[a-f0-9]{64}$/.test(path)) return path;
  const row = db.prepare('SELECT mime,content FROM media_assets WHERE id=?').get(path.split('/').pop());
  return row ? 'data:' + row.mime + ';base64,' + Buffer.from(row.content).toString('base64') : '';
}
function prefix() { return 'pl-device-' + namespace + '-'; }
const storage = {
  get length() { return localStorage.length; },
  key(i) { const name = localStorage.key(i); return name?.startsWith(prefix()) ? name.slice(prefix().length) : null; },
  getItem(key) { return localStorage.getItem(prefix() + key); },
  setItem(key, value) { localStorage.setItem(prefix() + key, value); },
  removeItem(key) { localStorage.removeItem(prefix() + key); }
};
window.PLPortable = { api, backup, restore, download, image, storage };
