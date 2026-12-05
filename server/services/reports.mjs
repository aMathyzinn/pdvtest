import { businessDate, CashError, dateInput, methods } from './cash.mjs';

const DAY = 86400000;
const hourFormatter = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' });
const dateAt = key => Date.parse(key + 'T00:00:00Z');
const keyAt = instant => new Date(instant).toISOString().slice(0, 10);

function utcBoundary(key) {
  let before = dateAt(key) - DAY, after = dateAt(key) + DAY;
  while (after - before > 1) {
    const middle = Math.floor((after + before) / 2);
    if (businessDate(new Date(middle)) < key) before = middle;
    else after = middle;
  }
  return new Date(after);
}
function period(query) {
  const today = businessDate();
  const anchor = dateAt(today);
  let start = today, end = today;
  switch (query.period ?? 'today') {
    case 'today': break;
    case 'yesterday': start = end = keyAt(anchor - DAY); break;
    case 'week': start = keyAt(anchor - ((new Date(anchor).getUTCDay() + 6) % 7) * DAY); break;
    case 'month': start = today.slice(0, 7) + '-01'; break;
    case 'year': start = today.slice(0, 4) + '-01-01'; break;
    case 'custom': start = dateInput(query.from); end = dateInput(query.to); break;
    default: throw new CashError(400, 'REPORT_RANGE', 'Período inválido.');
  }
  const days = (dateAt(end) - dateAt(start)) / DAY + 1;
  if (days < 1 || days > 366) throw new CashError(400, 'REPORT_RANGE', 'Selecione de 1 a 366 dias.');
  return { start, end, days };
}

