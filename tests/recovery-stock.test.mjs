import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../server/app.mjs';
import { openDatabase } from '../server/database/index.mjs';
import { hashPassword } from '../server/services/auth.mjs';
import { makeBackup, restoreBackup, verifyDatabase } from '../server/services/backups.mjs';

test('estoque por unidade, catálogo e recuperação preservam vendas e idempotência', async () => {
  const directory = mkdtempSync(join(tmpdir(),'paulinho-stock-'));
  const db = openDatabase(join(directory,'original.sqlite'));
  const password = 'senha exclusiva dos testes';
  const hash = hashPassword(password);
  db.prepare("INSERT INTO users (username,display_name,role_id,password_hash) VALUES ('gestor','Gestão','admin',?)").run(hash);
  db.prepare("INSERT INTO users (username,display_name,role_id,password_hash) VALUES ('operador','Operação','operator',?)").run(hash);
  const server = createApp(db).listen(0,'127.0.0.1');
  await once(server,'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  async function login(username) {
    const r = await fetch(base + '/api/v1/session', { method:'POST',headers:{ 'Content-Type':'application/json' },
      body:JSON.stringify({ username,password }) });
    assert.equal(r.status,200);
    return { cookie:r.headers.get('set-cookie').split(';')[0], 'X-CSRF-Token':(await r.json()).csrf };
  }
  try {
    const admin = await login('gestor'), operator = await login('operador');
    async function call(path, data, { auth = admin, expected = 200, key = randomUUID(), method = data ? 'POST' : 'GET' } = {}) {
      const r = await fetch(base + '/api/v1' + path,{ method,headers:{ ...auth,'Content-Type':'application/json','Idempotency-Key':key },
        body:data && JSON.stringify(data) });
      const result = await r.json();
      assert.equal(r.status,expected,JSON.stringify(result));
      return result;
    }
    const stock = (data,options) => call('/admin/stock',data,options);
    const { id: supplier } = await stock({ action:'supplier',name:'Fornecedor de teste' });
    const onion = (await stock({ action:'ingredient',name:'Cebola de teste',unit:'kg',minimumMilli:100,unitCostCents:1000,supplierId:supplier })).id;
    const bread = (await stock({ action:'ingredient',name:'Pão de teste',unit:'un',minimumMilli:1000,unitCostCents:100 })).id;
    await stock({ action:'move',id:onion,kind:'entry',quantityMilli:1000,note:'Compra' });
    const increase = { action:'move',id:bread,kind:'entry',quantityMilli:2000,note:'Compra' };
    const stockKey = randomUUID();
    await stock(increase,{ key:stockKey });
    await stock(increase,{ key:stockKey });
    await stock({ action:'policy',blockNegative:true },{ auth:operator,expected:403 });
    await call('/admin/products/1/modifiers',{ names:['Cebola de teste'] },{ method:'PUT' });
    const modifier = (await call('/menu')).modifiers[0].id;
    await stock({ action:'recipe',kind:'product',id:1,items:[
      { ingredientId:bread,quantityMilli:1000 },{ ingredientId:onion,quantityMilli:200,modifierId:modifier }
    ] });
    await stock({ action:'recipe',kind:'addon',id:3,items:[{ ingredientId:onion,quantityMilli:100 }] });
    await stock({ action:'policy',blockNegative:true });
    const order = await call('/orders',{ items:[{ productId:1,addonIds:[3],modifierIds:[modifier] },{ productId:1 }] },{ auth:operator });
    await call('/orders',{ items:[{ productId:1 }] },{ auth:operator,expected:409 });
    const path = '/orders/' + order.id + '/actions';
    let version = order.version;
    await call(path,{ action:'discount',version,amountCents:200,reason:'Cortesia de teste' },{ auth:operator,expected:403 });
    const discount = await call(path,{ action:'discount',version,amountCents:200,reason:'Cortesia de teste' });
    assert.equal(discount.totalCents,3200);
    version = discount.version;
    const kitchenKey = randomUUID(), preparation = { action:'kitchen',version,status:'ready' };
    await call(path,preparation,{ auth:operator,key:kitchenKey });
    await call(path,preparation,{ auth:operator,key:kitchenKey });
    let inventory = await stock();
    assert.equal(inventory.ingredients.find(row => row.id === bread).quantityMilli,0);
    assert.equal(inventory.ingredients.find(row => row.id === onion).quantityMilli,700);
    assert.equal(inventory.movements.filter(row => row.kind === 'prepare').length,4);
    assert.deepEqual(db.prepare('SELECT cost_cents AS cost FROM order_items ORDER BY id').all().map(row => row.cost),[200,300]);
    const report = await call('/admin/reports');
    assert.equal(report.discountsCents,200);
    assert.equal(report.netSalesCents,3200);
    assert.equal(report.cogsCents,500);
    assert.equal(report.grossProfitCents,2700);
    assert.equal(report.pendingCents,3200);
    const product = await call('/admin/catalog/product',{ sku:'produto-de-teste',name:'Produto de teste',categoryId:3,priceCents:500,active:true,favorite:true,addonIds:[] });
    const photo = readFileSync('apps/pos-legacy/assets/products/agua.jpg');
    const media = await call('/admin/assets/product',{ productId:product.id,base64:photo.toString('base64') });
    const asset = await fetch(base + media.url);
    assert.equal(asset.headers.get('content-type'),'image/jpeg');
    assert.deepEqual(Buffer.from(await asset.arrayBuffer()),photo);
    await call('/admin/catalog/product',{ id:product.id,sku:'produto-de-teste',name:'Produto de teste',categoryId:3,priceCents:600,active:false,favorite:true,addonIds:[] });
    assert.ok(!(await call('/menu')).products.some(row => row.id === product.id));
    await call('/admin/user-accounts',{ username:'auxiliar',displayName:'Auxiliar',role:'operator',active:true,password });
    await login('auxiliar');
    const folder = join(directory,'backups');
    await makeBackup(db,folder,1);
    const snapshot = await makeBackup(db,folder,1);
    assert.deepEqual(readdirSync(folder),[snapshot]);
    verifyDatabase(join(folder,snapshot));
    const restored = await restoreBackup(join(folder,snapshot),join(directory,'restore.sqlite'));
    await assert.rejects(restoreBackup(join(folder,snapshot),restored),{ code:'EEXIST' });
    const copy = openDatabase(restored);
    try {
      assert.equal(basename(restored),'restore.sqlite');
      assert.equal(copy.prepare('SELECT count(*) AS total FROM sessions').get().total,0);
      assert.equal(copy.prepare('SELECT count(*) AS total FROM stock_applied').get().total,2);
      assert.equal(copy.prepare('SELECT count(*) AS total FROM orders').get().total,1);
      assert.equal(copy.prepare('SELECT count(*) AS total FROM media_assets').get().total,1);
      assert.equal(copy.prepare('SELECT count(*) AS total FROM sync_operations WHERE key=?').get(kitchenKey).total,1);
    } finally { copy.close(); }
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
    rmSync(directory,{ recursive:true,force:true });
  }
});
