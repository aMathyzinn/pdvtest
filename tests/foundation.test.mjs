import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { before, after, test } from 'node:test';
import { parse } from 'acorn';
import { chromium } from 'playwright-core';
import { openDatabase } from '../server/database/index.mjs';
import { createApp } from '../server/app.mjs';
import { hashPassword } from '../server/services/auth.mjs';

const password = 'senha exclusiva dos testes';
const temp = mkdtempSync(join(tmpdir(), 'paulinho-'));
const filename = join(temp, 'test.sqlite');
let db, server, base;
before(async () => {
  db = openDatabase(filename);
  const insert = db.prepare('INSERT INTO users (username,display_name,role_id,password_hash) VALUES (?,?,?,?)');
  const hash = hashPassword(password);
  insert.run('operador', 'Operador de teste', 'operator', hash);
  insert.run('gestao', 'Gestão de teste', 'admin', hash);
  server = createApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
  if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  db?.close();
  rmSync(temp, { recursive: true, force: true });
});
function request(path, options) { return fetch(base + '/api/v1' + path, options); }
async function login(username) {
  const response = await request('/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ username, password })
  });
  assert.equal(response.status, 200);
  const rawCookie = response.headers.get('set-cookie');
  assert.match(rawCookie, /HttpOnly/);
  assert.match(rawCookie, /SameSite=Lax/);
  return { cookie: rawCookie.split(';')[0], csrf: (await response.json()).csrf };
}

