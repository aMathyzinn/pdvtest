import { Router } from 'express';
import { activeSession, businessDate, cashAction, CashError, cashSummary } from '../services/cash.mjs';
import { csv, financialReport, salesRows } from '../services/reports.mjs';

function attachment(res, filename, rows) {
  res.set('Content-Disposition', 'attachment; filename="' + filename + '"');
  res.type('text/csv').send(csv(rows));
}
function sessionId(value) {
  if (!/^\d{1,15}$/.test(value) || Number(value) <= 0) throw new CashError(400, 'CASH_INPUT', 'Número de caixa inválido.');
  return Number(value);
}
function metrics(summary) {
  return [
    ['Vendas no turno (centavos)', summary.soldCents], ['Descontos (centavos)', summary.discountsCents || 0], ['Total recebido líquido (centavos)', summary.receivedCents],
    ['PIX recebido (centavos)', summary.payments.pix], ['Dinheiro recebido (centavos)', summary.payments.cash],
    ['Débito recebido (centavos)', summary.payments.debit], ['Crédito recebido (centavos)', summary.payments.credit],
    ['Pendente geral (centavos)', summary.pendingCents], ['Despesas do turno (centavos)', summary.expensesCents],
    ['Estornos (centavos)', summary.refundedCents], ['Dinheiro esperado (centavos)', summary.expectedCents],
    ['Dinheiro contado (centavos)', summary.countedCents], ['Diferença (centavos)', summary.differenceCents],
    ['Pedidos com itens vendidos', summary.orders], ['Ticket médio (centavos)', summary.averageCents]
  ];
}
export function cashRoutes(db) {
  const router = Router();
  router.get('/cash/status', (req, res) => res.json({ id: activeSession(db), businessDate: businessDate() }));
  router.get('/cash/sessions', (req, res) => {
    const before = req.query.before === undefined ? null : sessionId(req.query.before);
    const rows = db.prepare(`SELECT id,opened_at AS openedAt,closed_at AS closedAt
      FROM cash_sessions WHERE ? IS NULL OR id<? ORDER BY id DESC LIMIT 31`).all(before, before);
    res.json({ sessions: rows.slice(0, 30), nextBefore: rows.length > 30 ? rows[29].id : null });
  });
  router.get('/cash/sessions/:id', (req, res) => res.json(cashSummary(db, sessionId(req.params.id))));
  router.get('/cash/sessions/:id/export.csv', (req, res) => {
    const id = sessionId(req.params.id);
    const summary = cashSummary(db, id);
    attachment(res, 'caixa-' + id + '.csv', [['Indicador','Valor'], ['Caixa',id], ['Abertura UTC',summary.openedAt], ['Fechamento UTC',summary.closedAt], ...metrics(summary)]);
  });
  router.post('/cash/actions', (req, res) => res.json(cashAction(db, req.user, req.get('Idempotency-Key'), req.body?.action, req.body)));
  router.post('/admin/expenses', (req, res) => res.json(cashAction(db, req.user, req.get('Idempotency-Key'), 'expense', req.body)));
  router.get('/admin/expense-categories', (req, res) => res.json({ categories: db.prepare('SELECT id,name FROM expense_categories ORDER BY id').all(), businessDate: businessDate() }));
  router.get('/admin/reports', (req, res) => res.json(financialReport(db, req.query)));
  router.get('/admin/reports/sales.csv', (req, res) => {
    attachment(res, 'vendas.csv', [['Comanda','Unidade','Hora UTC','Produto','Categoria','Preço em centavos','Adicionais em centavos','Estado'],
      ...salesRows(db, req.query).map(row => [row.orderId,row.id,row.createdAt,row.name,row.category,row.priceCents,row.addonsCents,row.status])]);
  });
  router.get('/admin/reports/financial.csv', (req, res) => {
    const report = financialReport(db, req.query);
    attachment(res, 'relatorio-financeiro.csv', [
      ['Indicador','Centavos ou quantidade'], ['Início',report.start], ['Fim',report.end],
      ['Faturamento bruto',report.grossCents], ['Cancelamentos',report.cancelledCents], ['Descontos',report.discountsCents], ['Vendas líquidas',report.netSalesCents],
      ['Recebido líquido',report.receivedCents], ['A receber',report.pendingCents], ['Estornos',report.refundedCents],
      ['Despesas',report.expensesCents], ['Compras de estoque',report.inventoryExpensesCents],
      ['Fluxo operacional registrado',report.flowCents], ['Entradas de caixa manuais',report.manualEntriesCents],
      ['Saídas de caixa manuais',report.manualExitsCents], ['Pedidos',report.orders], ['Unidades',report.quantity],
      ['Ticket médio',report.averageCents], ['CMV',report.cogsCents], ['Lucro bruto estimado',report.grossProfitCents],
      ['Resultado operacional estimado',report.operatingResultCents],
      [], ['Método','Bruto em centavos','Estornos em centavos','Líquido em centavos'],
      ...report.payments.map(row => [row.method,row.grossCents,row.refundedCents,row.netCents]),
      [], ['Data','Categoria','Descrição','Forma','Valor em centavos'],
      ...report.expenses.map(row => [row.date,row.category,row.description,row.method,row.amountCents])
    ]);
  });
  return router;
}
