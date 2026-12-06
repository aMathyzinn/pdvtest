import { createHash } from 'node:crypto';
import { transaction } from '../database/transaction.mjs';
import { activeSession, cashSummary, requireSession, methods } from './cash.mjs';
import { ensurePendingStock, consumePrepared } from './stock.mjs';

export class OrderError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const invalid = message => new OrderError(400, 'VALIDATION', message);
const conflict = message => new OrderError(409, 'ORDER_CONFLICT', message);
const missing = () => new OrderError(404, 'ORDER', 'Comanda não encontrada.');
const states = ['waiting', 'preparing', 'ready', 'delivered'];
const validId = value => Number.isSafeInteger(value) && value > 0;
const positiveAmount = value => validId(value) && value <= 1000000000;
function cleanText(value, max) {
  if (typeof value !== 'string' || value.trim().length > max) throw invalid('Confira os campos de texto.');
  return value.trim();
}
function idList(value = []) {
  if (!Array.isArray(value) || value.length > 20 || !value.every(validId) || new Set(value).size !== value.length) {
    throw invalid('Confira os adicionais e ingredientes.');
  }
  return value;
}
function record(db, order, user, action, detail) {
  const payload = JSON.stringify(detail);
  db.prepare('INSERT INTO order_status_history (order_id,user_id,action,version,detail) VALUES (?,?,?,?,?)')
    .run(order.id, user.id, action, order.version, payload);
  db.prepare('INSERT INTO audit_logs (user_id,action,subject,detail) VALUES (?,?,?,?)')
    .run(user.id, 'order.' + action, String(order.id), payload);
}

export function orderDetail(db, id) {
  const order = db.prepare(`SELECT id, version, customer_id AS customerId, customer_name AS customerName,
    table_label AS tableLabel, takeaway, created_at AS createdAt, closed_at AS closedAt,
    cancelled_at AS cancelledAt,discount_cents AS discountCents FROM orders WHERE id=?`).get(id);
  if (!order) throw missing();
  const items = db.prepare(`SELECT id, product_id AS productId, name, price_cents AS priceCents,
    note,status,added_version AS addedVersion,created_at AS createdAt
    FROM order_items WHERE order_id=? ORDER BY id`).all(id);
  const addons = db.prepare(`SELECT d.item_id AS itemId,d.addon_id AS id,d.name,d.price_cents AS priceCents
    FROM order_item_addons d JOIN order_items i ON i.id=d.item_id WHERE i.order_id=? ORDER BY d.addon_id`).all(id);
  const modifiers = db.prepare(`SELECT d.item_id AS itemId,d.modifier_id AS id,d.name
    FROM order_item_modifiers d JOIN order_items i ON i.id=d.item_id WHERE i.order_id=? ORDER BY d.modifier_id`).all(id);
  const addonsByItem = Map.groupBy(addons, addon => addon.itemId);
  const modifiersByItem = Map.groupBy(modifiers, modifier => modifier.itemId);
  for (const item of items) {
    item.addons = addonsByItem.get(item.id) || [];
    item.modifiers = modifiersByItem.get(item.id) || [];
    item.totalCents = item.priceCents + item.addons.reduce((sum, row) => sum + row.priceCents, 0);
  }
  const payments = db.prepare(`SELECT p.id,p.method,p.amount_cents AS amountCents,
    p.tendered_cents AS tenderedCents,p.tendered_cents-p.amount_cents AS changeCents,
    p.created_at AS createdAt,COALESCE(SUM(r.amount_cents),0) AS refundedCents
    FROM payments p LEFT JOIN refunds r ON r.payment_id=p.id WHERE p.order_id=? GROUP BY p.id ORDER BY p.id`).all(id);
  const active = items.filter(item => item.status !== 'cancelled');
  const grossCents = active.reduce((sum, item) => sum + item.totalCents, 0);
  const totalCents = grossCents - (order.cancelledAt ? 0 : order.discountCents);
  const paidCents = payments.reduce((sum, payment) => sum + payment.amountCents - payment.refundedCents, 0);
  const pendingCents = totalCents - paidCents;
  const operational = order.cancelledAt ? 'cancelled' : active.length === 0 ? 'open' :
    states.find(status => active.some(item => item.status === status));
  const financial = paidCents > 0 ? (pendingCents === 0 ? 'paid' : 'partial') :
    (payments.length ? 'refunded' : (active.length && pendingCents === 0 ? 'paid' : 'pending'));
  return { ...order, items, payments, grossCents, totalCents, paidCents, pendingCents, operational, financial };
}

