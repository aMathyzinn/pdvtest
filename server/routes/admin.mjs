import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { Router } from 'express';
import { transaction } from '../database/index.mjs';
import { backupPath, listBackups, makeBackup } from '../services/backups.mjs';
import { CashError } from '../services/cash.mjs';
import { hashPassword, validPassword, validUsername } from '../services/auth.mjs';
import { stockAction, stockSummary } from '../services/stock.mjs';

const invalid = message => new CashError(400, 'ADMIN_INPUT', message);
const conflict = message => new CashError(409, 'ADMIN_CONFLICT', message);
const number = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
function text(value, max = 100) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw invalid('Confira os campos de texto.');
  return value.trim();
}
function pathId(id) {
  if (!/^\d{1,15}$/.test(id) || !number(Number(id), 1, Number.MAX_SAFE_INTEGER)) throw invalid('Identificador inválido.');
  return Number(id);
}
function flag(value) {
  if (typeof value !== 'boolean') throw invalid('Confira as opções marcadas.');
  return Number(value);
}
function audit(db, user, name, id, detail = {}) {
  db.prepare('INSERT INTO audit_logs (user_id,action,subject,detail) VALUES (?,?,?,?)')
    .run(user.id, name, String(id), JSON.stringify(detail));
}
function price(value) {
  if (!number(value, 0, 100000000)) throw invalid('Informe um preço válido.');
  return value;
}
function storeMedia(db, data) {
  if (!data || typeof data.base64 !== 'string' || data.base64.length > 546136 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(data.base64)) throw invalid('Envie uma imagem JPEG ou PNG de até 400 KB.');
  const bytes = Buffer.from(data.base64, 'base64');
  const jpeg = bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes.at(-2) === 255 && bytes.at(-1) === 217;
  const png = bytes.length >= 33 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) &&
    bytes.toString('ascii',12,16) === 'IHDR' && bytes.readUInt32BE(16) <= 4096 && bytes.readUInt32BE(20) <= 4096;
  if (!jpeg && !png) throw invalid('Formato de imagem inválido.');
  const id = createHash('sha256').update(bytes).digest('hex');
  db.prepare('INSERT OR IGNORE INTO media_assets VALUES (?,?,?)').run(id,jpeg ? 'image/jpeg' : 'image/png',bytes);
  return '/assets/uploads/' + id;
}
function updateRecord(db, table, values, id) {
  const keys = Object.keys(values);
  const params = Object.values(values);
  if (id !== null) {
    if (!db.prepare(`UPDATE ${table} SET ${keys.map(key => key + '=?').join(',')} WHERE id=?`).run(...params,id).changes) {
      throw new CashError(404, 'RECORD', 'Registro não encontrado.');
    }
    return id;
  }
  return db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...params).lastInsertRowid;
}

