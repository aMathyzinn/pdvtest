import { createHash } from 'node:crypto';
import { transaction } from '../database/index.mjs';

export class CashError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const methods = ['pix', 'cash', 'debit', 'credit'];
const movementKinds = ['entry', 'exit', 'withdrawal', 'supply'];
const invalid = message => new CashError(400, 'CASH_INPUT', message);
const cashConflict = message => new CashError(409, 'CASH_CONFLICT', message);
export const activeSession = db => db.prepare('SELECT id FROM cash_sessions WHERE closed_at IS NULL').get()?.id ?? null;
export function requireSession(db, declared) {
  const active = activeSession(db);
  if (!active || declared !== active) throw cashConflict('Confira qual caixa está aberto antes de confirmar.');
  return active;
}
const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit'
});
export function businessDate(value = new Date()) {
  const parts = Object.fromEntries(formatter.formatToParts(value).map(({ type, value }) => [type, value]));
  return parts.year + '-' + parts.month + '-' + parts.day;
}
export function dateInput(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '2000-01-01' || value > '2199-12-31') {
    throw invalid('Informe uma data válida.');
  }
  const date = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) throw invalid('Informe uma data válida.');
  return value;
}
function amount(value, allowZero = false) {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1) || value > 1000000000) throw invalid('Informe um valor válido.');
  return value;
}
function note(value = '', required = false) {
  if (typeof value !== 'string' || value.trim().length > 250 || (required && !value.trim())) {
    throw invalid('Informe uma descrição de até 250 caracteres.');
  }
  return value.trim();
}
function assertAdmin(user) {
  if (user.role_id !== 'admin') throw new CashError(403, 'ROLE', 'A operação exige uma conta administrativa.');
}
function audit(db, user, action, id, detail) {
  db.prepare('INSERT INTO audit_logs (user_id,action,subject,detail) VALUES (?,?,?,?)')
    .run(user.id, 'cash.' + action, String(id), JSON.stringify(detail));
}
export function periodsForCash(db, id) {
  return db.prepare(`SELECT s.id,s.opened_at AS openedAt,s.closed_at AS closedAt,s.opening_cents AS openingCents,
    s.opening_note AS openingNote,s.counted_cents AS countedCents,s.closing_note AS closingNote,s.closing_summary AS closingSummary,
    u.display_name AS openedBy,c.display_name AS closedBy
    FROM cash_sessions s JOIN users u ON u.id=s.opened_by LEFT JOIN users c ON c.id=s.closed_by WHERE s.id=?`).get(id);
}
function itemSales(db, id) {
  return db.prepare(`SELECT COUNT(*) AS units,COUNT(DISTINCT i.order_id) AS orders,
    COALESCE(SUM(i.price_cents + COALESCE(a.total,0)),0) AS soldCents
    FROM order_items i LEFT JOIN (SELECT item_id,SUM(price_cents) AS total FROM order_item_addons GROUP BY item_id) a ON a.item_id=i.id
    WHERE i.cash_session_id=? AND i.status!='cancelled'`).get(id);
}
function outstanding(db) {
  return db.prepare(`WITH items AS (
    SELECT i.order_id,SUM(i.price_cents + COALESCE((SELECT SUM(price_cents) FROM order_item_addons WHERE item_id=i.id),0)) AS total
    FROM order_items i WHERE i.status!='cancelled' GROUP BY i.order_id
  ), received AS (
    SELECT p.order_id,SUM(p.amount_cents-COALESCE((SELECT SUM(amount_cents) FROM refunds WHERE payment_id=p.id),0)) AS total
    FROM payments p GROUP BY p.order_id
  ) SELECT COALESCE(SUM(items.total-o.discount_cents-COALESCE(received.total,0)),0) AS pendingCents
    FROM items JOIN orders o ON o.id=items.order_id LEFT JOIN received ON received.order_id=items.order_id`).get().pendingCents;
}
function totalsByMethod(rows) {
  const totals = { pix: 0, cash: 0, debit: 0, credit: 0 };
  for (const row of rows) totals[row.method] = row.total;
  return totals;
}
export function cashSummary(db, id) {
  const session = periodsForCash(db, id);
  if (!session) throw new CashError(404, 'CASH', 'Caixa não encontrado.');
  const movements = db.prepare(`SELECT m.id,m.kind,m.amount_cents AS amountCents,m.description,m.created_at AS createdAt,u.display_name AS operator
    FROM cash_movements m JOIN users u ON u.id=m.user_id WHERE m.cash_session_id=? ORDER BY m.id DESC`).all(id);
  const expenses = db.prepare(`SELECT e.id,e.amount_cents AS amountCents,e.description,e.method,e.expense_date AS expenseDate,c.name AS category
    FROM expenses e JOIN expense_categories c ON c.id=e.category_id WHERE e.cash_session_id=? ORDER BY e.id DESC`).all(id);
  const stable = { ...session, movements, expenses };
  delete stable.closingSummary;
  if (session.closedAt) return { ...stable, ...JSON.parse(session.closingSummary) };
  const payments = totalsByMethod(db.prepare('SELECT method,SUM(amount_cents) AS total FROM payments WHERE cash_session_id=? GROUP BY method').all(id));
  const refunds = totalsByMethod(db.prepare(`SELECT p.method,SUM(r.amount_cents) AS total FROM refunds r
    JOIN payments p ON p.id=r.payment_id WHERE r.cash_session_id=? GROUP BY p.method`).all(id));
  const sales = itemSales(db, id);
  const discountsCents = db.prepare(`SELECT COALESCE(SUM(d.delta_cents),0) AS total FROM order_discounts d
    JOIN orders o ON o.id=d.order_id WHERE d.cash_session_id=? AND o.cancelled_at IS NULL`).get(id).total;
  const manual = movements.reduce((sum, m) => sum + (['entry', 'supply'].includes(m.kind) ? m.amountCents : -m.amountCents), 0);
  const expensesCents = expenses.reduce((sum, e) => sum + e.amountCents, 0);
  const cashExpenses = expenses.reduce((sum, e) => sum + (e.method === 'cash' ? e.amountCents : 0), 0);
  const grossReceipts = Object.values(payments).reduce((a, b) => a + b, 0);
  const refundedCents = Object.values(refunds).reduce((a, b) => a + b, 0);
  return { ...stable, ...sales, discountsCents, payments, refunds, grossReceipts, refundedCents, receivedCents: grossReceipts - refundedCents,
    pendingCents: outstanding(db), expensesCents, expectedCents: session.openingCents + payments.cash - refunds.cash + manual - cashExpenses,
    averageCents: sales.orders ? Math.round((sales.soldCents - discountsCents) / sales.orders) : 0, differenceCents: null };
}
function cashIdempotent(db, user, key, action, data, run) {
  if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{20,100}$/.test(key)) throw invalid('Identificador de operação inválido.');
  if (!data || Array.isArray(data) || typeof data !== 'object') throw invalid('Dados inválidos.');
  const fingerprint = createHash('sha256').update(JSON.stringify([action, data])).digest('hex');
  return transaction(db, () => {
    const previous = db.prepare('SELECT user_id,fingerprint,response FROM cash_operations WHERE key=?').get(key);
    if (previous) {
      if (previous.user_id !== user.id || previous.fingerprint !== fingerprint) throw cashConflict('O identificador já foi usado.');
      return JSON.parse(previous.response);
    }
    const response = run();
    db.prepare('INSERT INTO cash_operations VALUES (?,?,?,?)').run(key, user.id, fingerprint, JSON.stringify(response));
    return response;
  });
}
export function cashAction(db, user, key, action, data) {
  return cashIdempotent(db, user, key, action, data, () => {
    if (action === 'open') {
      if (activeSession(db)) throw cashConflict('Já existe um caixa aberto.');
      const opening = amount(data.openingCents, true);
      const row = db.prepare('INSERT INTO cash_sessions (opened_by,opening_cents,opening_note) VALUES (?,?,?)')
        .run(user.id, opening, note(data.note));
      audit(db, user, 'open', row.lastInsertRowid, { openingCents: opening });
      return { id: row.lastInsertRowid };
    }
    if (action === 'expense') {
      assertAdmin(user);
      const date = dateInput(data.expenseDate);
      const total = amount(data.amountCents);
      if (!methods.includes(data.method) || !Number.isSafeInteger(data.categoryId) ||
        !db.prepare('SELECT 1 FROM expense_categories WHERE id=?').get(data.categoryId)) throw invalid('Confira a categoria e a forma de pagamento.');
      const session = data.fromDrawer ? requireSession(db, data.sessionId) : null;
      if (data.fromDrawer !== undefined && typeof data.fromDrawer !== 'boolean') throw invalid('Informe a origem da despesa.');
      if (session && date !== businessDate()) throw invalid('Uma despesa do caixa atual deve usar a data de hoje.');
      if (session && data.method === 'cash' && total > cashSummary(db, session).expectedCents) {
        throw cashConflict('O valor supera o dinheiro esperado na gaveta.');
      }
      const result = db.prepare(`INSERT INTO expenses (category_id,user_id,cash_session_id,amount_cents,description,method,expense_date)
        VALUES (?,?,?,?,?,?,?)`).run(data.categoryId, user.id, session, total, note(data.description, true), data.method, date);
      audit(db, user, 'expense', result.lastInsertRowid, { amountCents: total, cashSessionId: session });
      return { id: result.lastInsertRowid };
    }
    const id = requireSession(db, data.sessionId);
    if (action === 'move') {
      const total = amount(data.amountCents);
      if (!movementKinds.includes(data.kind)) throw invalid('Tipo de movimentação inválido.');
      if (['exit', 'withdrawal'].includes(data.kind) && total > cashSummary(db, id).expectedCents) {
        throw cashConflict('O valor supera o dinheiro esperado na gaveta.');
      }
      const row = db.prepare('INSERT INTO cash_movements (cash_session_id,user_id,kind,amount_cents,description) VALUES (?,?,?,?,?)')
        .run(id, user.id, data.kind, total, note(data.description, true));
      audit(db, user, 'move', id, { movementId: row.lastInsertRowid, kind: data.kind, amountCents: total });
      return { id };
    }
    if (action === 'close') {
      const counted = amount(data.countedCents, true);
      const summary = cashSummary(db, id);
      if (data.expectedCents !== summary.expectedCents) throw cashConflict('O dinheiro esperado mudou. Confira os novos valores antes de fechar.');
      const { movements, expenses, ...stored } = summary;
      delete stored.closedAt;
      delete stored.closedBy;
      delete stored.closingNote;
      stored.countedCents = counted;
      stored.differenceCents = counted - stored.expectedCents;
      db.prepare(`UPDATE cash_sessions SET closed_by=?,closed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
        counted_cents=?,closing_note=?,closing_summary=? WHERE id=?`)
        .run(user.id, counted, note(data.note), JSON.stringify(stored), id);
      audit(db, user, 'close', id, { countedCents: counted, expectedCents: stored.expectedCents, differenceCents: stored.differenceCents });
      return { id };
    }
    throw invalid('Operação inválida.');
  });
}