export function orderList(db, scope, before = null) {
  const conditions = {
    open: 'closed_at IS NULL AND cancelled_at IS NULL',
    history: '(closed_at IS NOT NULL OR cancelled_at IS NOT NULL)',
    kitchen: `closed_at IS NULL AND cancelled_at IS NULL AND EXISTS (
      SELECT 1 FROM order_items WHERE order_id=orders.id AND status IN ('waiting','preparing','ready'))`
  };
  if (!Object.hasOwn(conditions, scope)) throw invalid('Lista inválida.');
  if (before !== null && !validId(before)) throw invalid('Página inválida.');
  const direction = scope === 'kitchen' ? 'ASC' : 'DESC';
  if (scope === 'kitchen' && before !== null) throw invalid('Página inválida.');
  const rows = db.prepare(`SELECT id FROM orders WHERE ${conditions[scope]} AND (? IS NULL OR id < ?)
    ORDER BY id ${direction} LIMIT ?`).all(before, before, scope === 'kitchen' ? 76 : 51);
  const size = scope === 'kitchen' ? 75 : 50;
  return {
    orders: rows.slice(0, size).map(row => orderDetail(db, row.id)),
    nextBefore: scope !== 'kitchen' && rows.length > size ? rows[size - 1].id : null,
    more: rows.length > size
  };
}

function checkAvailable(db, item, existing) {
  if (!item || !validId(item.productId)) throw invalid('Produto inválido.');
  const product = existing ? { name: existing.name, priceCents: existing.priceCents } :
    db.prepare(`SELECT p.name,p.price_cents AS priceCents,c.name AS category FROM products p
      JOIN categories c ON c.id=p.category_id WHERE p.id=? AND p.active=1`).get(item.productId);
  if (!product) throw conflict('Há um produto indisponível. Atualize o cardápio.');
  if (!existing && item.expectedPriceCents !== undefined && product.priceCents !== item.expectedPriceCents) {
    throw conflict('O preço de ' + product.name + ' mudou. Revise o pedido pelo cardápio atualizado.');
  }
  const getAddon = db.prepare(`SELECT a.id,a.name,a.price_cents AS priceCents FROM addons a
    JOIN product_addons pa ON pa.addon_id=a.id WHERE pa.product_id=? AND a.id=? AND a.active=1`);
  const getModifier = db.prepare('SELECT id,name FROM product_modifiers WHERE product_id=? AND id=? AND active=1');
  const addons = idList(item.addonIds).map(id => existing?.addons.find(addon => addon.id === id) || getAddon.get(item.productId, id));
  const modifiers = idList(item.modifierIds).map(id => existing?.modifiers.find(modifier => modifier.id === id) || getModifier.get(item.productId, id));
  if (addons.includes(undefined) || modifiers.includes(undefined)) throw conflict('Um adicional ou ingrediente mudou. Atualize o cardápio.');
  if (!existing && item.expectedAddonsCents !== undefined && addons.reduce((sum, addon) => sum + addon.priceCents, 0) !== item.expectedAddonsCents) {
    throw conflict('O preço dos adicionais de ' + product.name + ' mudou. Revise o pedido.');
  }
  return { ...product, addons, modifiers, note: cleanText(item.note ?? '', 250) };
}
function itemOptions(db, itemId, details) {
  const addonSql = db.prepare('INSERT INTO order_item_addons VALUES (?,?,?,?)');
  for (const addon of details.addons) addonSql.run(itemId, addon.id, addon.name, addon.priceCents);
  const modifierSql = db.prepare('INSERT INTO order_item_modifiers VALUES (?,?,?)');
  for (const modifier of details.modifiers) modifierSql.run(itemId, modifier.id, modifier.name);
}
function addItems(db, order, items) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 100 || order.items.length + items.length > 200) {
    throw invalid('Envie de 1 a 100 unidades por operação. A comanda comporta até 200 unidades.');
  }
  const session = activeSession(db);
  const insert = db.prepare('INSERT INTO order_items (order_id,product_id,name,price_cents,note,added_version,cash_session_id,category_snapshot) VALUES (?,?,?,?,?,?,?,?)');
  const ids = items.map(item => {
    const details = checkAvailable(db, item);
    const { lastInsertRowid } = insert.run(order.id, item.productId, details.name, details.priceCents, details.note, order.version, session, details.category);
    itemOptions(db, lastInsertRowid, details);
    return lastInsertRowid;
  });
  ensurePendingStock(db);
  return ids;
}
function identity(db, payload) {
  const id = payload.customerId ?? null;
  const customer = validId(id) && db.prepare('SELECT name FROM customers WHERE id=?').get(id);
  if (id !== null && !customer) throw invalid('Cliente cadastrado não encontrado.');
  const name = cleanText(payload.customerName ?? '', 100);
  const table = cleanText(payload.tableLabel ?? '', 30);
  if (payload.takeaway !== undefined && typeof payload.takeaway !== 'boolean') throw invalid('Selecione o tipo de atendimento.');
  return [id, name || customer?.name || '', table, Number(payload.takeaway === true)];
}
function requireAdmin(user) {
  if (user.role_id !== 'admin') throw new OrderError(403, 'ROLE', 'A operação exige uma conta administrativa.');
}
function requireAffordable(db, id) {
  if (orderDetail(db, id).pendingCents < 0) throw conflict('Estorne o excedente antes de reduzir o total da comanda.');
}
function unit(order, id) {
  const item = order.items.find(row => row.id === id && row.status !== 'cancelled');
  if (!item) throw conflict('Este item não está disponível na comanda.');
  return item;
}

