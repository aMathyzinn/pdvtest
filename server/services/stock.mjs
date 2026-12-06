import { createHash } from 'node:crypto';
import { transaction } from '../database/transaction.mjs';
import { CashError } from './cash.mjs';

const invalid = message => new CashError(400, 'STOCK_INPUT', message);
const conflict = message => new CashError(409, 'STOCK_CONFLICT', message);
const integer = (value, min = 0) => Number.isSafeInteger(value) && value >= min && value <= 1000000000;
function text(value, max = 100, optional = false) {
  if (typeof value !== 'string' || value.trim().length > max || (!optional && !value.trim())) throw invalid('Confira os campos de texto.');
  return value.trim();
}
function rows(db, kind, id) {
  return db.prepare(`SELECT r.id,ri.ingredient_id AS ingredientId,ri.modifier_id AS modifierId,
    ri.quantity_milli AS quantityMilli,i.name,i.unit,i.quantity_milli AS availableMilli,i.unit_cost_cents AS unitCostCents
    FROM recipes r LEFT JOIN recipe_items ri ON ri.recipe_id=r.id LEFT JOIN ingredients i ON i.id=ri.ingredient_id
    WHERE r.${kind === 'product' ? 'product_id' : 'addon_id'}=?`).all(id);
}
function plan(db, item) {
  const groups = [rows(db, 'product', item.productId)].concat(item.addons.map(addon => rows(db, 'addon', addon.id)));
  let complete = groups.every(group => group.length > 0 && group.every(row => row.ingredientId !== null));
  const debits = new Map();
  for (const group of groups) for (const row of group) {
    if (!row.ingredientId || item.modifiers.some(modifier => modifier.id === row.modifierId)) continue;
    const entry = debits.get(row.ingredientId);
    if (entry) entry.quantityMilli += row.quantityMilli;
    else debits.set(row.ingredientId, { ...row });
    if (row.unitCostCents === null) complete = false;
  }
  const entries = [...debits.values()];
  let cents = 0, remainder = 500;
  if (complete) for (const row of entries) {
    // Split whole units before multiplying so intermediate thousandths stay exact.
    const fraction = (row.quantityMilli % 1000) * row.unitCostCents + remainder;
    cents += Math.floor(row.quantityMilli / 1000) * row.unitCostCents + Math.floor(fraction / 1000);
    remainder = fraction % 1000;
    if (!Number.isSafeInteger(cents)) throw invalid('As quantidades ou os custos da ficha técnica excedem o limite.');
  }
  const cost = complete ? cents : null;
  return { entries, cost };
}
export function stockSummary(db) {
  const ingredients = db.prepare(`SELECT id,name,unit,quantity_milli AS quantityMilli,minimum_milli AS minimumMilli,
    unit_cost_cents AS unitCostCents,supplier_id AS supplierId FROM ingredients ORDER BY name`).all();
  const products = db.prepare('SELECT id,name,price_cents AS priceCents FROM products ORDER BY name').all();
  const addons = db.prepare('SELECT id,name,price_cents AS priceCents FROM addons ORDER BY name').all();
  return { ingredients, suppliers: db.prepare('SELECT id,name,contact FROM suppliers ORDER BY name').all(),
    products: products.map(product => {
      const result = plan(db, { productId: product.id, addons: [], modifiers: [] });
      return { ...product, recipe: rows(db, 'product', product.id).filter(row => row.ingredientId),
        costCents: result.cost, marginCents: result.cost === null ? null : product.priceCents - result.cost,
        capacity: result.entries.length ? Math.max(0, Math.min(...result.entries.map(row => Math.floor(row.availableMilli / row.quantityMilli)))) : null };
    }),
    addons: addons.map(addon => ({ ...addon, recipe: rows(db, 'addon', addon.id).filter(row => row.ingredientId) })),
    modifiers: db.prepare('SELECT id,product_id AS productId,name FROM product_modifiers WHERE active=1 ORDER BY name').all(),
    blockNegative: db.prepare("SELECT value FROM settings WHERE key='stock_block_negative'").get().value === '1',
    movements: db.prepare(`SELECT m.id,i.name,i.unit,m.kind,m.delta_milli AS deltaMilli,m.balance_milli AS balanceMilli,
      m.note,m.item_id AS itemId,m.created_at AS createdAt FROM stock_movements m JOIN ingredients i ON i.id=m.ingredient_id
      ORDER BY m.id DESC LIMIT 100`).all()
  };
}
function move(db, user, ingredientId, delta, kind, note, itemId = null) {
  const row = db.prepare('UPDATE ingredients SET quantity_milli=quantity_milli+? WHERE id=? RETURNING quantity_milli AS balance')
    .get(delta, ingredientId);
  if (!row) throw invalid('Ingrediente não encontrado.');
  db.prepare(`INSERT INTO stock_movements (ingredient_id,user_id,item_id,kind,delta_milli,balance_milli,note)
    VALUES (?,?,?,?,?,?,?)`).run(ingredientId, user.id, itemId, kind, delta, row.balance, note);
}
function negativeBlocked(db) {
  return db.prepare("SELECT value FROM settings WHERE key='stock_block_negative'").get().value === '1';
}
function demand(db, items) {
  const totals = new Map();
  for (const item of items) for (const row of plan(db, item).entries) {
    const existing = totals.get(row.ingredientId);
    if (existing) existing.quantityMilli += row.quantityMilli;
    else totals.set(row.ingredientId, row);
  }
  return totals;
}
export function ensurePendingStock(db) {
  if (!negativeBlocked(db)) return;
  const units = db.prepare("SELECT id,product_id AS productId FROM order_items WHERE status IN ('waiting','preparing')").all();
  const addons = Map.groupBy(db.prepare(`SELECT a.item_id AS itemId,a.addon_id AS id FROM order_item_addons a
    JOIN order_items i ON i.id=a.item_id WHERE i.status IN ('waiting','preparing')`).all(), row => row.itemId);
  const modifiers = Map.groupBy(db.prepare(`SELECT m.item_id AS itemId,m.modifier_id AS id FROM order_item_modifiers m
    JOIN order_items i ON i.id=m.item_id WHERE i.status IN ('waiting','preparing')`).all(), row => row.itemId);
  for (const row of demand(db, units.map(item => ({ ...item, addons: addons.get(item.id) || [],
    modifiers: modifiers.get(item.id) || [] }))).values()) {
    if (row.quantityMilli > row.availableMilli) throw conflict('Estoque insuficiente para reservar ' + row.name + '.');
  }
}
export function consumePrepared(db, user, item) {
  const added = db.prepare('INSERT OR IGNORE INTO stock_applied VALUES (?)').run(item.id);
  if (!added.changes) return;
  const { entries, cost } = plan(db, item);
  const block = negativeBlocked(db);
  for (const row of entries) {
    if (block && row.availableMilli < row.quantityMilli) throw conflict('Estoque insuficiente para preparar ' + row.name + '.');
    move(db, user, row.ingredientId, -row.quantityMilli, 'prepare', 'Baixa no preparo', item.id);
  }
  db.prepare('UPDATE order_items SET cost_cents=? WHERE id=?').run(cost, item.id);
}
export function stockAction(db, user, payload, key) {
  if (!payload || typeof payload !== 'object' || !/^[a-zA-Z0-9_-]{20,100}$/.test(key || '')) throw invalid('Operação inválida.');
  const hash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  return transaction(db, () => {
    const prev = db.prepare('SELECT * FROM stock_operations WHERE key=?').get(key);
    if (prev) {
      if (prev.user_id !== user.id || prev.fingerprint !== hash) throw conflict('Este identificador já foi usado.');
      return JSON.parse(prev.response);
    }
    let id = payload.id;
    switch (payload.action) {
      case 'supplier': {
        const name = text(payload.name), contact = text(payload.contact ?? '', 150, true);
        if (integer(id,1)) {
          if (!db.prepare('UPDATE suppliers SET name=?,contact=? WHERE id=?').run(name,contact,id).changes) throw invalid('Fornecedor não encontrado.');
        } else id = db.prepare('INSERT INTO suppliers (name,contact) VALUES (?,?)').run(name, contact).lastInsertRowid;
        break;
      }
      case 'ingredient': {
        const name = text(payload.name), unit = text(payload.unit,20);
        const min = payload.minimumMilli, cost = payload.unitCostCents ?? null, supplier = payload.supplierId ?? null;
        if (!integer(min) || (cost !== null && !integer(cost)) || (supplier !== null &&
          (!integer(supplier,1) || !db.prepare('SELECT 1 FROM suppliers WHERE id=?').get(supplier)))) throw invalid('Confira estoque mínimo, custo e fornecedor.');
        if (integer(id,1)) {
          const existing = db.prepare('SELECT unit FROM ingredients WHERE id=?').get(id);
          if (!existing) throw invalid('Ingrediente não encontrado.');
          if (existing.unit !== unit && (db.prepare('SELECT 1 FROM stock_movements WHERE ingredient_id=?').get(id) ||
            db.prepare('SELECT 1 FROM recipe_items WHERE ingredient_id=?').get(id))) throw conflict('Cadastre um novo ingrediente para trocar a unidade após movimentações ou receitas.');
          db.prepare('UPDATE ingredients SET name=?,unit=?,minimum_milli=?,unit_cost_cents=?,supplier_id=? WHERE id=?').run(name,unit,min,cost,supplier,id);
        } else id = db.prepare('INSERT INTO ingredients (name,unit,minimum_milli,unit_cost_cents,supplier_id) VALUES (?,?,?,?,?)')
          .run(name,unit,min,cost,supplier).lastInsertRowid;
        break;
      }
      case 'move': {
        const quantity = payload.quantityMilli;
        if (!integer(id,1) || !integer(quantity, payload.kind === 'adjustment' ? 0 : 1) ||
          !['entry','loss','adjustment'].includes(payload.kind)) throw invalid('Confira o tipo e a quantidade.');
        const current = db.prepare('SELECT quantity_milli AS quantity FROM ingredients WHERE id=?').get(id);
        if (!current) throw invalid('Ingrediente não encontrado.');
        const delta = payload.kind === 'adjustment' ? quantity - current.quantity : payload.kind === 'loss' ? -quantity : quantity;
        if (delta) move(db, user, id, delta, payload.kind, text(payload.note,250));
        break;
      }
      case 'recipe': {
        if (!integer(id,1) || !['product','addon'].includes(payload.kind) || !Array.isArray(payload.items) || payload.items.length > 50) throw invalid('Confira a ficha técnica.');
        const kind = payload.kind === 'product' ? 'product_id' : 'addon_id';
        const table = payload.kind === 'product' ? 'products' : 'addons';
        if (!db.prepare(`SELECT 1 FROM ${table} WHERE id=?`).get(id)) throw invalid('Produto ou adicional não encontrado.');
        if (new Set(payload.items.map(row => row?.ingredientId)).size !== payload.items.length) throw invalid('Use uma linha por ingrediente.');
        db.prepare(`INSERT INTO recipes (${kind}) VALUES (?) ON CONFLICT DO NOTHING`).run(id);
        const recipe = db.prepare(`SELECT id FROM recipes WHERE ${kind}=?`).get(id).id;
        db.prepare('DELETE FROM recipe_items WHERE recipe_id=?').run(recipe);
        const insert = db.prepare('INSERT INTO recipe_items VALUES (?,?,?,?)');
        for (const row of payload.items) {
          if (!row || !integer(row.ingredientId,1) || !integer(row.quantityMilli,1) ||
            !db.prepare('SELECT 1 FROM ingredients WHERE id=?').get(row.ingredientId)) throw invalid('Confira os ingredientes e quantidades.');
          const modifier = row.modifierId ?? null;
          if (modifier !== null && (!integer(modifier,1) || payload.kind !== 'product' ||
            !db.prepare('SELECT 1 FROM product_modifiers WHERE id=? AND product_id=?').get(modifier,id))) throw invalid('A remoção não pertence ao produto.');
          insert.run(recipe,row.ingredientId,row.quantityMilli,modifier);
        }
        break;
      }
      case 'policy':
        if (typeof payload.blockNegative !== 'boolean') throw invalid('Política inválida.');
        db.prepare("UPDATE settings SET value=? WHERE key='stock_block_negative'").run(payload.blockNegative ? '1' : '0');
        break;
      default: throw invalid('Operação inválida.');
    }
    const response = { id: id ?? null };
    db.prepare('INSERT INTO stock_operations VALUES (?,?,?,?)').run(key,user.id,hash,JSON.stringify(response));
    db.prepare('INSERT INTO audit_logs (user_id,action,subject,detail) VALUES (?,?,?,?)')
      .run(user.id,'stock.' + payload.action,String(id ?? 'policy'),JSON.stringify(payload));
    return response;
  });
}
