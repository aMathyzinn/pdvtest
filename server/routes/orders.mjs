import { Router } from 'express';
import { transaction } from '../database/transaction.mjs';
import { mutateOrder, OrderError, orderDetail, orderList } from '../services/orders.mjs';

export function orderRoutes(db) {
  const router = Router();
  const readId = value => {
    if (typeof value !== 'string' || !/^\d{1,15}$/.test(value) || Number(value) <= 0) {
      throw new OrderError(400, 'VALIDATION', 'Número inválido.');
    }
    return Number(value);
  };
  router.get('/orders', (req, res) => {
    res.json(orderList(db, req.query.scope ?? 'open', req.query.before === undefined ? null : readId(req.query.before)));
  });
  router.get('/orders/:id', (req, res) => res.json(orderDetail(db, readId(req.params.id))));
  router.get('/orders/:id/events', (req, res) => {
    const id = readId(req.params.id);
    orderDetail(db, id);
    res.json({ events: db.prepare(`SELECT h.action,h.version,h.detail,h.created_at AS createdAt,u.display_name AS operator
      FROM order_status_history h JOIN users u ON u.id=h.user_id WHERE h.order_id=? ORDER BY h.id DESC`).all(id)
      .map(row => ({ ...row, detail: JSON.parse(row.detail) })) });
  });
  router.post('/orders', (req, res) => {
    res.json(mutateOrder(db, req.user, null, req.get('Idempotency-Key'), req.body));
  });
  router.post('/orders/:id/actions', (req, res) => {
    res.json(mutateOrder(db, req.user, readId(req.params.id), req.get('Idempotency-Key'), req.body));
  });
  router.get('/customers', (req, res) => {
    const query = req.query.q ?? '';
    if (typeof query !== 'string' || query.length > 100) throw new OrderError(400, 'VALIDATION', 'Busca inválida.');
    res.json({ customers: db.prepare('SELECT id,name FROM customers WHERE instr(lower(name),lower(?))>0 OR ?=\'\' ORDER BY id DESC LIMIT 30')
      .all(query.trim(), query.trim()) });
  });
  router.post('/customers', (req, res) => {
    const name = typeof req.body?.name === 'string' && req.body.name.trim();
    if (!name || name.length > 100) throw new OrderError(400, 'VALIDATION', 'Informe um nome de até 100 caracteres.');
    const customer = transaction(db, () => {
      const existing = db.prepare('SELECT id,name FROM customers WHERE name=? ORDER BY id LIMIT 1').get(name);
      if (existing) return existing;
      const row = db.prepare('INSERT INTO customers (name) VALUES (?)').run(name);
      db.prepare('INSERT INTO audit_logs (user_id,action,subject,detail) VALUES (?,?,?,?)')
        .run(req.user.id, 'customer.create', String(row.lastInsertRowid), '{}');
      return { id: row.lastInsertRowid, name };
    });
    res.json(customer);
  });
  router.put('/admin/products/:id/modifiers', (req, res) => {
    const id = readId(req.params.id);
    const list = req.body?.names;
    if (!Array.isArray(list) || list.length > 20 || list.some(name => typeof name !== 'string' || !name.trim() || name.trim().length > 60)) {
      throw new OrderError(400, 'VALIDATION', 'Informe até 20 nomes de ingredientes removíveis.');
    }
    if (!db.prepare('SELECT id FROM products WHERE id=?').get(id)) throw new OrderError(404, 'PRODUCT', 'Produto não encontrado.');
    const names = [...new Set(list.map(name => name.trim()))];
    transaction(db, () => {
      db.prepare('UPDATE product_modifiers SET active=0 WHERE product_id=?').run(id);
      const enable = db.prepare(`INSERT INTO product_modifiers (product_id,name) VALUES (?,?)
        ON CONFLICT(product_id,name) DO UPDATE SET active=1`);
      for (const name of names) enable.run(id, name);
      db.prepare('INSERT INTO audit_logs (user_id,action,subject,detail) VALUES (?,?,?,?)')
        .run(req.user.id, 'product.modifiers', String(id), JSON.stringify(names));
    });
    res.json({ ok: true });
  });
  return router;
}