const changes = {
  discount(db, order, data, user) {
    requireAdmin(user);
    const amount = data.amountCents;
    const reason = cleanText(data.reason,250);
    if (!reason || !Number.isSafeInteger(amount) || amount < 0 || amount > order.grossCents) throw invalid('Confira o desconto e informe a justificativa.');
    if (order.grossCents - amount < order.paidCents) throw conflict('Estorne o excedente antes de aplicar o desconto.');
    db.prepare('UPDATE orders SET discount_cents=? WHERE id=?').run(amount,order.id);
    db.prepare('INSERT INTO order_discounts (order_id,user_id,cash_session_id,delta_cents,reason) VALUES (?,?,?,?,?)')
      .run(order.id,user.id,activeSession(db),amount-order.discountCents,reason);
    return { amountCents: amount, previousCents: order.discountCents, reason };
  },
  append(db, order, data) { return { itemIds: addItems(db, order, data.items) }; },
  identity(db, order, data) {
    const values = identity(db, data);
    db.prepare('UPDATE orders SET customer_id=?,customer_name=?,table_label=?,takeaway=? WHERE id=?').run(...values, order.id);
    return { customerId: values[0], customerName: values[1], tableLabel: values[2], takeaway: Boolean(values[3]) };
  },
  edit(db, order, data) {
    const item = unit(order, data.itemId);
    if (['ready', 'delivered'].includes(item.status)) throw conflict('Esta unidade já foi preparada.');
    const details = checkAvailable(db, { ...data, productId: item.productId }, item);
    db.prepare('UPDATE order_items SET note=?,added_version=?,status=\'waiting\' WHERE id=?').run(details.note, order.version, item.id);
    db.prepare('DELETE FROM order_item_addons WHERE item_id=?').run(item.id);
    db.prepare('DELETE FROM order_item_modifiers WHERE item_id=?').run(item.id);
    itemOptions(db, item.id, details);
    ensurePendingStock(db);
    requireAffordable(db, order.id);
    return { itemId: item.id, previous: { status: item.status, note: item.note, addons: item.addons, modifiers: item.modifiers } };
  },
  kitchen(db, order, data, user) {
    const allowed = {
      preparing: ['waiting'],
      ready: ['waiting', 'preparing'],
      delivered: ['ready']
    };
    if (!Object.hasOwn(allowed, data.status)) throw invalid('Estado inválido.');
    const active = order.items.filter(item => item.status !== 'cancelled');
    const selected = data.itemId === undefined ? active : [unit(order, data.itemId)];
    if (data.status === 'delivered' && data.itemId === undefined &&
        selected.some(item => ['waiting', 'preparing'].includes(item.status))) {
      throw conflict('Marque todos os itens como prontos antes de entregar a comanda.');
    }
    const ids = selected.filter(item => allowed[data.status].includes(item.status)).map(item => item.id);
    if (!ids.length) throw conflict('O estado do pedido mudou. Atualize a fila.');
    const update = db.prepare('UPDATE order_items SET status=? WHERE id=?');
    for (const id of ids) {
      if (data.status === 'ready') consumePrepared(db, user, selected.find(item => item.id === id));
      update.run(data.status, id);
    }
    return { status: data.status, itemIds: ids };
  },
  pay(db, order, data, user) {
    if (!Array.isArray(data.payments) || !data.payments.length || data.payments.length > 8) throw invalid('Informe os pagamentos.');
    for (const p of data.payments) {
      if (!p || !methods.includes(p.method) || !positiveAmount(p.amountCents)) throw invalid('Forma ou valor inválido.');
      if (p.method === 'cash' && (!positiveAmount(p.tenderedCents) || p.tenderedCents < p.amountCents)) {
        throw invalid('O valor recebido em dinheiro é menor que a parcela.');
      }
    }
    if (data.payments.reduce((sum, p) => sum + p.amountCents, 0) > order.pendingCents) {
      throw conflict('Os pagamentos ultrapassam o saldo pendente.');
    }
    const session = requireSession(db, data.cashSessionId);
    const insert = db.prepare('INSERT INTO payments (order_id,user_id,method,amount_cents,tendered_cents,cash_session_id) VALUES (?,?,?,?,?,?)');
    return { paymentIds: data.payments.map(p => insert.run(order.id, user.id, p.method, p.amountCents,
      p.method === 'cash' ? p.tenderedCents : p.amountCents, session).lastInsertRowid) };
  },
  refund(db, order, data, user) {
    requireAdmin(user);
    const reason = cleanText(data.reason, 250);
    const payment = order.payments.find(row => row.id === data.paymentId);
    if (!reason || !payment || !positiveAmount(data.amountCents) || data.amountCents > payment.amountCents - payment.refundedCents) {
      throw invalid('Confira o pagamento, o valor e a justificativa do estorno.');
    }
    const session = requireSession(db, data.cashSessionId);
    if (payment.method === 'cash' && cashSummary(db, session).expectedCents < data.amountCents) {
      throw conflict('O dinheiro esperado na gaveta é insuficiente para este estorno.');
    }
    const row = db.prepare('INSERT INTO refunds (payment_id,user_id,amount_cents,reason,cash_session_id) VALUES (?,?,?,?,?)')
      .run(payment.id, user.id, data.amountCents, reason, session);
    if (order.closedAt) db.prepare('UPDATE orders SET closed_at=NULL WHERE id=?').run(order.id);
    return { refundId: row.lastInsertRowid, paymentId: payment.id, amountCents: data.amountCents, reason };
  },
  cancelItem(db, order, data, user) {
    requireAdmin(user);
    const item = unit(order, data.itemId);
    const reason = cleanText(data.reason, 250);
    if (!reason) throw invalid('Informe a justificativa do cancelamento.');
    db.prepare("UPDATE order_items SET status='cancelled' WHERE id=?").run(item.id);
    requireAffordable(db, order.id);
    return { itemId: item.id, reason, previousStatus: item.status };
  },
  cancel(db, order, data, user) {
    requireAdmin(user);
    const reason = cleanText(data.reason, 250);
    if (!reason) throw invalid('Informe a justificativa do cancelamento.');
    if (order.paidCents !== 0) throw conflict('Estorne os pagamentos antes de cancelar a comanda.');
    db.prepare("UPDATE order_items SET status='cancelled' WHERE order_id=?").run(order.id);
    db.prepare("UPDATE orders SET cancelled_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").run(order.id);
    return { reason };
  },
  close(db, order) {
    if (order.operational !== 'delivered' || order.pendingCents !== 0) {
      throw conflict('A comanda precisa estar entregue e sem saldo pendente para encerrar.');
    }
    db.prepare("UPDATE orders SET closed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").run(order.id);
    return {};
  }
};