export function adminRoutes(db) {
  const router = Router();
  router.get('/admin/config', (req,res) => res.json({
    settings: Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map(row => [row.key,row.value])),
    categories: db.prepare('SELECT id,name,position FROM categories ORDER BY position,id').all(),
    products: db.prepare(`SELECT p.id,p.sku,p.name,p.category_id AS categoryId,p.price_cents AS priceCents,p.active,p.favorite,i.url AS image
      FROM products p LEFT JOIN product_images i ON i.product_id=p.id ORDER BY p.id`).all(),
    addons: db.prepare('SELECT id,name,price_cents AS priceCents,active FROM addons ORDER BY id').all(),
    productAddons: db.prepare('SELECT product_id AS productId,addon_id AS addonId FROM product_addons').all(),
    modifiers: db.prepare('SELECT id,product_id AS productId,name FROM product_modifiers WHERE active=1 ORDER BY name').all(),
    users: db.prepare('SELECT id,username,display_name AS displayName,role_id AS role,active FROM users ORDER BY id').all()
  }));
  router.post('/admin/catalog/:kind', (req,res) => {
    const data = req.body || {};
    const id = data.id == null ? null : pathId(String(data.id));
    const kind = req.params.kind;
    try {
      const result = transaction(db, () => {
        let saved;
        switch (kind) {
          case 'category':
            if (!number(data.position,0,999)) throw invalid('Informe a posição da categoria.');
            saved = updateRecord(db, 'categories', { name: text(data.name), position: data.position }, id);
            break;
          case 'addon':
            saved = updateRecord(db, 'addons', { name: text(data.name), price_cents: price(data.priceCents), active: flag(data.active) }, id);
            break;
          case 'product': {
            if (!number(data.categoryId,1,Number.MAX_SAFE_INTEGER) || !db.prepare('SELECT 1 FROM categories WHERE id=?').get(data.categoryId)) throw invalid('Selecione uma categoria.');
            if (typeof data.sku !== 'string' || !/^[a-z0-9][a-z0-9-]{1,49}$/.test(data.sku)) throw invalid('Use de 2 a 50 letras minúsculas, números ou hífens no código.');
            if (!Array.isArray(data.addonIds) || data.addonIds.length > 20 || new Set(data.addonIds).size !== data.addonIds.length ||
              !data.addonIds.every(addon => number(addon,1,Number.MAX_SAFE_INTEGER) && db.prepare('SELECT 1 FROM addons WHERE id=?').get(addon))) throw invalid('Confira os adicionais selecionados.');
            saved = updateRecord(db,'products',{ sku: data.sku, name: text(data.name), category_id: data.categoryId,
              price_cents: price(data.priceCents), active: flag(data.active), favorite: flag(data.favorite) },id);
            db.prepare('DELETE FROM product_addons WHERE product_id=?').run(saved);
            const insert = db.prepare('INSERT INTO product_addons VALUES (?,?)');
            for (const addon of data.addonIds) insert.run(saved,addon);
            break;
          }
          case 'brand':
            db.prepare("UPDATE settings SET value=? WHERE key='brand_name'").run(text(data.name,60));
            if (data.resetLogo === true) db.prepare("UPDATE settings SET value='/assets/branding/paulinho.svg' WHERE key='brand_logo'").run();
            saved = 'brand';
            break;
          default: throw invalid('Tipo de cadastro inválido.');
        }
        audit(db,req.user,'catalog.' + kind,saved);
        return saved;
      });
      res.json({ id: result });
    } catch (error) {
      if (error.errcode === 2067) throw conflict('Já existe um cadastro com esse nome ou código.');
      throw error;
    }
  });
  router.post('/admin/assets/:kind', (req,res) => res.json(transaction(db, () => {
    const kind = req.params.kind;
    if (!['product','brand'].includes(kind)) throw invalid('Tipo de mídia inválido.');
    const url = storeMedia(db,req.body);
    if (kind === 'brand') db.prepare("UPDATE settings SET value=? WHERE key='brand_logo'").run(url);
    else {
      const id = pathId(String(req.body.productId));
      if (!db.prepare('SELECT 1 FROM products WHERE id=?').get(id)) throw invalid('Produto não encontrado.');
      db.prepare('INSERT INTO product_images VALUES (?,?) ON CONFLICT(product_id) DO UPDATE SET url=excluded.url').run(id,url);
    }
    audit(db,req.user,'catalog.media',kind);
    return { url };
  })));
  router.post('/admin/user-accounts', (req,res) => {
    const data = req.body || {}, id = data.id == null ? null : pathId(String(data.id));
    if (!validUsername(data.username) || !['admin','operator'].includes(data.role) ||
      ((!id || data.password) && !validPassword(data.password))) throw invalid('Confira o login, perfil e senha de 12 a 200 caracteres.');
    const active = flag(data.active);
    const displayName = text(data.displayName,80);
    if (id === req.user.id && (data.role !== 'admin' || !active)) throw conflict('Mantenha seu próprio acesso administrativo ativo.');
    const values = { username:data.username,display_name:displayName,role_id:data.role,active };
    if (data.password) values.password_hash = hashPassword(data.password);
    try {
      res.json(transaction(db, () => {
        const saved = updateRecord(db,'users',values,id);
        if (id !== null) db.prepare('DELETE FROM sessions WHERE user_id=? AND (?=0 OR ?=1)').run(id,active,Number(Boolean(data.password)));
        audit(db,req.user,'user.manage',saved,{ role:data.role,active:Boolean(active),passwordChanged:Boolean(data.password) });
        return { id:saved };
      }));
    } catch (error) {
      if (error.errcode === 2067) throw conflict('Login já cadastrado.');
      throw error;
    }
  });
  router.get('/admin/stock', (req,res) => res.json(stockSummary(db)));
  router.post('/admin/stock', (req,res) => {
    try { res.json(stockAction(db,req.user,req.body,req.get('Idempotency-Key'))); }
    catch (error) { if (error.errcode === 2067) throw conflict('Nome já cadastrado.'); throw error; }
  });
  router.get('/admin/backups', async (req,res) => res.json({ backups: await listBackups() }));
  router.post('/admin/backups', async (req,res) => {
    const name = await makeBackup(db);
    audit(db,req.user,'backup.create',name);
    res.json({ name });
  });
  router.get('/admin/backups/:name', async (req,res) => {
    const path = backupPath(req.params.name);
    if (!path || !(await stat(path).catch(() => null))?.isFile()) throw new CashError(404,'BACKUP','Backup não encontrado.');
    res.download(path,req.params.name);
  });
  return router;
}

export function mediaRoute(db, req, res) {
  if (!/^[a-f0-9]{64}$/.test(req.params.id)) return res.sendStatus(404);
  const row = db.prepare('SELECT mime,content FROM media_assets WHERE id=?').get(req.params.id);
  if (!row) return res.sendStatus(404);
  res.set('Cache-Control','public,max-age=86400,immutable');
  return res.type(row.mime).send(Buffer.from(row.content));
}