test('migrações preservam os dados e preços oficiais após reabrir o banco', () => {
  const reopened = openDatabase(filename);
  try {
    assert.equal(reopened.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    assert.equal(reopened.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(reopened.prepare('PRAGMA foreign_key_check').all(), []);
    assert.deepEqual(reopened.prepare('SELECT price_cents FROM products ORDER BY id').all().map(row => row.price_cents),
      [1600,1100,1100,1100,900,700,1100,1300,700,900,700,300,1000,300]);
    assert.deepEqual(reopened.prepare('SELECT price_cents FROM addons ORDER BY id').all().map(row => row.price_cents),
      [400,200,200,200,200,200]);
    assert.equal(reopened.prepare('SELECT count(*) AS total FROM users').get().total, 2);
    assert.throws(() => reopened.prepare("INSERT INTO products (sku,category_id,name,price_cents) VALUES ('bad',1,'Invalido',-1)").run());
  } finally { reopened.close(); }
});

test('API exige sessão, filtra indisponíveis, aplica perfil e invalida login após sair', async () => {
  assert.equal((await request('/menu')).status, 401);
  const { cookie, csrf } = await login('operador');
  assert.equal((await request('/admin/products', { headers: { cookie } })).status, 403);
  db.exec('UPDATE products SET active=0 WHERE id=14');
  try {
    const menu = await (await request('/menu', { headers: { cookie } })).json();
    assert.equal(menu.products.length, 13);
    assert.equal(menu.addons.length, 6);
    assert.equal(menu.products[0].name, 'X-Tudo');
    assert.equal(menu.products.find(product => product.id === 14), undefined);
  } finally { db.exec('UPDATE products SET active=1 WHERE id=14'); }
  const admin = await login('gestao');
  assert.equal((await request('/admin/products', { headers: { cookie: admin.cookie } })).status, 200);
  const options = { method: 'DELETE', headers: { cookie, 'Content-Type': 'application/json' }, body: '{}' };
  assert.equal((await request('/session', options)).status, 403);
  options.headers['X-CSRF-Token'] = csrf;
  assert.equal((await request('/session', options)).status, 200);
  assert.equal((await request('/session', { headers: { cookie } })).status, 401);
});

test('bloqueia origem alheia, JSON incorreto e credenciais inválidas', async () => {
  const headers = { 'Content-Type': 'application/json' };
  assert.equal((await request('/session', { method: 'POST', headers: { ...headers, Origin: 'http://foreign.invalid' }, body: '{}' })).status, 403);
  assert.equal((await request('/session', { method: 'POST', headers, body: '{' })).status, 400);
  assert.equal((await request('/session', { method: 'POST', headers, body: JSON.stringify({ username: 'operador', password: 'incorreta também' }) })).status, 401);
});

test('bundle legado analisa como ES5 e cada produto tem JPEG local', () => {
  for (const file of ['pos.js', 'orders.js', 'cash.js', 'admin.js', 'offline-store.js']) parse(readFileSync('apps/pos-legacy/js/' + file, 'utf8'), { ecmaVersion: 5 });
  for (const { url } of db.prepare('SELECT url FROM product_images').all()) {
    const jpeg = readFileSync('apps/pos-legacy' + url);
    assert.equal(jpeg.readUInt16BE(0), 0xffd8);
    assert.ok(jpeg.length < 35000);
  }
});

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;

test('Chrome com toque: login, categorias, rascunho, restauração, tablet e celular',
  { skip: !executablePath || !existsSync(executablePath) }, async () => {
    const browser = await chromium.launch({ executablePath, headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      await page.goto(base);
      await page.getByLabel('Usuário').fill('operador');
      await page.getByLabel('Senha').fill(password);
      await page.getByRole('button', { name: 'Entrar' }).tap();
      await page.getByRole('button', { name: 'Caixa', exact: true }).tap();
      await page.getByLabel('Saldo inicial em dinheiro').fill('20,00');
      await page.getByRole('button', { name: 'Confirmar abertura' }).tap();
      await page.getByText('Caixa aberto', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Atendimento', exact: true }).tap();
      await page.evaluate(() => {
        let started;
        document.getElementById('products').addEventListener('click', () => { started = performance.now(); }, true);
        new MutationObserver(() => {
          if (started !== undefined) { window.firstTapMs = performance.now() - started; started = undefined; }
        }).observe(document.getElementById('total'), { childList: true });
      });
      await page.getByRole('button', { name: 'Adicionar X-Tudo,' }).tap();
      const tapMs = await page.evaluate(() => window.firstTapMs);
      assert.ok(Number.isFinite(tapMs));
      if (process.env.PL_TEST_PERFORMANCE) console.log('Seleção local, clique a alteração do total no DOM: ' + tapMs.toFixed(2) + ' ms');
      await page.getByRole('button', { name: 'Adicionar X-Tudo,' }).tap();
      await page.getByRole('button', { name: 'Bebidas', exact: true }).tap();
      await page.getByRole('button', { name: 'Adicionar Guaravita' }).tap();
      assert.equal(await page.locator('#total').textContent(), 'R$ 35,00');
      await page.reload();
      await page.waitForFunction(() => document.getElementById('total').textContent === 'R$ 35,00');
      assert.equal(await page.evaluate(() => {
        const box = document.querySelector('.brand').getBoundingClientRect();
        return Math.abs((box.left + box.right) / 2 - innerWidth / 2) < 2;
      }), true);
      assert.equal(await page.evaluate(() => [...document.querySelectorAll('#products img')].length), 14);
      await page.evaluate(() => Promise.all([...document.querySelectorAll('#products img')].map(image => image.decode())));
      if (process.env.PL_TEST_SCREENSHOTS) await page.screenshot({ path: join(process.env.PL_TEST_SCREENSHOTS, 'paulinho-tablet.png') });
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (process.env.PL_TEST_SCREENSHOTS) await page.screenshot({ path: join(process.env.PL_TEST_SCREENSHOTS, 'paulinho-mobile.png') });
      await page.locator('#counter-launch').tap();
      await page.locator('#counter-compose').tap();
      await page.getByRole('button', { name: 'Personalizar', exact: true }).first().tap();
      await page.getByLabel('Unidade de X-Tudo').selectOption('1');
      await page.getByLabel('Observação').fill('Cortar ao meio');
      await page.getByRole('button', { name: 'Salvar personalização' }).tap();
      await page.getByText('Unidade 2: Cortar ao meio').waitFor();
      await page.route('**/api/v1/orders', async route => {
        const saved = await route.fetch();
        assert.equal(saved.status(), 200);
        await route.abort();
      }, { times: 1 });
      await page.getByRole('button', { name: 'Registrar pedido' }).tap();
      await page.getByText('Envio sem confirmação.', { exact: false }).waitFor({ state: 'attached' });
      await page.reload();
      await page.getByRole('button', { name: 'Pedidos na fila (1)' }).tap();
      await page.getByRole('button', { name: 'Tentar sincronizar' }).tap();
      await page.getByText('Todos os pedidos foram confirmados.').waitFor();
      await page.getByRole('button', { name: 'Comandas', exact: true }).tap();
      await page.getByRole('button', { name: 'Abrir #1', exact: true }).tap();
      assert.equal(db.prepare('SELECT count(*) AS total FROM orders').get().total, 1);
      await page.getByRole('button', { name: 'Registrar pagamento' }).tap();
      await page.getByLabel('Forma de pagamento').selectOption('cash');
      await page.getByRole('button', { name: 'R$ 50,00', exact: true }).tap();
      await page.getByText('Troco R$ 15,00', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Confirmar recebimento' }).tap();
      await page.getByText('Aguardando preparo · Pago', { exact: true }).waitFor();
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.getByRole('button', { name: 'Atendimento', exact: true }).tap();
      await page.locator('#counter-queue-list').getByText('Cortar ao meio', { exact: true }).waitFor();
      if (process.env.PL_TEST_SCREENSHOTS) await page.screenshot({ path: join(process.env.PL_TEST_SCREENSHOTS, 'paulinho-balcao.png') });
      await page.getByRole('button', { name: 'Centralizar', exact: true }).tap();
      await page.getByRole('dialog', { name: 'Painel do balcão' }).waitFor();
      if (process.env.PL_TEST_SCREENSHOTS) await page.screenshot({ path: join(process.env.PL_TEST_SCREENSHOTS, 'paulinho-painel-central.png') });
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Iniciar preparo da comanda #1', exact: true }).tap();
      await page.getByText(/min · Em preparo/).waitFor();
      await page.getByRole('button', { name: 'Marcar pronto da comanda #1', exact: true }).tap();
      await page.getByRole('button', { name: 'Entregar da comanda #1', exact: true }).tap();
      await page.getByText('Nenhum pedido aguardando preparo ou entrega.').waitFor();
      await page.getByRole('button', { name: 'Comandas', exact: true }).tap();
      await page.getByRole('button', { name: 'Abrir #1', exact: true }).tap();
      await page.getByRole('button', { name: 'Encerrar comanda' }).tap();
      await page.getByText('Operação confirmada.', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Histórico', exact: true }).tap();
      await page.getByRole('button', { name: 'Abrir #1', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Caixa', exact: true }).tap();
      await page.getByRole('button', { name: 'Fechar caixa', exact: true }).tap();
      await page.getByLabel('Dinheiro contado').fill('54,00');
      await page.getByText('Diferença −R$ 1,00', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Confirmar fechamento' }).tap();
      await page.getByText('Caixa fechado', { exact: true }).waitFor();
      await page.getByRole('button', { name: /Caixa #1 ·/ }).tap();
      await page.getByText('Diferença de caixa', { exact: true }).waitFor();
      if (process.env.PL_TEST_SCREENSHOTS) await page.screenshot({ path: join(process.env.PL_TEST_SCREENSHOTS, 'paulinho-caixa.png') });
      await page.getByRole('button', { name: 'Sair', exact: true }).tap();
      await page.getByRole('button', { name: 'Entrar' }).waitFor();
      await page.getByLabel('Usuário').fill('gestao');
      await page.getByLabel('Senha').fill(password);
      await page.getByRole('button', { name: 'Entrar' }).tap();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole('button', { name: 'Gestão', exact: true }).tap();
      await page.getByRole('link', { name: 'Exportar financeiro em CSV' }).waitFor();
      await page.getByRole('button', { name: 'Registrar despesa' }).tap();
      await page.getByLabel('Categoria', { exact: true }).selectOption('3');
      await page.getByLabel('Valor', { exact: true }).fill('8,50');
      await page.getByLabel('Descrição', { exact: true }).fill('Gás de teste');
      await page.getByRole('button', { name: 'Confirmar despesa' }).tap();
      await page.getByText('Gás de teste', { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (process.env.PL_TEST_SCREENSHOTS) await page.screenshot({ path: join(process.env.PL_TEST_SCREENSHOTS, 'paulinho-gestao.png') });
      await page.getByRole('button', { name: 'Estoque', exact: true }).tap();
      await page.getByLabel('Unidade de medida', { exact: true }).fill('un');
      await page.getByLabel('Nome', { exact: true }).fill('Pão de teste no browser');
      await page.getByRole('button', { name: 'Salvar ingrediente' }).tap();
      await page.getByRole('cell', { name: 'Pão de teste no browser' }).waitFor();
      await page.getByRole('button', { name: 'Configurações', exact: true }).tap();
      await page.getByRole('button', { name: 'Categorias', exact: true }).tap();
      await page.getByLabel('Nome', { exact: true }).fill('Categoria de teste no browser');
      await page.getByRole('button', { name: 'Salvar cadastro' }).tap();
      await page.getByRole('option', { name: 'Categoria de teste no browser' }).waitFor({ state: 'attached' });
      await page.getByRole('button', { name: 'Atendimento', exact: true }).tap();
      await context.setOffline(true);
      await page.getByRole('button', { name: 'Adicionar X-Bacon,' }).tap();
      await page.locator('#counter-launch').tap();
      await page.getByRole('button', { name: 'Registrar pedido' }).tap();
      await page.getByRole('button', { name: 'Pedidos na fila (1)' }).waitFor();
      await page.getByRole('button', { name: 'Adicionar X-Egg,' }).tap();
      await page.locator('#counter-launch').tap();
      await page.getByRole('button', { name: 'Registrar pedido' }).tap();
      await page.getByRole('button', { name: 'Pedidos na fila (2)' }).waitFor();
      await context.setOffline(false);
      const queueButton = page.getByRole('button', { name: 'Pedidos na fila (2)' });
      if (await queueButton.isVisible()) await queueButton.tap();
      await page.waitForFunction(() => !Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).some(key => key.startsWith('pl-order-queue-')), null, { timeout: 18000 });
      assert.equal(db.prepare('SELECT count(*) AS total FROM orders').get().total, 3);
      assert.deepEqual(db.prepare('SELECT name FROM order_items WHERE order_id>1 ORDER BY id').all().map(row => row.name), ['X-Bacon','X-Egg']);
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.getByRole('button', { name: 'Atendimento', exact: true }).tap();
      await page.locator('#counter-orders').tap();
      await page.getByRole('button', { name: 'Iniciar preparo da comanda #2', exact: true }).tap();
      await page.getByText(/min · Em preparo/).waitFor();
      await page.getByRole('button', { name: 'Adicionar itens da comanda #2', exact: true }).tap();
      await page.getByRole('button', { name: 'Adicionar X-Tudo,' }).tap();
      await page.getByRole('button', { name: 'Novo pedido', exact: true }).tap();
      await page.getByRole('button', { name: 'Cachorros-quentes', exact: true }).tap();
      await page.getByRole('button', { name: 'Adicionar Cachorro-quente de salsicha,', exact: false }).tap();
      await page.reload();
      await page.waitForFunction(() => document.getElementById('total').textContent === 'R$ 11,00');
      await page.locator('#counter-orders').tap();
      await page.getByRole('button', { name: /Retomar Comanda #2/ }).tap();
      assert.equal(await page.locator('#total').textContent(), 'R$ 16,00');
      await page.getByRole('button', { name: 'Enviar novos itens', exact: true }).tap();
      await page.getByText('Novo item', { exact: true }).waitFor();
      assert.deepEqual(db.prepare('SELECT name,status FROM order_items WHERE order_id=2 ORDER BY id').all().map(row => [row.name, row.status]), [
        ['X-Bacon','preparing'], ['X-Tudo','waiting']
      ]);
      await page.getByRole('button', { name: /Retomar Novo pedido/ }).tap();
      assert.equal(await page.locator('#total').textContent(), 'R$ 11,00');
      await page.getByRole('button', { name: 'Limpar', exact: true }).tap();
      if (process.env.PL_TEST_PERFORMANCE) {
        await page.getByRole('button', { name: 'Atendimento', exact: true }).tap();
        await page.getByRole('button', { name: 'Hambúrgueres', exact: true }).tap();
        await page.getByRole('button', { name: 'Adicionar X-Tudo,' }).tap();
        await page.route('**/api/v1/orders', async route => {
          await new Promise(resolve => setTimeout(resolve,350));
          await route.continue();
        }, { times: 1 });
        await page.evaluate(() => {
          const notice = document.getElementById('draft-status');
          let start;
          document.getElementById('submit-order').addEventListener('click', () => { start = performance.now(); }, true);
          new MutationObserver(() => {
            if (start !== undefined && /registrada/.test(notice.textContent)) window.orderConfirmationMs = performance.now() - start;
          }).observe(notice, { childList: true });
        });
        await page.getByRole('button', { name: 'Registrar pedido' }).tap();
        await page.waitForFunction(() => Number.isFinite(window.orderConfirmationMs));
        const confirm = await page.evaluate(() => window.orderConfirmationMs);
        console.log('Registro, clique a confirmação do servidor no DOM com atraso artificial de 350 ms: ' + confirm.toFixed(2) + ' ms');
        assert.equal(db.prepare('SELECT count(*) AS total FROM orders').get().total, 4);
      }
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });

test('Chrome recupera cardápio e fila em recarga offline e confirma pedidos após reautenticar a sessão',
  { skip: !executablePath || !existsSync(executablePath) }, async () => {
    const browser = await chromium.launch({ executablePath, headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      const before = db.prepare('SELECT count(*) AS total, COALESCE(MAX(id),0) AS last FROM orders').get();
      const ticket = id => page.locator('#counter-queue-list article').filter({ has: page.getByRole('heading', { name: '#' + id, exact: true }) });
      await page.goto(base);
      await page.getByLabel('Usuário').fill('operador');
      await page.getByLabel('Senha').fill(password);
      await page.getByRole('button', { name: 'Entrar' }).tap();
      await page.getByRole('button', { name: 'Adicionar X-Tudo,' }).tap();
      await page.getByRole('button', { name: 'Registrar pedido', exact: true }).tap();
      await ticket(before.last + 1).getByText('1 × X-Tudo', { exact: true }).waitFor();
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      const cached = await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('pl-offline-')).map(key => JSON.parse(localStorage.getItem(key))));
      assert.ok(cached.some(value => Array.isArray(value.products)));
      assert.ok(cached.some(value => Array.isArray(value.orders)));
      assert.ok(!JSON.stringify(cached).includes(password));
      assert.ok(!JSON.stringify(cached).includes('"csrf"'));
      assert.ok(!JSON.stringify(cached).includes('"payments"'));
      await context.setOffline(true);
      await page.reload();
      await page.getByText('Modo local. Novos pedidos', { exact: false }).waitFor();
      await ticket(before.last + 1).getByText('1 × X-Tudo', { exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Caixa', exact: true }).isVisible(), false);
      assert.equal(await page.getByRole('button', { name: /Marcar pronto/ }).isVisible(), false);
      await page.getByRole('button', { name: 'Adicionar X-Burger,' }).tap();
      await page.getByRole('button', { name: 'Registrar pedido', exact: true }).tap();
      await page.getByRole('button', { name: 'Pedidos na fila (1)' }).waitFor();
      assert.equal(db.prepare('SELECT count(*) AS total FROM orders').get().total, before.total + 1);
      await context.setOffline(false);
      await page.getByRole('button', { name: 'Caixa', exact: true }).waitFor({ timeout: 16000 });
      await ticket(before.last + 2).getByText('1 × X-Burger', { exact: true }).waitFor();
      assert.equal(db.prepare('SELECT count(*) AS total FROM orders').get().total, before.total + 2);
      await page.getByRole('button', { name: 'Sair', exact: true }).tap();
    } finally { await browser.close(); }
  });