function add(map, key, amount) { map.set(key, (map.get(key) || 0) + amount); }
function ranking(map, label, value) {
  return [...map].map(([name, sum]) => ({ [label]: name, [value]: sum }));
}
function range(db, start, end, breakdown) {
  const begin = utcBoundary(start).toISOString();
  const stop = utcBoundary(keyAt(dateAt(end) + DAY)).toISOString();
  const units = db.prepare(`SELECT i.id,i.product_id AS productId,i.order_id AS orderId,i.name,i.category_snapshot AS category,
    i.status,i.cost_cents AS costCents,i.price_cents AS priceCents,i.created_at AS createdAt,COALESCE(SUM(a.price_cents),0) AS extras
    FROM order_items i LEFT JOIN order_item_addons a ON a.item_id=i.id
    WHERE i.created_at>=? AND i.created_at<? GROUP BY i.id`).all(begin, stop);
  const received = db.prepare(`SELECT method,SUM(amount_cents) AS total FROM payments
    WHERE created_at>=? AND created_at<? GROUP BY method`).all(begin, stop);
  const refunds = db.prepare(`SELECT p.method,SUM(r.amount_cents) AS total FROM refunds r JOIN payments p ON p.id=r.payment_id
    WHERE r.created_at>=? AND r.created_at<? GROUP BY p.method`).all(begin, stop);
  const expenses = db.prepare(`SELECT e.amount_cents AS amountCents,e.expense_date AS date,e.description,e.method,c.name AS category,
    c.inventory_acquisition AS inventoryAcquisition FROM expenses e JOIN expense_categories c ON c.id=e.category_id
    WHERE expense_date BETWEEN ? AND ? ORDER BY expense_date DESC,e.id DESC`).all(start, end);
  const orderIds = new Set();
  let grossCents = 0, cancelledCents = 0, quantity = 0, costTotal = 0, missingCosts = 0;
  for (const row of units) {
    const cost = row.priceCents + row.extras;
    grossCents += cost;
    if (row.status === 'cancelled') cancelledCents += cost;
    else {
      orderIds.add(row.orderId);
      quantity++;
      if (row.costCents === null) missingCosts++;
      else costTotal += row.costCents;
    }
  }
  const grossReceipts = received.reduce((sum, row) => sum + row.total, 0);
  const refundedCents = refunds.reduce((sum, row) => sum + row.total, 0);
  const expensesCents = expenses.reduce((sum, row) => sum + row.amountCents, 0);
  const inventoryExpensesCents = expenses.filter(row => row.inventoryAcquisition).reduce((sum, row) => sum + row.amountCents, 0);
  const activeSalesCents = grossCents - cancelledCents;
  const discountsCents = db.prepare(`SELECT COALESCE(SUM(d.delta_cents),0) AS total FROM order_discounts d
    JOIN orders o ON o.id=d.order_id WHERE d.created_at>=? AND d.created_at<? AND o.cancelled_at IS NULL`).get(begin,stop).total;
  const salesRefunds = db.prepare(`WITH rf AS (
    SELECT p.order_id,SUM(r.amount_cents) AS throughEnd,
      SUM(CASE WHEN r.created_at<? THEN r.amount_cents ELSE 0 END) AS beforeStart
    FROM refunds r JOIN payments p ON p.id=r.payment_id WHERE r.created_at<? GROUP BY p.order_id
  ), cn AS (
    SELECT i.order_id,SUM(i.price_cents+COALESCE((SELECT SUM(a.price_cents) FROM order_item_addons a WHERE a.item_id=i.id),0)) AS total
    FROM order_items i JOIN rf ON rf.order_id=i.order_id WHERE i.status='cancelled' GROUP BY i.order_id
  ) SELECT COALESCE(SUM(MAX(0,rf.throughEnd-COALESCE(cn.total,0))-MAX(0,rf.beforeStart-COALESCE(cn.total,0))),0) AS total
    FROM rf LEFT JOIN cn ON cn.order_id=rf.order_id`).get(begin, stop).total;
  const liquidity = db.prepare(`SELECT COALESCE(SUM(CASE WHEN kind IN ('entry','supply') THEN amount_cents ELSE 0 END),0) AS entriesCents,
    COALESCE(SUM(CASE WHEN kind IN ('exit','withdrawal') THEN amount_cents ELSE 0 END),0) AS exitsCents
    FROM cash_movements WHERE created_at>=? AND created_at<?`).get(begin, stop);
  const pendingCents = db.prepare(`WITH ids AS (SELECT DISTINCT order_id FROM order_items WHERE created_at>=? AND created_at<?),
    units AS (
      SELECT i.order_id,SUM(i.price_cents+COALESCE((SELECT SUM(a.price_cents) FROM order_item_addons a WHERE a.item_id=i.id),0)) AS total
      FROM order_items i JOIN ids ON ids.order_id=i.order_id WHERE i.status!='cancelled' GROUP BY i.order_id
    ), net AS (
      SELECT p.order_id,SUM(p.amount_cents-COALESCE((SELECT SUM(r.amount_cents) FROM refunds r WHERE r.payment_id=p.id),0)) AS total
      FROM payments p JOIN ids ON ids.order_id=p.order_id GROUP BY p.order_id
    ) SELECT COALESCE(SUM(units.total-o.discount_cents-COALESCE(net.total,0)),0) AS total
      FROM units JOIN orders o ON o.id=units.order_id LEFT JOIN net ON net.order_id=units.order_id`).get(begin, stop).total;
  const stats = { start, end, grossCents, cancelledCents, discountsCents, activeSalesCents, netSalesCents: activeSalesCents - salesRefunds - discountsCents,
    grossReceipts, receivedCents: grossReceipts - refundedCents, refundedCents, pendingCents, expensesCents,
    inventoryExpensesCents, operatingExpensesCents: expensesCents - inventoryExpensesCents,
    flowCents: grossReceipts - refundedCents - expensesCents,
    manualEntriesCents: liquidity.entriesCents, manualExitsCents: liquidity.exitsCents,
    orders: orderIds.size, quantity, averageCents: orderIds.size ? Math.round((activeSalesCents - discountsCents) / orderIds.size) : 0,
    cogsCents: quantity && !missingCosts ? costTotal : null,
    grossProfitCents: quantity && !missingCosts ? activeSalesCents - salesRefunds - discountsCents - costTotal : null,
    operatingResultCents: quantity && !missingCosts ? activeSalesCents - salesRefunds - discountsCents - costTotal - (expensesCents - inventoryExpensesCents) : null };
  if (!breakdown) return stats;

  const products = new Map(), categories = new Map(), days = new Map(), hours = new Map(), addons = new Map();
  for (const row of db.prepare('SELECT id,name FROM products WHERE active=1').all()) {
    products.set(row.id, { name: row.name, quantity: 0, soldCents: 0 });
  }
  const orderDates = new Map();
  for (const row of units.filter(row => row.status !== 'cancelled')) {
    const total = row.priceCents + row.extras;
    const product = products.get(row.productId) || { name: row.name, quantity: 0, soldCents: 0 };
    product.quantity++;
    product.soldCents += total;
    products.set(row.productId, product);
    add(categories, row.category || 'Sem categoria', total);
    const date = new Date(row.createdAt);
    add(days, businessDate(date), total);
    if (!orderDates.has(row.orderId) || orderDates.get(row.orderId) > date) orderDates.set(row.orderId, date);
  }
  for (const date of orderDates.values()) add(hours, hourFormatter.format(date), 1);
  for (const addon of db.prepare(`SELECT a.name,COUNT(*) AS quantity FROM order_item_addons a JOIN order_items i ON i.id=a.item_id
    WHERE i.status!='cancelled' AND i.created_at>=? AND i.created_at<? GROUP BY a.name`).all(begin, stop)) addons.set(addon.name, addon.quantity);
  const payments = methods.map(method => {
    const gross = received.find(row => row.method === method)?.total || 0;
    const refunded = refunds.find(row => row.method === method)?.total || 0;
    return { method, grossCents: gross, refundedCents: refunded, netCents: gross - refunded };
  });
  return { ...stats, payments, expenses,
    products: [...products.values()].sort((a, b) => b.quantity - a.quantity || b.soldCents - a.soldCents),
    categories: ranking(categories, 'name', 'soldCents').sort((a, b) => b.soldCents - a.soldCents),
    days: ranking(days, 'date', 'soldCents').sort((a, b) => a.date.localeCompare(b.date)),
    hours: ranking(hours, 'hour', 'orders').sort((a, b) => b.orders - a.orders || a.hour.localeCompare(b.hour)),
    addons: ranking(addons, 'name', 'quantity').sort((a, b) => b.quantity - a.quantity)
  };
}
export function financialReport(db, query) {
  const { start, end, days } = period(query);
  const report = range(db, start, end, true);
  return { ...report, previous: range(db, keyAt(dateAt(start) - days * DAY), keyAt(dateAt(start) - DAY), false) };
}
export function salesRows(db, query) {
  const { start, end } = period(query);
  return db.prepare(`SELECT i.order_id AS orderId,i.id,i.created_at AS createdAt,i.name,i.category_snapshot AS category,
    i.price_cents AS priceCents,COALESCE(SUM(a.price_cents),0) AS addonsCents,i.status
    FROM order_items i LEFT JOIN order_item_addons a ON a.item_id=i.id
    WHERE i.created_at>=? AND i.created_at<? GROUP BY i.id ORDER BY i.id`)
    .all(utcBoundary(start).toISOString(), utcBoundary(keyAt(dateAt(end) + DAY)).toISOString());
}
export function csv(rows) {
  return '\uFEFF' + rows.map(row => row.map(value => {
    let text = value == null ? '' : String(value);
    if (typeof value === 'string' && (/^\s*[=+@-]/.test(text) || /^[\t\r\n]/.test(text))) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }).join(';')).join('\r\n') + '\r\n';
}
