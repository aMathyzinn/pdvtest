window.PLCash = function (pos) {
  'use strict';
  var browserStorage = window.PLOffline.storage;
  var node = pos.node, api = pos.api, money = pos.money, user, session = null;
  var view, sequence = 0, sent, busy = false;
  var methods = { cash: 'Dinheiro', pix: 'PIX', debit: 'Débito', credit: 'Crédito' };
  var moves = { entry: 'Entrada manual', exit: 'Saída manual', withdrawal: 'Sangria', supply: 'Suprimento' };
  function byId(id) { return document.getElementById(id); }
  function host() { return byId('operations-list'); }
  function status(value) { byId('operations-status').textContent = value; }
  function text(parent, tag, value, className) { parent.appendChild(node(tag, className || '', value)); }
  function button(target, value, handler) {
    var element = node('button', 'quiet', value);
    element.type = 'button';
    element.onclick = handler;
    target.appendChild(element);
    return element;
  }
  function link(target, label, url) {
    var element = node('a', 'quiet export-link', label);
    if (window.PLPortable) {
      element.href = '#';
      element.onclick = function (event) {
        event.preventDefault();
        api('GET', url, null, function (code, data) {
          if (code !== 200) return status(pos.message(data, 'Falha ao exportar.'));
          window.PLPortable.download(data, url.split('?')[0].split('/').pop(), 'text/csv;charset=utf-8');
        });
      };
    } else element.href = '/api/v1' + url;
    target.appendChild(element);
  }
  function form(target, title, submitLabel, handler) {
    var element = node('form', 'inline-form finance-form');
    if (title) text(element, 'h2', title);
    var body = node('div'), submit = node('button', 'primary', submitLabel);
    element.appendChild(body);
    element.appendChild(submit);
    element.onsubmit = function (event) {
      event.preventDefault();
      handler();
    };
    target.appendChild(element);
    return body;
  }
  function field(parent, label, value, length) {
    var wrapper = node('label', 'field', label), input = node('input');
    input.value = value || '';
    input.maxLength = length || 250;
    wrapper.appendChild(input);
    parent.appendChild(wrapper);
    return input;
  }
  function select(parent, label, entries) {
    var wrapper = node('label', 'field', label), control = node('select');
    control.setAttribute('aria-label', label);
    entries.forEach(function (entry) {
      var option = node('option', '', entry[1]);
      option.value = entry[0];
      control.appendChild(option);
    });
    wrapper.appendChild(control);
    parent.appendChild(wrapper);
    return control;
  }
  function cents(value) {
    var match = value.trim().match(/^(\d{1,7})(?:[,.](\d{1,2}))?$/);
    return match ? Number(match[1]) * 100 + Number(((match[2] || '') + '00').slice(0, 2)) : null;
  }
  function read(path, handler) {
    var expected = sequence;
    api('GET', path, null, function (code, data) {
      if (!view || sequence !== expected) return;
      if (code !== 200) return status(pos.message(data, 'Não foi possível carregar os dados.'));
      handler(data);
    });
  }
  function requestKey() { return 'pl-cash-request-' + user.id; }
  function updateRetry() {
    byId('retry-cash').hidden = !sent;
    byId('retry-cash').disabled = busy;
  }
  function persist() {
    try {
      if (sent) browserStorage().setItem(requestKey(), JSON.stringify(sent));
      else browserStorage().removeItem(requestKey());
    } catch (ignore) {}
    updateRetry();
  }
  function retry() {
    if (!sent || busy) return;
    var actor = user;
    busy = true;
    updateRetry();
    if (view) status('Enviando…');
    api('POST', sent.path, sent.data, function (code, data) {
      if (actor !== user) return;
      busy = false;
      updateRetry();
      if (!code || code >= 500 || code === 401) {
        if (view) status('Resultado sem confirmação. Use Reenviar operação de caixa após reconectar.');
        return;
      }
      sent = null;
      persist();
      if (code !== 200) {
        var label = pos.message(data, 'Operação recusada.');
        if (code === 409 && view === 'cash') renderCash(label);
        else if (view) status(label);
        else byId('retry-cash-status').textContent = label;
        return;
      }
      refresh();
      if (view === 'cash') renderCash('Operação confirmada.');
      else if (view === 'finance') renderFinance('Despesa registrada.');
    }, sent.key);
  }
  function write(path, data) {
    if (sent) return status('Reenvie a operação de caixa pendente antes de continuar.');
    sent = { path: path, data: data, key: 'cash-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) +
      '-' + Math.random().toString(36).slice(2) };
    persist();
    retry();
  }
  function refresh() {
    if (!user) return;
    var actor = user;
    api('GET', '/cash/status', null, function (code, data) {
      if (actor !== user) return;
      session = code === 200 ? data.id : null;
      byId('cash-state').textContent = code === 200 ? (session ? 'Caixa aberto' : 'Caixa fechado') : 'Caixa indisponível';
      byId('cash-state').className = session ? 'cash-state cash-open' : 'cash-state';
    });
  }
  function facts(target, rows) {
    var grid = node('dl', 'finance-facts');
    rows.forEach(function (row) {
      var item = node('div');
      text(item, 'dt', row[0]);
      text(item, 'dd', row[1]);
      grid.appendChild(item);
    });
    target.appendChild(grid);
  }
  function table(target, title, headers, rows) {
    text(target, 'h2', title);
    if (!rows.length) return text(target, 'p', 'Nenhum registro neste período.', 'draft-note');
    var wrapper = node('div', 'finance-table-wrap'), element = node('table', 'finance-table');
    var head = node('thead'), header = node('tr'), body = node('tbody');
    headers.forEach(function (label) { text(header, 'th', label); });
    head.appendChild(header);
    element.appendChild(head);
    rows.forEach(function (row) {
      var line = node('tr');
      row.forEach(function (value) { text(line, 'td', value); });
      body.appendChild(line);
    });
    element.appendChild(body);
    wrapper.appendChild(element);
    target.appendChild(wrapper);
  }
  function dayLabel(value) { return value ? value.split('-').reverse().join('/') : ''; }
  function when(value) {
    if (!value) return 'Em aberto';
    return new Date(Date.parse(value)).toLocaleString('pt-BR');
  }
  function cashPanel(summary, parent, editable) {
    text(parent, 'h2', 'Caixa #' + summary.id);
    text(parent, 'p', 'Aberto por ' + summary.openedBy + ' · ' + when(summary.openedAt) +
      (summary.closedAt ? ' · Fechado por ' + summary.closedBy + ' · ' + when(summary.closedAt) : ''), 'draft-note');
    if (summary.openingNote) text(parent, 'p', summary.openingNote, 'draft-note');
    var rows = [
      ['Vendas registradas no turno', money(summary.soldCents)], ['Descontos do turno', money(summary.discountsCents || 0)], ['Recebido líquido', money(summary.receivedCents)],
      ['Pendente em todas as comandas', money(summary.pendingCents)], ['Despesas vinculadas', money(summary.expensesCents)],
      ['Estornos do turno', money(summary.refundedCents)], ['Saldo inicial em dinheiro', money(summary.openingCents)],
      ['Dinheiro físico esperado', money(summary.expectedCents)], ['Pedidos com vendas', String(summary.orders)],
      ['Ticket médio do turno', money(summary.averageCents)]
    ];
    if (summary.closedAt) {
      rows.push(['Dinheiro físico contado', money(summary.countedCents)], ['Diferença de caixa', money(summary.differenceCents)]);
      if (summary.closingNote) text(parent, 'p', summary.closingNote, 'draft-note');
    }
    facts(parent, rows);
    table(parent, 'Recebimentos do turno', ['Forma', 'Registrado', 'Estornado', 'Líquido'], Object.keys(methods).map(function (method) {
      return [methods[method], money(summary.payments[method]), money(summary.refunds[method]), money(summary.payments[method] - summary.refunds[method])];
    }));
    if (editable) {
      var actions = node('div', 'actions'), editor = node('div');
      parent.appendChild(actions);
      parent.appendChild(editor);
      button(actions, 'Registrar movimentação', function () {
        editor.textContent = '';
        var kind, value, description;
        var body = form(editor, 'Movimentação de dinheiro', 'Salvar movimentação', function () {
          write('/cash/actions', { action: 'move', sessionId: summary.id, kind: kind.value,
            amountCents: cents(value.value), description: description.value });
        });
        kind = select(body, 'Tipo', Object.keys(moves).map(function (key) { return [key, moves[key]]; }));
        value = field(body, 'Valor', '', 12);
        description = field(body, 'Motivo');
      });
      button(actions, 'Fechar caixa', function () {
        editor.textContent = '';
        var value, comment;
        var body = form(editor, 'Contagem da gaveta', 'Confirmar fechamento', function () {
          write('/cash/actions', { action: 'close', sessionId: summary.id, expectedCents: summary.expectedCents,
            countedCents: cents(value.value), note: comment.value });
        });
        text(body, 'p', 'Esperado ' + money(summary.expectedCents), 'draft-note');
        value = field(body, 'Dinheiro contado', '', 12);
        comment = field(body, 'Observações');
        var difference = node('p', 'draft-note');
        body.appendChild(difference);
        value.oninput = function () {
          var counted = cents(value.value);
          difference.textContent = counted === null ? '' : 'Diferença ' + money(counted - summary.expectedCents);
        };
      });
    }
    link(parent, 'Exportar caixa em CSV', '/cash/sessions/' + summary.id + '/export.csv');
    table(parent, 'Movimentações de dinheiro', ['Horário', 'Tipo', 'Valor', 'Motivo', 'Operador'], summary.movements.map(function (move) {
      return [when(move.createdAt), moves[move.kind], money(move.amountCents), move.description, move.operator];
    }));
    table(parent, 'Despesas vinculadas ao turno', ['Data', 'Categoria', 'Descrição', 'Forma', 'Valor'], summary.expenses.map(function (expense) {
      return [dayLabel(expense.expenseDate), expense.category, expense.description, methods[expense.method], money(expense.amountCents)];
    }));
  }
  function renderCash(label) {
    sequence++;
    host().textContent = '';
    status(label || 'Carregando caixa…');
    read('/cash/status', function (data) {
      session = data.id;
      status(label || '');
      var panel = node('section', 'finance-section');
      host().appendChild(panel);
      if (session) read('/cash/sessions/' + session, function (summary) { cashPanel(summary, panel, !summary.closedAt); });
      else {
        var value, notes;
        var opening = form(panel, 'Abrir caixa', 'Confirmar abertura', function () {
          write('/cash/actions', { action: 'open', openingCents: cents(value.value), note: notes.value });
        });
        value = field(opening, 'Saldo inicial em dinheiro', '0,00', 12);
        notes = field(opening, 'Observações');
      }
      var history = node('section', 'finance-section');
      text(history, 'h2', 'Fechamentos anteriores');
      host().appendChild(history);
      function loadPage(before) {
        read('/cash/sessions' + (before ? '?before=' + before : ''), function (data) {
          var previous = data.sessions.filter(function (row) { return !!row.closedAt; });
          if (!before && !previous.length) text(history, 'p', 'Nenhum fechamento registrado.', 'draft-note');
          previous.forEach(function (row) {
            button(history, 'Caixa #' + row.id + ' · ' + when(row.closedAt), function () {
              read('/cash/sessions/' + row.id, function (summary) {
                host().textContent = '';
                button(host(), 'Voltar ao caixa', function () { renderCash(); });
                cashPanel(summary, host(), false);
              });
            });
          });
          if (data.nextBefore) button(history, 'Mais fechamentos', function () {
            this.parentNode.removeChild(this);
            loadPage(data.nextBefore);
          });
        });
      }
      loadPage();
    });
  }
  function reportPanel(data, parent, query) {
    parent.textContent = '';
    text(parent, 'h2', dayLabel(data.start) + (data.start === data.end ? '' : ' a ' + dayLabel(data.end)));
    facts(parent, [
      ['Faturamento bruto', money(data.grossCents)], ['Cancelamentos', money(data.cancelledCents)], ['Descontos', money(data.discountsCents)],
      ['Vendas líquidas', money(data.netSalesCents)], ['Recebido líquido', money(data.receivedCents)],
      ['A receber nas comandas do período', money(data.pendingCents)], ['Despesas', money(data.expensesCents)],
      ['Compras para estoque', money(data.inventoryExpensesCents)], ['Despesas operacionais', money(data.operatingExpensesCents)],
      ['Fluxo de recebimentos e despesas', money(data.flowCents)], ['Entradas manuais', money(data.manualEntriesCents)],
      ['Saídas manuais', money(data.manualExitsCents)], ['Ticket médio', money(data.averageCents)],
      ['Pedidos', String(data.orders)], ['Produtos vendidos', String(data.quantity)],
      ['Custo dos produtos vendidos', data.cogsCents === null ? 'Indisponível' : money(data.cogsCents)],
      ['Lucro bruto estimado', data.grossProfitCents === null ? 'Custos pendentes' : money(data.grossProfitCents)],
      ['Resultado operacional estimado', data.operatingResultCents === null ? 'Custos pendentes' : money(data.operatingResultCents)]
    ]);
    facts(parent, [['Período anterior', dayLabel(data.previous.start) + ' a ' + dayLabel(data.previous.end)],
      ['Vendas líquidas anteriores', money(data.previous.netSalesCents)],
      ['Diferença de vendas líquidas', money(data.netSalesCents - data.previous.netSalesCents)]]);
    link(parent, 'Exportar vendas em CSV', '/admin/reports/sales.csv' + query);
    link(parent, 'Exportar financeiro em CSV', '/admin/reports/financial.csv' + query);
    table(parent, 'Formas de pagamento', ['Forma', 'Recebido', 'Estornado', 'Líquido'], data.payments.map(function (row) {
      return [methods[row.method], money(row.grossCents), money(row.refundedCents), money(row.netCents)];
    }));
    table(parent, 'Produtos mais vendidos', ['Produto', 'Unidades', 'Vendas'], data.products.slice(0, 10).map(function (row) {
      return [row.name, String(row.quantity), money(row.soldCents)];
    }));
    table(parent, 'Produtos menos vendidos', ['Produto', 'Unidades', 'Vendas'], data.products.slice().reverse().slice(0, 10).map(function (row) {
      return [row.name, String(row.quantity), money(row.soldCents)];
    }));
    table(parent, 'Vendas por categoria', ['Categoria', 'Vendas'], data.categories.map(function (row) { return [row.name, money(row.soldCents)]; }));
    table(parent, 'Adicionais mais escolhidos', ['Adicional', 'Quantidade'], data.addons.map(function (row) { return [row.name, String(row.quantity)]; }));
    table(parent, 'Horários de maior movimento', ['Hora', 'Pedidos'], data.hours.map(function (row) { return [row.hour + 'h', String(row.orders)]; }));
    table(parent, 'Evolução das vendas', ['Dia', 'Vendas'], data.days.map(function (row) { return [dayLabel(row.date), money(row.soldCents)]; }));
    table(parent, 'Dias de maior faturamento', ['Dia', 'Vendas'], data.days.slice().sort(function (a,b) { return b.soldCents - a.soldCents; })
      .slice(0, 7).map(function (row) { return [dayLabel(row.date), money(row.soldCents)]; }));
    table(parent, 'Despesas registradas', ['Data', 'Categoria', 'Descrição', 'Forma', 'Valor'], data.expenses.map(function (row) {
      return [dayLabel(row.date), row.category, row.description, methods[row.method], money(row.amountCents)];
    }));
  }
  function renderFinance(label) {
    sequence++;
    host().textContent = '';
    status(label || '');
    var section = node('section', 'finance-section'), result = node('div');
    host().appendChild(section);
    var expenses = node('div');
    button(section, 'Registrar despesa', function () {
      if (expenses.firstChild) { expenses.textContent = ''; return; }
      read('/admin/expense-categories', function (data) {
        var category, method, day, value, description, linked, expenseSessionId = session;
        var body = form(expenses, 'Despesa', 'Confirmar despesa', function () {
          write('/admin/expenses', { categoryId: Number(category.value), method: method.value, expenseDate: day.value,
            amountCents: cents(value.value), description: description.value, fromDrawer: linked.checked, sessionId: expenseSessionId });
        });
        category = select(body, 'Categoria', data.categories.map(function (row) { return [row.id, row.name]; }));
        value = field(body, 'Valor', '', 12);
        day = field(body, 'Data (AAAA-MM-DD)', data.businessDate, 10);
        description = field(body, 'Descrição');
        method = select(body, 'Forma de pagamento', Object.keys(methods).map(function (key) { return [key, methods[key]]; }));
        var check = node('label', 'check');
        linked = node('input');
        linked.type = 'checkbox';
        check.appendChild(linked);
        check.appendChild(document.createTextNode(' Vincular esta despesa ao caixa aberto'));
        body.appendChild(check);
      });
    });
    section.appendChild(expenses);
    var period, from, to, dates;
    function update() {
      var query = '?period=' + period.value;
      if (period.value === 'custom') query += '&from=' + encodeURIComponent(from.value) + '&to=' + encodeURIComponent(to.value);
      sequence++;
      status('Buscando relatório…');
      read('/admin/reports' + query, function (data) {
        status(label || '');
        label = null;
        reportPanel(data, result, query);
      });
    }
    var filters = form(section, 'Relatório comercial', 'Aplicar período', update);
    period = select(filters, 'Período', [['today','Hoje'],['yesterday','Ontem'],['week','Semana'],['month','Mês'],['year','Ano'],['custom','Personalizado']]);
    dates = node('div');
    filters.appendChild(dates);
    from = field(dates, 'De (AAAA-MM-DD)', '', 10);
    to = field(dates, 'Até (AAAA-MM-DD)', '', 10);
    period.onchange = function () { dates.hidden = period.value !== 'custom'; };
    dates.hidden = true;
    section.appendChild(result);
    update();
  }
  var retryButton = button(byId('navigation'), 'Reenviar operação de caixa', function () {
    if (!view) {
      byId('cash-nav').click();
    }
    retry();
  });
  retryButton.id = 'retry-cash';
  retryButton.hidden = true;
  var retryStatus = node('span', 'cash-retry-status');
  retryStatus.id = 'retry-cash-status';
  byId('navigation').appendChild(retryStatus);
  setInterval(function () { refresh(); if (sent && !busy) retry(); }, 15000);
  return {
    session: function () { return session; },
    refresh: refresh,
    enter: function (target) {
      view = target;
      if (target === 'cash') renderCash();
      else renderFinance();
    },
    leave: function () { view = null; sequence++; },
    signIn: function (operator) {
      user = operator;
      retryStatus.textContent = '';
      try { sent = JSON.parse(browserStorage().getItem(requestKey())); } catch (ignore) { sent = null; }
      updateRetry();
      byId('cash-state').hidden = false;
      byId('finance-nav').hidden = user.role !== 'admin';
      refresh();
    },
    signOut: function () {
      user = view = sent = session = null;
      sequence++;
      busy = false;
      updateRetry();
      byId('cash-state').hidden = true;
    }
  };
};
