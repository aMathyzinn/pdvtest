import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { openDatabase } from '../server/database/index.mjs';
import { createApp } from '../server/app.mjs';
import { hashPassword } from '../server/services/auth.mjs';

const db = openDatabase(':memory:');
const password = 'senha exclusiva dos testes';
let base, server, admin, operator, cashSessionId;
before(async () => {
  const insert = db.prepare('INSERT INTO users (username,display_name,role_id,password_hash) VALUES (?,?,?,?)');
  const hash = hashPassword(password);
  insert.run('admin', 'Gestão', 'admin', hash);
  insert.run('operador', 'Atendimento', 'operator', hash);
  server = createApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port + '/api/v1';
  admin = await login('admin');
  operator = await login('operador');
  cashSessionId = (await ok('/cash/actions', { action: 'open', openingCents: 10000 })).id;
});
after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  db.close();
});
async function login(username) {
  const r = await fetch(base + '/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  assert.equal(r.status, 200);
  return { Cookie: r.headers.get('set-cookie').split(';')[0], 'X-CSRF-Token': (await r.json()).csrf };
}
async function call(path, body, headers = operator, key = randomUUID(), method = body === undefined ? 'GET' : 'POST') {
  const response = await fetch(base + path, {
    method,
    headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, data: await response.json() };
}
async function ok(...args) {
  const { status, data } = await call(...args);
  assert.equal(status, 200, JSON.stringify(data));
  return data;
}
const create = (items, fields = {}) => ok('/orders', { items, ...fields });
const change = (order, action, data = {}, headers = operator, key) =>
  ok('/orders/' + order.id + '/actions', { action, version: order.version, cashSessionId, ...data }, headers, key);
const item = (productId, extra = {}) => ({ productId, ...extra });

test('totais oficiais por unidade e snapshots históricos de produto e adicionais', async () => {
  const one = await create([item(1), item(1), item(12)]);
  assert.equal(one.totalCents, 3500);
  const two = await create([item(2, { addonIds: [1,2] }), item(11)]);
  assert.equal(two.totalCents, 2400);
  const three = await create([item(8), item(9), item(14), item(14)]);
  assert.equal(three.totalCents, 2600);
  db.exec('UPDATE products SET price_cents=1800 WHERE id=1; UPDATE addons SET price_cents=500 WHERE id=1');
  try {
    assert.equal((await ok('/orders/' + one.id)).totalCents, 3500);
    const edit = await change(two, 'edit', { itemId: two.items[0].id, addonIds: [1,2], note: 'Cortar ao meio' });
    assert.equal(edit.totalCents, 2400);
    assert.deepEqual(edit.items[0].addons.map(row => row.priceCents), [400,200]);
  } finally { db.exec('UPDATE products SET price_cents=1600 WHERE id=1; UPDATE addons SET price_cents=400 WHERE id=1'); }
});

test('personalizações por unidade, cliente recorrente e atualização da cozinha', async () => {
  assert.equal((await call('/admin/products/1/modifiers', { names: ['Cebola'] }, operator, undefined, 'PUT')).status, 403);
  await ok('/admin/products/1/modifiers', { names: ['Cebola'] }, admin, undefined, 'PUT');
  const menu = await ok('/menu');
  const modifier = menu.modifiers.find(row => row.productId === 1);
  const customer = await ok('/customers', { name: 'Cliente de teste' });
  const initial = await create([
    item(1, { addonIds: [3], modifierIds: [modifier.id] }),
    item(1, { addonIds: [2], note: 'Cortar ao meio' }),
    item(1)
  ], { customerId: customer.id, tableLabel: '2', takeaway: true });
  assert.equal(initial.customerName, customer.name);
  assert.deepEqual(initial.items.map(row => [row.addons.map(addon => addon.id), row.modifiers.length, row.note]), [
    [[3],1,''], [[2],0,'Cortar ao meio'], [[],0,'']
  ]);
  const preparing = await change(initial, 'kitchen', { status: 'preparing' });
  const edited = await change(preparing, 'edit', { itemId: preparing.items[1].id, addonIds: [2], note: 'Pão bem tostado' });
  assert.equal(edited.items[1].status, 'waiting');
  const appended = await change(edited, 'append', { items: [item(12)] });
  const queue = await ok('/orders?scope=kitchen');
  assert.ok(queue.orders.find(row => row.id === initial.id).items.some(row => row.addedVersion === appended.version));
  const part = await change(appended, 'kitchen', { status: 'ready', itemId: appended.items[0].id });
  assert.equal(part.items[0].status, 'ready');
  assert.equal(part.operational, 'waiting');
  assert.ok((await ok('/orders/' + initial.id + '/events')).events.some(event => event.action === 'edit'));
});

test('troco, pagamento parcial, misto, entrega e estorno permanecem independentes', async () => {
  const cashOrder = await create([item(1), item(1), item(12)]);
  const cash = await change(cashOrder, 'pay', { payments: [{ method: 'cash', amountCents: 3500, tenderedCents: 5000 }] });
  assert.equal(cash.payments[0].changeCents, 1500);
  assert.equal(cash.financial, 'paid');
  assert.equal(cash.operational, 'waiting');
  const ref = await create([item(1), item(1), item(2), item(11)]);
  assert.equal(ref.totalCents, 5000);
  const ready = await change(ref, 'kitchen', { status: 'ready' });
  const delivered = await change(ready, 'kitchen', { status: 'delivered' });
  assert.equal(delivered.financial, 'pending');
  assert.equal((await call('/orders/' + delivered.id + '/actions', { action: 'close', version: delivered.version })).status, 409);
  const partial = await change(delivered, 'pay', { payments: [{ method: 'pix', amountCents: 3000 }] });
  assert.equal(partial.financial, 'partial');
  assert.equal(partial.pendingCents, 2000);
  const rest = await change(partial, 'pay', { payments: [{ method: 'cash', amountCents: 2000, tenderedCents: 2000 }] });
  assert.equal(rest.pendingCents, 0);
  const closed = await change(rest, 'close');
  assert.ok(closed.closedAt);
  assert.ok((await ok('/orders?scope=history')).orders.some(order => order.id === closed.id));
  assert.equal((await call('/orders/' + closed.id + '/actions', { action: 'refund', version: closed.version,
    paymentId: closed.payments[0].id, amountCents: 3000, reason: 'Solicitação do cliente' })).status, 403);
  const refunded = await change(closed, 'refund', { paymentId: closed.payments[0].id, amountCents: 3000, reason: 'Solicitação do cliente' }, admin);
  assert.equal(refunded.pendingCents, 3000);
  assert.equal(refunded.operational, 'delivered');
  assert.equal(refunded.closedAt, null);
});

test('reenvios e gravações concorrentes não duplicam pedidos nem pagamentos', async () => {
  const key = randomUUID(), data = { items: [item(2)] };
  const responses = await Promise.all([0,1,2,3].map(() => ok('/orders', data, operator, key)));
  assert.equal(new Set(responses.map(order => order.id)).size, 1);
  assert.equal(db.prepare('SELECT count(*) AS total FROM orders WHERE id=?').get(responses[0].id).total, 1);
  assert.equal((await call('/orders', { items: [item(1)] }, operator, key)).status, 409);
  const order = responses[0];
  const path = '/orders/' + order.id + '/actions';
  const pay = { action: 'pay', version: order.version, cashSessionId, payments: [{ method: 'pix', amountCents: 600 }, { method: 'debit', amountCents: 500 }] };
  const paymentKey = randomUUID();
  const paid = await Promise.all([0,1,2].map(() => ok(path, pay, operator, paymentKey)));
  assert.equal(paid[0].pendingCents, 0);
  assert.equal((await ok('/orders/' + order.id)).payments.length, 2);
  assert.equal((await call(path, { action: 'append', version: order.version, items: [item(12)] })).status, 409);
  const current = paid[0];
  const revisions = await Promise.all([0,1].map(() => call(path, { action: 'append', version: current.version, items: [item(12)] })));
  assert.deepEqual(revisions.map(result => result.status).sort(), [200,409]);
});

test('rejeita gravações parciais, protege cancelamentos e audita justificativa', async () => {
  const count = db.prepare('SELECT count(*) AS total FROM orders').get().total;
  assert.equal((await call('/orders', { items: [item(1), item(9999)] })).status, 409);
  assert.equal(db.prepare('SELECT count(*) AS total FROM orders').get().total, count);
  const order = await create([item(1), item(12)]);
  const path = '/orders/' + order.id + '/actions';
  assert.equal((await call(path, { action: 'pay', version: order.version, payments: [
    { method: 'pix', amountCents: 1000 }, { method: 'cash', amountCents: 800, tenderedCents: 500 }
  ] })).status, 400);
  assert.equal((await ok('/orders/' + order.id)).payments.length, 0);
  const cancellation = { action: 'cancelItem', version: order.version, itemId: order.items[0].id, reason: 'Pedido alterado' };
  assert.equal((await call(path, cancellation)).status, 403);
  const amended = await ok(path, cancellation, admin);
  assert.equal(amended.totalCents, 300);
  const cancelled = await change(amended, 'cancel', { reason: 'Cliente desistiu' }, admin);
  assert.equal(cancelled.operational, 'cancelled');
  assert.equal(cancelled.totalCents, 0);
  assert.equal((await ok('/orders/' + order.id + '/events')).events[0].detail.reason, 'Cliente desistiu');
});
