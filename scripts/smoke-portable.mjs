import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { randomUUID } from 'node:crypto';

const root = resolve('dist/portable');
const http = createServer(async (req, res) => {
  const path = resolve(root, '.' + (req.url === '/' ? '/index.html' : req.url));
  try {
    if (!path.startsWith(root + sep)) throw Error();
    const bytes = await readFile(path);
    res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg':'image/svg+xml', '.jpg':'image/jpeg' })[extname(path)]);
    res.end(bytes);
  } catch { res.writeHead(404).end(); }
}).listen(0, '127.0.0.1');
await once(http, 'listening');
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', executablePath: process.env.CHROME_PATH || undefined });
  const errors = [], network = [];
  async function terminal() {
    const ctx = await browser.newContext();
    await ctx.addInitScript(() => {
      // The legacy target has neither WebAssembly nor native BigInt.
      window.WebAssembly = undefined;
      window.BigInt = undefined;
    });
    await ctx.route('**/api/**', route => { network.push(route.request().url()); return route.abort(); });
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', e => { errors.push(e.message); console.error(e); });
    await page.goto('http://127.0.0.1:' + http.address().port);
    return page;
  }
  const page = await terminal();
  const credentials = { username: 'teste', password: 'senha local de teste' };
  async function login(p) {
    await p.locator('#username').fill(credentials.username);
    await p.locator('#password').fill(credentials.password);
    await p.locator('#login-button').click();
    await p.locator('[data-product]').first().waitFor();
  }
  await page.locator('#setup-brand').fill('Lanches de teste');
  await login(page);
  assert.equal(await page.locator('#brand-name').innerText(), 'Lanches de teste');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.context().setOffline(true);
  await page.reload();
  await page.locator('button[data-product="1"]').waitFor();
  async function api(p, method, path, body, key = randomUUID(), expected = 200) {
    const [code, data] = await p.evaluate(args => new Promise(resolve => window.PLPortable.api(...args.slice(0,3), (code,data) => resolve([code,data]), args[3])), [method,path,body,key]);
    assert.equal(code, expected, JSON.stringify(data));
    return data;
  }
  const cash = await api(page, 'POST','/cash/actions', { action:'open',openingCents:0 });
  await page.locator('button[data-product="1"]').first().click();
  await page.locator('#submit-order').click();
  await page.waitForFunction(() => document.querySelector('#draft-status').textContent.indexOf('registrada') >= 0);
  let order = await api(page,'GET','/orders/1');
  assert.equal(order.totalCents,1600);
  const change = (action, fields) => api(page,'POST','/orders/1/actions',{action,version:order.version,cashSessionId:cash.id,...fields});
  order = await change('kitchen',{status:'ready'});
  order = await change('kitchen',{status:'delivered'});
  const payments = [{method:'cash',amountCents:1600,tenderedCents:2000}];
  order = await change('pay',{payments});
  assert.equal(order.payments[0].changeCents,400);
  order = await change('refund',{paymentId:order.payments[0].id,amountCents:1600,reason:'Teste'});
  order = await change('pay',{payments});
  order = await change('close',{});
  await api(page,'POST','/cash/actions',{action:'close',sessionId:cash.id,expectedCents:1600,countedCents:1600});
  await page.reload();
  assert.equal((await api(page,'GET','/orders/1')).closedAt,order.closedAt);
  const download = page.waitForEvent('download');
  await page.evaluate(() => window.PLPortable.backup());
  const file = await (await download).path();
  const clean = await terminal();
  await clean.locator('input[type=file]').setInputFiles(file);
  await clean.locator('#login-button').filter({hasText:'Entrar'}).waitFor();
  await login(clean);
  assert.equal((await api(clean,'GET','/orders/1')).closedAt,order.closedAt);
  assert.equal((await api(clean,'GET','/cash/sessions/1')).differenceCents,0);
  // Force quota failure and verify the rejected change didn't survive a retry.
  await clean.evaluate(() => {
    window.originalSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'paulinho-portable-v1') throw new DOMException('quota','QuotaExceededError');
      return window.originalSet.call(this,key,value);
    };
  });
  await api(clean,'POST','/cash/actions',{action:'open',openingCents:0},randomUUID(),503);
  await clean.evaluate(() => { Storage.prototype.setItem = window.originalSet; });
  assert.equal((await api(clean,'GET','/cash/status')).id,null);
  const other = await clean.context().newPage();
  await other.goto(clean.url());
  await login(other);
  const actionKey = randomUUID();
  const openCash = tab => api(tab,'POST','/cash/actions',{action:'open',openingCents:100},actionKey);
  const concurrent = await Promise.all([openCash(clean),openCash(other)]);
  assert.equal(concurrent[0].id,concurrent[1].id);
  assert.equal((await api(clean,'GET','/cash/sessions')).sessions.length,2);
  const invalid = await clean.evaluate(() => window.PLPortable.restore(new File(['inválido'],'backup.sqlite'))
    .then(() => false, () => true));
  assert.equal(invalid,true);
  assert.equal((await api(clean,'GET','/cash/status')).id,concurrent[0].id);
  assert.deepEqual(errors,[]);
  assert.deepEqual(network,[]);
  console.log('PDV portátil validado em dois perfis limpos, sem requisições à API.');
} finally { await browser?.close(); http.close(); }