export function mutateOrder(db, user, id, key, data) {
  if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{20,100}$/.test(key)) throw invalid('Identificador de operação inválido.');
  if (!data || Array.isArray(data) || typeof data !== 'object') throw invalid('Dados inválidos.');
  const fingerprint = createHash('sha256').update(JSON.stringify([id, data])).digest('hex');
  return transaction(db, () => {
    const previous = db.prepare('SELECT * FROM sync_operations WHERE key=?').get(key);
    if (previous) {
      if (previous.user_id !== user.id || previous.fingerprint !== fingerprint) throw conflict('Este identificador já foi usado em outra operação.');
      return orderDetail(db, previous.resource_id);
    }
    let order, detail;
    const action = id === null ? 'create' : data.action;
    if (id === null) {
      const result = db.prepare('INSERT INTO orders (created_by,customer_id,customer_name,table_label,takeaway,cash_session_id) VALUES (?,?,?,?,?,?)')
        .run(user.id, ...identity(db, data), activeSession(db));
      order = { id: result.lastInsertRowid, version: 1, items: [] };
      detail = { itemIds: addItems(db, order, data.items) };
    } else {
      if (typeof action !== 'string' || !Object.hasOwn(changes, action)) throw invalid('Ação inválida.');
      order = orderDetail(db, id);
      if (order.version !== data.version) throw conflict('Outro terminal alterou esta comanda. Confira a versão atual e tente novamente.');
      if (order.cancelledAt || (order.closedAt && action !== 'refund')) throw conflict('Esta comanda está encerrada.');
      order.version++;
      detail = changes[action](db, order, data, user);
      db.prepare('UPDATE orders SET version=? WHERE id=?').run(order.version, order.id);
    }
    record(db, order, user, action, detail);
    db.prepare('INSERT INTO sync_operations (key,user_id,fingerprint,resource_id) VALUES (?,?,?,?)')
      .run(key, user.id, fingerprint, order.id);
    return orderDetail(db, order.id);
  });
}
