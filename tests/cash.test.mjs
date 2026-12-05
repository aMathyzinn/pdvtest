import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { openDatabase } from '../server/database/index.mjs';
import { createApp } from '../server/app.mjs';
import { hashPassword } from '../server/services/auth.mjs';
import { businessDate } from '../server/services/cash.mjs';

test('concilia turnos, estornos, despesas, CSV e valores por competência e recebimento', async () => {
  const db = openDatabase(':memory:');
  const password = 'senha exclusiva dos testes';
  const add = db.prepare('INSERT INTO users (username,display_name,role_id,password_hash) VALUES (?,?,?,?)');
  const hash = hashPassword(password);
  add.run('gestor','Gestão','admin',hash);
  add.run('operador','Atendimento','operator',hash);
  const server = createApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/api/v1';
  async function login(username) {
    const response = await fetch(url + '/session', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }) });
    assert.equal(response.status, 200);
    return { cookie: response.headers.get('set-cookie').split(';')[0], 'X-CSRF-Token': (await response.json()).csrf };
  }
  try {
    const admin = await login('gestor'), operator = await login('operador');
    async function send(path, body, headers = operator, expected = 200, key = randomUUID()) {
      const reply = await fetch(url + path, { method: body ? 'POST' : 'GET',
        headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: body ? JSON.stringify(body) : undefined });
      const text = await reply.text();
      assert.equal(reply.status, expected, text);
      return reply.headers.get('content-type').includes('json') ? JSON.parse(text) : text;
    }
    const pay = (order, session, payments, expected) => send('/orders/' + order.id + '/actions',
      { action: 'pay', version: order.version, cashSessionId: session, payments }, operator, expected);
    const legacy = await send('/orders', { items: [{ productId: 1 }] });
    const pix = [{ method: 'pix', amountCents: 1600 }];
    await pay(legacy, null, pix, 409);
    const openKey = randomUUID(), opening = { action: 'open', openingCents: 2000 };
    const first = await send('/cash/actions', opening, operator, 200, openKey);
    assert.deepEqual(await send('/cash/actions', opening, operator, 200, openKey), first);
    await send('/cash/actions', opening, admin, 409);
    await pay(legacy, first.id, pix);
    const order = await send('/orders', { items: [{ productId: 1, addonIds: [1] }, { productId: 12 }] });
    const paid = await pay(order, first.id, [{ method: 'cash', amountCents: 1300, tenderedCents: 2000 }, { method: 'debit', amountCents: 1000 }]);
    assert.equal(paid.payments[0].changeCents, 700);
    const supply = { action: 'move', kind: 'supply', sessionId: first.id, amountCents: 700, description: 'Troco inicial extra' };
    const supplyKey = randomUUID();
    await send('/cash/actions', supply, operator, 200, supplyKey);
    await send('/cash/actions', supply, operator, 200, supplyKey);
    await send('/cash/actions', { action: 'move', kind: 'withdrawal', sessionId: first.id, amountCents: 800, description: 'Sangria' });
    const expense = { categoryId: 1, amountCents: 500, method: 'cash', fromDrawer: true, sessionId: first.id, expenseDate: businessDate(), description: '=SOMA(1;2)' };
    await send('/admin/expenses', expense, operator, 403);
    await send('/admin/expenses', expense, admin);
    await send('/admin/expenses', { ...expense, categoryId: 3, amountCents: 200, method: 'pix', fromDrawer: false, description: 'Gás' }, admin);
    const turn = await send('/cash/sessions/' + first.id);
    assert.equal(turn.soldCents, 2300);
    assert.equal(turn.receivedCents, 3900);
    assert.equal(turn.expensesCents, 500);
    assert.equal(turn.expectedCents, 2700);
    assert.equal(turn.movements.length, 2);
    const close = { action: 'close', sessionId: first.id, expectedCents: turn.expectedCents, countedCents: 2600 };
    await send('/cash/actions', { ...close, expectedCents: 2800 }, operator, 409);
    const closingKey = randomUUID();
    await send('/cash/actions', close, operator, 200, closingKey);
    await send('/cash/actions', close, operator, 200, closingKey);
    const frozen = await send('/cash/sessions/' + first.id);
    assert.equal(frozen.expectedCents, 2700);
    assert.equal(frozen.differenceCents, -100);
    assert.ok(frozen.closedAt);
    const next = await send('/cash/actions', { action: 'open', openingCents: 2000 });
    const pending = await send('/orders', { items: [{ productId: 14 }] });
    await pay(pending, first.id, [{ method: 'pix', amountCents: 300 }], 409);
    await send('/orders/' + paid.id + '/actions', { action: 'refund', version: paid.version,
      cashSessionId: next.id, amountCents: 400, paymentId: paid.payments[0].id, reason: 'Devolução parcial' }, admin);
    const second = await send('/cash/sessions/' + next.id);
    assert.equal(second.expectedCents, 1600);
    assert.equal(second.refundedCents, 400);
    assert.equal(second.receivedCents, -400);
    assert.deepEqual(await send('/cash/sessions/' + first.id), frozen);
    await send('/admin/reports', undefined, operator, 403);
    const report = await send('/admin/reports', undefined, admin);
    assert.equal(report.grossCents, 4200);
    assert.equal(report.netSalesCents, 3800);
    assert.equal(report.receivedCents, 3500);
    assert.equal(report.pendingCents, 700);
    assert.equal(report.expensesCents, 700);
    assert.equal(report.inventoryExpensesCents, 500);
    assert.equal(report.operatingExpensesCents, 200);
    assert.equal(report.flowCents, 2800);
    assert.equal(report.grossProfitCents, null);
    assert.equal(report.operatingResultCents, null);
    const reportsCsv = await send('/admin/reports/financial.csv', undefined, admin);
    assert.match(reportsCsv, /'=SOMA/);
    const sales = await send('/admin/reports/sales.csv', undefined, admin);
    assert.match(sales, /X-Tudo/);
    const cashCsv = await send('/cash/sessions/' + first.id + '/export.csv');
    assert.match(cashCsv, /"Diferença \(centavos\)";"-100"/);
    const yesterday = await send('/admin/reports?period=yesterday', undefined, admin);
    assert.equal(yesterday.grossCents, 0);
    await send('/admin/reports?period=custom&from=2026-02-30&to=2026-03-01', undefined, admin, 400);
    assert.equal(businessDate(new Date('2026-12-05T02:59:59Z')), '2026-12-04');
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
});
