/* global localStorage */
window.PLOrders = function (pos) {
  'use strict';
  var browserStorage = window.PLOffline.storage;
  var node = pos.node, api = pos.api, money = pos.money;
  var finance = window.PLCash(pos), admin, adminLoading;
  var user, view = 'pos', selected, customerId, busy = false, pending, hasDraft = false;
  var readSequence = 0, counterRead = 0, counterVersion = null;
  var counterPane = 'queue', counterModal = false, counterFocus, pausedDrafts = [], expandedItems = {};
  var queue = [], draining = false, blocked = null;
  var names = { open: 'Comandas', history: 'Histórico', settings: 'Configurações', cash: 'Caixa', finance: 'Gestão', stock: 'Estoque' };
  var states = { open: 'Aberto', waiting: 'Aguardando preparo', preparing: 'Em preparo', ready: 'Pronto',
    delivered: 'Entregue', cancelled: 'Cancelado', pending: 'Pendente', partial: 'Parcialmente pago',
    paid: 'Pago', refunded: 'Estornado' };
  var methods = { pix: 'PIX', cash: 'Dinheiro', debit: 'Débito', credit: 'Crédito' };
  function byId(id) { return document.getElementById(id); }
  function button(label, handler, strong) {
    var control = node('button', strong ? 'primary' : 'quiet', label);
    control.type = 'button';
    control.onclick = handler;
    return control;
  }
  function field(parent, text, value, max) {
    var label = node('label', 'field', text), input = node('input');
    input.value = value || '';
    input.maxLength = max || 250;
    label.appendChild(input);
    parent.appendChild(label);
    return input;
  }
  function key() {
    var crypto = window.crypto || window.msCrypto;
    if (crypto && crypto.getRandomValues && window.Uint32Array) {
      var bytes = new Uint32Array(4);
      crypto.getRandomValues(bytes);
      return Array.prototype.map.call(bytes, function (value) { return ('00000000' + value.toString(16)).slice(-8); }).join('');
    }
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '-' + Math.random().toString(36).slice(2);
  }
  function notice(text) {
    byId(view === 'pos' ? 'draft-status' : 'operations-status').textContent = text;
  }
  function pendingKey() { return 'pl-order-request-' + user.id; }
  function queueKey() { return 'pl-order-queue-' + user.id + '-'; }
  function readQueue() {
    if (!user) return;
    var prefix = queueKey(), list = [];
    try {
      for (var i = 0; i < browserStorage().length; i++) {
        var name = browserStorage().key(i);
        if (name && name.indexOf(prefix) === 0) {
          var item = JSON.parse(browserStorage().getItem(name));
          if (item && item.key === name.slice(prefix.length) && item.data && Array.isArray(item.data.items)) list.push(item);
        }
      }
    } catch (ignore) { return; }
    list.sort(function (a,b) { return a.at - b.at || (a.key < b.key ? -1 : 1); });
    if (blocked && (!list.length || !queue.length || list[0].key !== queue[0].key)) blocked = null;
    queue = list;
    queueButton();
  }
  window.addEventListener('storage', function (event) {
    if (user && event.key && event.key.indexOf(queueKey()) === 0) { readQueue(); if (view === 'queue') displayQueue(); }
  });
  function queueButton() {
    var retry = byId('retry-order');
    retry.hidden = !pending && !queue.length;
    retry.textContent = queue.length ? 'Pedidos na fila (' + queue.length + ')' : 'Reenviar operação pendente';
    updateCounterLabel();
  }
  function saveQueue(next) {
    try {
      next.forEach(function (entry) {
        if (!queue.some(function (waiting) { return waiting.key === entry.key; })) browserStorage().setItem(queueKey() + entry.key, JSON.stringify(entry));
      });
      queue.forEach(function (entry) {
        if (!next.some(function (waiting) { return waiting.key === entry.key; })) browserStorage().removeItem(queueKey() + entry.key);
      });
    } catch (ignore) { notice('O navegador não conseguiu guardar a fila. Preserve o pedido aberto.'); return false; }
    readQueue();
    return true;
  }
  function enqueue(id, data) {
    var entry = { key: key(), id: id, data: data, at: Date.now() };
    if (!saveQueue(queue.concat([entry]))) {
      if ((window.PLPortable || window.navigator.onLine !== false) && !pending) send('order', id, data, null, true);
      return;
    }
    var current = selected;
    pos.clearDraft();
    resetIdentity();
    setSelected(null);
    setCounterPane('queue');
    if (narrowCounter()) closeCounter();
    notice(current ? 'Novos itens guardados na fila local.' : 'Pedido guardado na fila local.');
    flushQueue();
  }
  function flushQueue() {
    if (!user || pos.isLocal() || busy || pending || draining) return;
    readQueue();
    if (blocked || !queue.length) return;
    var entry = queue[0], actor = user;
    draining = true;
    api('POST', entry.id === null ? '/orders' : '/orders/' + entry.id + '/actions', entry.data, function (code, data) {
      if (actor !== user) return;
      draining = false;
      if (!code || code >= 500 || code === 401 || code === 429) {
        notice(code === 401 ? 'Entre novamente para sincronizar os pedidos da fila.' :
          'Envio sem confirmação. O pedido ficou na fila local.');
        return;
      }
      if (code !== 200) {
        blocked = pos.message(data, 'O servidor recusou o pedido.');
        queueButton();
        notice(blocked + ' Abra Pedidos na fila para revisar.');
        if (view === 'queue') displayQueue();
        return;
      }
      if (!saveQueue(queue.filter(function (row) { return row.key !== entry.key; }))) return;
      if (view === 'pos') {
        notice('Comanda #' + data.id + ' registrada.');
        refreshCounter();
      }
      if (view === 'queue') displayQueue();
      flushQueue();
    }, entry.key);
  }
  function displayQueue() {
    readSequence++;
    view = 'queue';
    finance.leave();
    pos.visible('workspace', false);
    pos.visible('operations', true);
    byId('operations-title').textContent = 'Pedidos na fila';
    var list = byId('operations-list');
    list.textContent = '';
    notice(blocked || '');
    if (!queue.length) list.appendChild(node('p', 'draft-note', 'Todos os pedidos foram confirmados.'));
    else list.appendChild(button('Tentar sincronizar', function () { blocked = null; flushQueue(); }));
    queue.forEach(function (entry, index) {
      var card = node('article', 'order-list-row');
      var title = (entry.id ? 'Comanda #' + entry.id : 'Novo pedido') +
        (entry.data.customerName ? ' · ' + entry.data.customerName : '');
      card.appendChild(node('strong', '', title));
      card.appendChild(node('p', 'draft-note', entry.data.items.length + ' unidade(s) · ' + timeLabel(new Date(entry.at).toISOString())));
      if (!index && blocked) card.appendChild(button('Revisar no atendimento', function () {
        if (hasDraft || draining) return notice('Limpe ou registre a seleção atual antes de recuperar este pedido.');
        if (!pos.menu()) return notice('Carregue o cardápio antes de recuperar o pedido.');
        function recover(order) {
          var unavailableIds = entry.data.items.filter(function (item) {
            return !pos.menu().products.some(function (product) { return product.id === item.productId; });
          });
          if (unavailableIds.length && !window.confirm('Alguns produtos não estão no cardápio atual. Recuperar somente os itens disponíveis?')) return;
          if (!saveQueue(queue.filter(function (row) { return row.key !== entry.key; }))) return;
          blocked = null;
          pos.refreshMenu();
          switchView('pos');
          setSelected(order);
          if (!order) {
            customerId = entry.data.customerId || null;
            byId('customer-name').value = entry.data.customerName || '';
            byId('table-label').value = entry.data.tableLabel || '';
            byId('takeaway').checked = !!entry.data.takeaway;
          }
          var unavailable = pos.restoreDraft(entry.data.items);
          notice(unavailable.length ? 'Itens indisponíveis nesta revisão: ' + unavailable.join(', ') : 'Revise a seleção antes de enviar novamente.');
        }
        if (!entry.id) return recover(null);
        api('GET', '/orders/' + entry.id, null, function (code, order) {
          if (code !== 200 || order.closedAt || order.cancelledAt) return notice('A comanda original não pode receber novos itens.');
          recover(order);
        });
      }));
      if (!index && blocked) card.appendChild(button('Descartar pedido recusado', function () {
        if (draining || !window.confirm('Descartar este pedido que o servidor recusou?')) return;
        if (saveQueue(queue.slice(1))) { blocked = null; displayQueue(); flushQueue(); }
      }));
      list.appendChild(card);
    });
  }
  function remember() {
    try {
      if (pending) browserStorage().setItem(pendingKey(), JSON.stringify(pending));
      else browserStorage().removeItem(pendingKey());
    } catch (ignore) {}
    queueButton();
  }
  function updateButton() {
    byId('submit-order').disabled = !hasDraft || busy || !!pending;
  }
  function send(action, id, data, onSuccess, fromDraft) {
    if (!user || busy) return;
    if (pending) return notice('Reenvie a operação pendente antes de continuar.');
    pending = { key: key(), id: id, data: data, fromDraft: !!fromDraft };
    remember();
    retry(onSuccess, action);
  }
  function retry(onSuccess, action) {
    if (!pending || busy || pos.isLocal()) return;
    var request = pending;
    var actor = user;
    busy = true;
    updateButton();
    byId('retry-order').disabled = true;
    notice('Enviando…');
    api('POST', request.id === null ? '/orders' : '/orders/' + request.id + '/actions', request.data, function (status, data) {
      if (actor !== user) return;
      busy = false;
      byId('retry-order').disabled = false;
      if (!status || status >= 500 || status === 401) {
        notice(status === 401 ? 'A sessão expirou. Entre novamente para reenviar a operação.' :
          'Envio sem confirmação. Reenvie a mesma operação quando a conexão voltar.');
        return;
      }
      if (status === 200 && request.fromDraft) pos.clearDraft();
      pending = null;
      remember();
      updateButton();
      if (status !== 200) {
        if (status === 409 && request.id && view !== 'pos') {
          openDetail(request.id, pos.message(data, 'Operação recusada.'));
          return;
        }
        if (status === 409 && selected) {
          api('GET', '/orders/' + selected.id, null, function (result, order) {
            if (result === 200 && selected && selected.id === order.id) {
              setSelected(order);
              if (order.closedAt || order.cancelledAt) notice('A comanda está encerrada. Limpe a seleção antes de iniciar outra.');
            }
          });
        }
        notice(pos.message(data, 'Operação recusada.'));
        return;
      }
      if (request.fromDraft) {
        resetIdentity();
        setSelected(null);
        notice('Comanda #' + data.id + ' registrada.');
        if (view === 'pos') linkToOrder(data);
        else openDetail(data.id);
      } else if (onSuccess) onSuccess(data);
      else if (view !== 'pos') openDetail(data.id, 'Operação confirmada.');
      else {
        notice('Operação confirmada na comanda #' + data.id + '.');
        linkToOrder(data);
      }
      if (request.data.action === 'kitchen' && view === 'pos') refreshCounter();
    }, request.key);
  }
  function linkToOrder(order) {
    var link = button('Abrir comanda #' + order.id, function () {
      switchView('open', true);
      openDetail(order.id);
    });
    byId('current-order').textContent = '';
    byId('current-order').appendChild(link);
  }
  function setSelected(order) {
    selected = order;
    try {
      if (order) browserStorage().setItem('pl-order-selection-' + user.id, JSON.stringify({
        id: order.id, version: order.version, customerName: order.customerName, tableLabel: order.tableLabel, takeaway: order.takeaway
      }));
      else browserStorage().removeItem('pl-order-selection-' + user.id);
    } catch (ignore) {}
    byId('draft-title').textContent = order ? 'Comanda #' + order.id : 'Novo pedido';
    byId('current-order').textContent = order ? 'Adicionando itens' + identityLabel(order) : '';
    byId('submit-order').textContent = order ? 'Enviar novos itens' : 'Registrar pedido';
    byId('new-order').hidden = !order;
    byId('counter-identify').hidden = !!order;
    byId('customer-fields').hidden = true;
    byId('counter-identify').setAttribute('aria-expanded', 'false');
  }
  function resetIdentity() {
    customerId = null;
    byId('customer-name').value = '';
    byId('table-label').value = '';
    byId('takeaway').checked = false;
    byId('customer-picker').hidden = true;
  }
  function identityLabel(order) {
    return (order.customerName ? ' · ' + order.customerName : '') + (order.tableLabel ? ' · Mesa ' + order.tableLabel : '') +
      (order.takeaway ? ' · Viagem' : '');
  }
  function listOptions(productId, kind) {
    var menu = pos.menu();
    if (!menu) return [];
    if (kind === 'modifierIds') return menu.modifiers.filter(function (entry) { return entry.productId === productId; });
    var ids = menu.productAddons.filter(function (entry) { return entry.productId === productId; })
      .map(function (entry) { return entry.addonId; });
    return menu.addons.filter(function (entry) { return ids.indexOf(entry.id) !== -1; });
  }
  function customization(item, value, save) {
    var form = node('form', 'inline-form'), output = {};
    var groups = [['addonIds', 'Adicionais'], ['modifierIds', 'Retirar ingredientes']];
    groups.forEach(function (group) {
      var available = listOptions(item.productId || item.id, group[0]).slice();
      var selectedIds = value[group[0]] || [];
      var existing = group[0] === 'addonIds' ? item.addons : item.modifiers;
      (existing || []).forEach(function (entry) {
        if (!available.some(function (option) { return option.id === entry.id; })) available.push(entry);
      });
      if (!available.length) return;
      var fieldset = node('fieldset'), legend = node('legend', '', group[1]);
      fieldset.appendChild(legend);
      output[group[0]] = [];
      available.forEach(function (option) {
        var label = node('label', 'check'), input = node('input');
        input.type = 'checkbox';
        input.checked = selectedIds.indexOf(option.id) !== -1;
        label.appendChild(input);
        label.appendChild(document.createTextNode(' ' + option.name + (option.priceCents ? ' · ' + money(option.priceCents) : '')));
        fieldset.appendChild(label);
        output[group[0]].push({ input: input, id: option.id });
      });
      form.appendChild(fieldset);
    });
    var note = field(form, 'Observação', value.note);
    var submit = node('button', 'primary', 'Salvar personalização');
    form.appendChild(submit);
    form.onsubmit = function (event) {
      event.preventDefault();
      var data = { note: note.value };
      groups.forEach(function (group) {
        data[group[0]] = (output[group[0]] || []).filter(function (entry) { return entry.input.checked; })
          .map(function (entry) { return entry.id; });
      });
      save(data);
    };
    return form;
  }
  function draftOptions(item, count, units, save) {
    var wrap = node('div', 'draft-custom');
    var editor = node('div');
    var toggle = button('Personalizar', function () {
      if (busy || pending) return;
      if (editor.firstChild) { editor.textContent = ''; return; }
      var selector = node('select');
      selector.setAttribute('aria-label', 'Unidade de ' + item.name);
      var label = node('label', 'field', 'Unidade'), section = node('div');
      for (var i = 0; i < count; i++) {
        var option = node('option', '', 'Unidade ' + (i + 1) + (units[i] ? ' · personalizada' : ''));
        option.value = i;
        selector.appendChild(option);
      }
      function pick() {
        var index = Number(selector.value);
        section.textContent = '';
        section.appendChild(customization(item, units[index] || {}, function (data) {
          if (busy || pending) return;
          units[index] = data;
          save(units);
        }));
      }
      label.appendChild(selector);
      editor.appendChild(label);
      editor.appendChild(section);
      selector.onchange = pick;
      pick();
    });
    wrap.appendChild(toggle);
    if (units.some(function (unit) { return !!unit; })) {
      units.forEach(function (unit, index) {
        if (!unit || index >= count) return;
        var addons = listOptions(item.id, 'addonIds').filter(function (entry) { return (unit.addonIds || []).indexOf(entry.id) !== -1; });
        var modifiers = listOptions(item.id, 'modifierIds').filter(function (entry) { return (unit.modifierIds || []).indexOf(entry.id) !== -1; });
        wrap.appendChild(node('p', 'draft-note', 'Unidade ' + (index + 1) + ': ' +
          addons.map(function (addon) { return addon.name; }).concat(modifiers.map(function (modifier) {
            return 'Sem ' + modifier.name;
          }), unit.note ? [unit.note] : []).join(' · ')));
      });
    }
    wrap.appendChild(editor);
    return wrap;
  }
  function addonTotal(value) {
    if (!value) return 0;
    return pos.menu().addons.reduce(function (sum, addon) {
      return sum + ((value.addonIds || []).indexOf(addon.id) !== -1 ? addon.priceCents : 0);
    }, 0);
  }
  function cents(value) {
    var match = value.trim().match(/^(\d{1,7})(?:[,.](\d{1,2}))?$/);
    return match ? Number(match[1]) * 100 + Number(((match[2] || '') + '00').slice(0, 2)) : null;
  }
  function currencyInput(value) { return (value / 100).toFixed(2).replace('.', ','); }
  function paymentForm(order, save) {
    var form = node('form', 'inline-form'), entries = [], container = node('div'), error = node('p', 'warning');
    function add(amount) {
      var row = node('div', 'payment-row'), methodLabel = node('label', 'field', 'Forma de pagamento'), select = node('select');
      Object.keys(methods).forEach(function (method) {
        var option = node('option', '', methods[method]);
        option.value = method;
        select.appendChild(option);
      });
      methodLabel.appendChild(select);
      row.appendChild(methodLabel);
      var input = field(row, 'Valor da parcela', amount, 12), cash = node('div');
      var received = field(cash, 'Dinheiro recebido', '', 12), change = node('p', 'draft-note');
      cash.hidden = true;
      function update() {
        cash.hidden = select.value !== 'cash';
        var tendered = cents(received.value), part = cents(input.value);
        change.textContent = tendered !== null && part !== null && tendered >= part ? 'Troco ' + money(tendered - part) : '';
      }
      [1000, 2000, 5000, 10000, 20000].forEach(function (value) {
        cash.appendChild(button(money(value), function () { received.value = currencyInput(value); update(); }));
      });
      cash.appendChild(change);
      row.appendChild(cash);
      select.onchange = input.oninput = received.oninput = update;
      var entry = { method: select, amount: input, received: received };
      row.appendChild(button('Remover parcela', function () {
        if (entries.length === 1) return;
        entries.splice(entries.indexOf(entry), 1);
        container.removeChild(row);
      }));
      entries.push(entry);
      container.appendChild(row);
    }
    form.appendChild(node('p', 'draft-note', 'Confirme apenas valores recebidos. PIX e cartão são conferidos pelo operador.'));
    form.appendChild(container);
    add(currencyInput(order.pendingCents));
    form.appendChild(button('Outra forma de pagamento', function () { if (entries.length < 8) add(''); }));
    form.appendChild(node('button', 'primary', 'Confirmar recebimento'));
    form.appendChild(error);
    form.onsubmit = function (event) {
      event.preventDefault();
      var payments = entries.map(function (entry) {
        var amount = cents(entry.amount.value);
        return { method: entry.method.value, amountCents: amount,
          tenderedCents: entry.method.value === 'cash' ? cents(entry.received.value) : amount };
      });
      if (!payments.every(function (value) { return value.amountCents > 0 && value.tenderedCents >= value.amountCents; })) {
        error.textContent = 'Confira o valor das parcelas e o dinheiro recebido.';
        return;
      }
      if (payments.reduce(function (sum, value) { return sum + value.amountCents; }, 0) > order.pendingCents) {
        error.textContent = 'As parcelas ultrapassam o saldo pendente.';
        return;
      }
      save(payments);
    };
    return form;
  }
  function operation(order, action, data, callback) {
    data.action = action;
    data.version = order.version;
    send(action, order.id, data, callback);
  }
  function toggleForm(host, factory) {
    host.textContent = '';
    host.appendChild(factory());
    var first = host.querySelector('input, select');
    if (first) first.focus();
  }
  function reasonForm(label, callback, amount, amountLabel) {
    var form = node('form', 'inline-form');
    var input = amount === undefined ? null : field(form, amountLabel || 'Valor a estornar', currencyInput(amount), 12);
    var reason = field(form, 'Justificativa', '', 250);
    reason.required = true;
    form.appendChild(node('button', 'primary', label));
    form.onsubmit = function (event) {
      event.preventDefault();
      if (reason.value.trim()) callback(reason.value, input ? cents(input.value) : null);
    };
    return form;
  }
  function timeLabel(stamp) {
    // The API uses UTC; the terminal clock must follow the quiosque timezone.
    var date = new Date(Date.parse(stamp));
    return ('0' + date.getHours()).slice(-2) + ':' + ('0' + date.getMinutes()).slice(-2);
  }
  function itemText(item) {
    var detail = item.addons.map(function (addon) { return addon.name; });
    item.modifiers.forEach(function (modifier) { detail.push('Sem ' + modifier.name); });
    if (item.note) detail.push(item.note);
    return detail.join(' · ');
  }
  function addUnit(host, order, item, kitchen, rerender) {
    var line = node('div', 'order-unit'), editor = node('div');
    line.appendChild(node('strong', '', item.name));
    line.appendChild(node('span', 'status-chip', states[item.status]));
    if (itemText(item)) line.appendChild(node('p', 'draft-note', itemText(item)));
    if (kitchen && item.addedVersion > 1) line.appendChild(node('p', 'change-marker', 'Incluído ou alterado · revisão ' + item.addedVersion));
    if (!kitchen) line.appendChild(node('p', 'price', money(item.totalCents)));
    if (item.status !== 'cancelled' && !order.closedAt && !order.cancelledAt) {
      if (kitchen && (item.status === 'waiting' || item.status === 'preparing')) {
        line.appendChild(button('Item pronto', function () { operation(order, 'kitchen', { itemId: item.id, status: 'ready' }, rerender); }));
      }
      if (kitchen && item.status === 'ready') {
        line.appendChild(button('Entregar item', function () { operation(order, 'kitchen', { itemId: item.id, status: 'delivered' }, rerender); }));
      }
      if (!kitchen && (item.status === 'waiting' || item.status === 'preparing')) {
        line.appendChild(button('Editar unidade', function () {
          toggleForm(editor, function () {
            return customization(item, { note: item.note, addonIds: item.addons.map(function (row) { return row.id; }),
              modifierIds: item.modifiers.map(function (row) { return row.id; }) }, function (data) {
              data.itemId = item.id;
              operation(order, 'edit', data, rerender);
            });
          });
        }));
      }
      if (!kitchen && user.role === 'admin') {
        line.appendChild(button('Cancelar unidade', function () {
          toggleForm(editor, function () {
            return reasonForm('Confirmar cancelamento da unidade', function (reason) {
              operation(order, 'cancelItem', { itemId: item.id, reason: reason }, rerender);
            });
          });
        }));
      }
    }
    line.appendChild(editor);
    host.appendChild(line);
  }
  function narrowCounter() {
    return window.matchMedia('(max-width: 720px)').matches;
  }
  function updateCounterLabel() {
    var count = byId('counter-count').textContent;
    var label = counterPane === 'editor' && hasDraft ? 'Ver seleção' : 'Pedidos (' + count + ')';
    byId('counter-launch').textContent = label + (queue.length ? ' · ' + queue.length + ' sem confirmação' : '');
  }
  function setCounterPane(next) {
    counterPane = next;
    pos.visible('counter-queue', next === 'queue');
    pos.visible('counter-editor', next === 'editor');
    byId('counter-orders').setAttribute('aria-pressed', String(next === 'queue'));
    byId('counter-compose').setAttribute('aria-pressed', String(next === 'editor'));
    updateCounterLabel();
  }
  function openCounter(mode, control) {
    var dock = byId('counter-dock');
    counterFocus = control;
    counterModal = true;
    dock.className = 'counter-dock ' + mode;
    dock.setAttribute('role', 'dialog');
    dock.setAttribute('aria-modal', 'true');
    pos.visible('counter-scrim', true);
    byId('counter-launch').setAttribute('aria-expanded', 'true');
    byId('counter-center').setAttribute('aria-pressed', 'true');
    byId('counter-center').textContent = 'Voltar à lateral';
    byId('counter-close').focus();
    if (counterPane === 'queue') refreshCounter();
  }
  function closeCounter() {
    if (!counterModal) return;
    var dock = byId('counter-dock');
    counterModal = false;
    dock.className = 'counter-dock';
    dock.removeAttribute('role');
    dock.removeAttribute('aria-modal');
    pos.visible('counter-scrim', false);
    byId('counter-launch').setAttribute('aria-expanded', 'false');
    byId('counter-center').setAttribute('aria-pressed', 'false');
    byId('counter-center').textContent = 'Centralizar';
    if (counterFocus && counterFocus.offsetWidth) counterFocus.focus();
    counterFocus = null;
  }
  function pausedKey() { return 'pl-counter-paused-' + user.id; }
  function renderPaused() {
    var host = byId('counter-paused');
    host.textContent = '';
    host.hidden = !pausedDrafts.length;
    if (!pausedDrafts.length) return;
    host.appendChild(node('h3', '', 'Seleções guardadas'));
    pausedDrafts.forEach(function (entry) {
      var label = entry.order ? 'Comanda #' + entry.order.id : (entry.name || 'Novo pedido');
      var name = 'Retomar ' + label + ' · ' + entry.quantity + (entry.quantity === 1 ? ' item' : ' itens');
      host.appendChild(button(name, function () { composeFor(entry.order, entry); }));
    });
  }
  function composeFor(order, resume) {
    if (!user || busy || pending) return;
    if (order && !resume && selected && selected.id === order.id) {
      if (selected.version <= order.version) setSelected(order);
      switchView('pos');
      setCounterPane('editor');
      closeCounter();
      return;
    }
    var matching = order && pausedDrafts.filter(function (row) { return row.order && row.order.id === order.id; })[0];
    resume = resume || matching;
    var next = pausedDrafts.filter(function (row) { return !resume || row.id !== resume.id; });
    var snapshot = pos.snapshotDraft();
    var quantity = Object.keys(snapshot.draft).reduce(function (sum, id) { return sum + Number(snapshot.draft[id] || 0); }, 0);
    var name = byId('customer-name').value.trim();
    var table = byId('table-label').value.trim();
    var takeaway = byId('takeaway').checked;
    if (quantity || name || table || takeaway) next.unshift({
      id: key(), order: selected, snapshot: snapshot, quantity: quantity,
      name: name, table: table, takeaway: takeaway, customerId: customerId
    });
    try { browserStorage().setItem(pausedKey(), JSON.stringify(next)); }
    catch (ignore) {
      if (next.length || pausedDrafts.length) { notice('O navegador não conseguiu guardar a seleção atual.'); return; }
    }
    pausedDrafts = next;
    resetIdentity();
    setSelected(order);
    if (!order && resume) {
      customerId = resume.customerId || null;
      byId('customer-name').value = resume.name;
      byId('table-label').value = resume.table;
      byId('takeaway').checked = resume.takeaway;
      if (resume.name || resume.table || resume.takeaway) {
        pos.visible('customer-fields', true);
        byId('counter-identify').setAttribute('aria-expanded', 'true');
      }
    }
    pos.useDraft(resume && resume.snapshot);
    renderPaused();
    switchView('pos');
    setCounterPane('editor');
    closeCounter();
    if (!narrowCounter()) byId('counter-compose').focus();
    else if (byId('counter-launch').offsetWidth) byId('counter-launch').focus();
    if (order && resume) {
      api('GET', '/orders/' + order.id, null, function (status, fresh) {
        if (!selected || selected.id !== order.id) return;
        if (status === 200 && !fresh.closedAt && !fresh.cancelledAt && fresh.version > selected.version) setSelected(fresh);
        if (status === 200 && (fresh.closedAt || fresh.cancelledAt)) notice('Esta comanda já foi encerrada. Abra um novo pedido para continuar.');
      });
    }
  }
  function groupedUnits(units) {
    var groups = [];
    units.forEach(function (item) {
      var detail = itemText(item);
      var fresh = item.addedVersion > 1 && item.status === 'waiting';
      var match = groups.filter(function (group) {
        return group.name === item.name && group.detail === detail && group.status === item.status && group.fresh === fresh;
      })[0];
      if (match) match.items.push(item);
      else groups.push({ name: item.name, detail: detail, status: item.status, fresh: fresh, items: [item] });
    });
    return groups;
  }
  function counterAction(order, status, itemId) {
    var data = { status: status };
    if (itemId !== undefined) data.itemId = itemId;
    operation(order, 'kitchen', data, function (fresh) {
      if (selected && selected.id === fresh.id) setSelected(fresh);
      notice(status === 'delivered' ? 'Comanda #' + order.id + ' entregue.' :
        (status === 'ready' ? 'Preparo atualizado.' : 'Comanda #' + order.id + ' em preparo.'));
    });
  }
  function renderCounter(orders, more, cached) {
    var list = byId('counter-queue-list');
    var old = document.activeElement;
    var focusKey = old && list.contains(old) && old.getAttribute('data-counter-action');
    list.textContent = '';
    byId('counter-count').textContent = orders.length + (more ? '+' : '');
    updateCounterLabel();
    if (!orders.length) list.appendChild(node('p', 'counter-empty', 'Nenhum pedido aguardando preparo ou entrega.'));
    orders.forEach(function (order) {
      var units = order.items.filter(function (item) { return item.status !== 'cancelled' && item.status !== 'delivered'; });
      if (!units.length) return;
      var age = Math.max(0, Math.floor((Date.now() - Date.parse(units[0].createdAt)) / 60000));
      var card = node('article', 'counter-ticket' + (age >= 15 ? ' overdue' : ''));
      card.appendChild(node('h3', '', '#' + order.id + identityLabel(order)));
      card.appendChild(node('p', 'counter-meta', age + ' min · ' + states[order.operational] +
        (order.financial === 'paid' ? ' · Pago' : '')));
      function ticketButton(host, text, action, handler, strong) {
        var control = button(text, handler, strong);
        control.setAttribute('aria-label', text + ' da comanda #' + order.id);
        control.setAttribute('data-counter-action', order.id + '-' + action);
        host.appendChild(control);
        return control;
      }
      var lines = node('ul', 'counter-items');
      var unitControls = [];
      groupedUnits(units).forEach(function (group) {
        var line = node('li', 'counter-item' + (group.fresh ? ' is-new' : ''));
        line.appendChild(node('strong', '', group.items.length + ' × ' + group.name));
        if (group.fresh) line.appendChild(node('span', 'counter-new-label', group.items.length > 1 ? 'Novos itens' : 'Novo item'));
        else if (group.status === 'ready') line.appendChild(node('span', 'counter-ready-label', 'Pronto'));
        if (group.detail) line.appendChild(node('p', 'counter-item-detail', group.detail));
        if (!cached && units.length > 1 && group.status !== 'ready') {
          var unitControl = ticketButton(line, group.items.length > 1 ? 'Marcar um pronto' : 'Item pronto', 'unit-' + group.items[0].id,
            function () { counterAction(order, 'ready', group.items[0].id); });
          unitControl.hidden = !expandedItems[order.id];
          unitControls.push(unitControl);
        }
        lines.appendChild(line);
      });
      card.appendChild(lines);
      var actions = node('div', 'counter-actions');
      if (!cached && order.operational === 'ready') ticketButton(actions, 'Entregar', 'deliver', function () { counterAction(order, 'delivered'); }, true);
      else if (!cached) ticketButton(actions, 'Marcar pronto', 'ready', function () { counterAction(order, 'ready'); }, true);
      if (!cached && order.operational === 'waiting') ticketButton(actions, 'Iniciar preparo', 'start', function () { counterAction(order, 'preparing'); });
      ticketButton(actions, 'Adicionar itens', 'append', function () { composeFor(order); });
      if (!cached) ticketButton(actions, 'Detalhes', 'detail', function () { switchView('open', true); openDetail(order.id); });
      if (unitControls.length) ticketButton(actions, 'Por item', 'units', function () {
        expandedItems[order.id] = !expandedItems[order.id];
        this.setAttribute('aria-expanded', String(expandedItems[order.id]));
        unitControls.forEach(function (control) { control.hidden = !expandedItems[order.id]; });
      }).setAttribute('aria-expanded', String(!!expandedItems[order.id]));
      card.appendChild(actions);
      list.appendChild(card);
    });
    if (more) list.appendChild(node('p', 'counter-meta', 'Mostrando os pedidos mais antigos.'));
    if (focusKey && counterPane === 'queue') {
      var replacement = list.querySelector('[data-counter-action="' + focusKey + '"]');
      if (replacement) replacement.focus();
      else byId('counter-orders').focus();
    }
  }
  function refreshCounter() {
    if (!user || view !== 'pos') return;
    if (pos.isLocal()) { showCachedCounter(); return; }
    var ticket = ++counterRead;
    api('GET', '/orders?scope=kitchen', null, function (status, result) {
      if (view !== 'pos' || ticket !== counterRead) return;
      if (status !== 200) {
        showCachedCounter();
        return;
      }
      if (selected) {
        var current = result.orders.filter(function (order) { return order.id === selected.id; })[0];
        if (current && current.version > selected.version) setSelected(current);
      }
      var snapshot = JSON.stringify([result.more, result.orders.map(function (order) {
        return [order.id, order.version, Math.floor(Date.now() / 60000)];
      })]);
      if (snapshot === counterVersion) return;
      counterVersion = snapshot;
      window.PLOffline.saveCounter(user.id, result);
      renderCounter(result.orders, result.more);
    });
  }
  function showCachedCounter() {
    var cached = window.PLOffline.counter(user.id);
    var signature = cached ? 'local-' + cached.savedAt : 'local-empty';
    if (counterVersion === signature) return;
    counterVersion = signature;
    if (!cached) { byId('counter-queue-list').textContent = 'Nenhuma fila salva neste navegador.'; return; }
    renderCounter(cached.orders, cached.more, true);
    byId('counter-queue-list').insertBefore(node('p', 'counter-meta', 'Fila salva às ' + timeLabel(new Date(cached.savedAt).toISOString()) + '. Preparo e entrega precisam de conexão.'), byId('counter-queue-list').firstChild);
  }
  function setLocalAccess(local) {
    Array.prototype.forEach.call(byId('navigation').querySelectorAll('[data-view]'), function (item) {
      if (item.getAttribute('data-view') === 'pos') return;
      var adminOnly = ['finance', 'settings', 'stock'].indexOf(item.getAttribute('data-view')) !== -1;
      item.hidden = local || (adminOnly && user.role !== 'admin');
    });
  }
  function renderDetail(order) {
    var list = byId('operations-list'), actions = node('div', 'actions'), editor = node('div');
    var canEdit = !order.closedAt && !order.cancelledAt;
    var rerender = function (updated) { renderDetail(updated); notice('Operação confirmada.'); };
    list.textContent = '';
    list.appendChild(button('Voltar à lista', function () { loadList(); }));
    var card = node('article', 'operation-card order-detail');
    card.appendChild(node('h2', '', 'Comanda #' + order.id + identityLabel(order)));
    card.appendChild(node('p', 'status-summary', states[order.operational] + ' · ' + states[order.financial]));
    card.appendChild(node('p', 'draft-note', 'Total ' + money(order.totalCents) + ' · Recebido ' +
      money(order.paidCents) + ' · Pendente ' + money(order.pendingCents) + (order.discountCents ? ' · Desconto ' + money(order.discountCents) : '')));
    if (canEdit) {
      actions.appendChild(button('Adicionar itens', function () {
        composeFor(order);
      }));
      actions.appendChild(button('Identificação', function () {
        toggleForm(editor, function () { return identityForm(order, rerender); });
      }));
      if (order.pendingCents > 0) actions.appendChild(button('Registrar pagamento', function () {
        var cashSessionId = finance.session();
        if (!cashSessionId) { finance.refresh(); return notice('Abra o caixa antes de registrar um recebimento.'); }
        toggleForm(editor, function () {
          return paymentForm(order, function (payments) { operation(order, 'pay', { payments: payments, cashSessionId: cashSessionId }, rerender); });
        });
      }, true));
      if (order.operational === 'delivered' && order.pendingCents === 0) actions.appendChild(button('Encerrar comanda', function () {
        operation(order, 'close', {}, rerender);
      }, true));
      if (user.role === 'admin') actions.appendChild(button('Desconto', function () {
        toggleForm(editor, function () {
          return reasonForm('Salvar desconto', function (reason, amount) {
            operation(order, 'discount', { amountCents: amount, reason: reason }, rerender);
          }, order.discountCents, 'Valor do desconto');
        });
      }));
      if (user.role === 'admin') actions.appendChild(button('Cancelar comanda', function () {
        toggleForm(editor, function () {
          return reasonForm('Confirmar cancelamento', function (reason) { operation(order, 'cancel', { reason: reason }, rerender); });
        });
      }));
    }
    actions.appendChild(button('Alterações', function () {
      api('GET', '/orders/' + order.id + '/events', null, function (code, result) {
        if (!editor.parentNode || !list.contains(editor)) return;
        if (code !== 200) return notice(pos.message(result, 'Histórico indisponível.'));
        editor.textContent = '';
        var labels = { create: 'Pedido registrado', append: 'Itens adicionados', identity: 'Identificação alterada', edit: 'Unidade editada',
          kitchen: 'Andamento do preparo', discount: 'Desconto alterado', pay: 'Pagamento registrado', refund: 'Estorno registrado', cancelItem: 'Unidade cancelada',
          cancel: 'Comanda cancelada', close: 'Comanda encerrada' };
        result.events.forEach(function (event) {
          editor.appendChild(node('p', 'event-row', timeLabel(event.createdAt) + ' · ' + event.operator + ' · ' +
            (labels[event.action] || event.action) + (event.detail.reason ? ' · ' + event.detail.reason : '')));
        });
      });
    }));
    card.appendChild(actions);
    card.appendChild(editor);
    order.items.forEach(function (item) { addUnit(card, order, item, false, rerender); });
    order.payments.forEach(function (payment) {
      var line = node('div', 'order-unit');
      line.appendChild(node('p', '', methods[payment.method] + ' · ' + money(payment.amountCents) +
        (payment.changeCents ? ' · Troco ' + money(payment.changeCents) : '') +
        (payment.refundedCents ? ' · Estornado ' + money(payment.refundedCents) : '')));
      if (user.role === 'admin' && !order.cancelledAt && payment.amountCents > payment.refundedCents) {
        var refund = node('div');
        line.appendChild(button('Estornar pagamento', function () {
          var cashSessionId = finance.session();
          if (!cashSessionId) { finance.refresh(); return notice('Abra o caixa antes de registrar um estorno.'); }
          toggleForm(refund, function () {
            return reasonForm('Confirmar estorno', function (reason, amount) {
              operation(order, 'refund', { paymentId: payment.id, amountCents: amount, reason: reason, cashSessionId: cashSessionId }, rerender);
            }, payment.amountCents - payment.refundedCents);
          });
        }));
        line.appendChild(refund);
      }
      card.appendChild(line);
    });
    list.appendChild(card);
  }
  function identityForm(order, callback) {
    var form = node('form', 'inline-form');
    var name = field(form, 'Nome do cliente', order.customerName, 100);
    var table = field(form, 'Mesa', order.tableLabel, 30);
    var label = node('label', 'check'), carry = node('input');
    carry.type = 'checkbox';
    carry.checked = !!order.takeaway;
    label.appendChild(carry);
    label.appendChild(document.createTextNode(' Para viagem'));
    form.appendChild(label);
    form.appendChild(node('button', 'primary', 'Salvar identificação'));
    form.onsubmit = function (event) {
      event.preventDefault();
      operation(order, 'identity', { customerId: name.value === order.customerName ? order.customerId : null,
        customerName: name.value, tableLabel: table.value, takeaway: carry.checked }, callback);
    };
    return form;
  }
  function openDetail(id, statusText) {
    var sequence = ++readSequence;
    notice(statusText || 'Carregando comanda…');
    api('GET', '/orders/' + id, null, function (code, result) {
      if (sequence !== readSequence || view === 'pos') return;
      if (code !== 200) return notice(pos.message(result, 'Comanda indisponível.'));
        renderDetail(result);
      notice(statusText || '');
    });
  }
  function loadList(before) {
    var scope = view;
    var sequence = ++readSequence;
    var destination = byId('operations-list');
    if (!before) {
      destination.textContent = '';
      notice('Carregando…');
    }
    api('GET', '/orders?scope=' + scope + (before ? '&before=' + before : ''), null, function (status, data) {
      if (view !== scope || sequence !== readSequence) return;
      if (status !== 200) return notice(pos.message(data, 'Não foi possível carregar a lista.'));
      notice('');
      if (!data.orders.length) destination.appendChild(node('p', 'draft-note', 'Nenhuma comanda neste painel.'));
      data.orders.forEach(function (order) {
        var row = node('article', 'order-list-row');
        row.appendChild(node('strong', '', '#' + order.id + identityLabel(order)));
        var created = new Date(Date.parse(order.createdAt));
        var today = new Date();
        var date = created.toDateString() === today.toDateString() ? '' : ('0' + created.getDate()).slice(-2) + '/' +
          ('0' + (created.getMonth() + 1)).slice(-2) + '/' + created.getFullYear() + ' ';
        row.appendChild(node('p', 'draft-note', date + timeLabel(order.createdAt) + ' · ' + states[order.operational] + ' · ' +
          states[order.financial] + ' · ' + money(order.totalCents)));
        row.appendChild(button('Abrir #' + order.id, function () { openDetail(order.id); }));
        destination.appendChild(row);
      });
      if (data.nextBefore) destination.appendChild(button('Carregar mais', function () {
        this.parentNode.removeChild(this);
        loadList(data.nextBefore);
      }));
    });
  }
  function openAdmin(target) {
    if (admin) return admin.enter(target);
    if (adminLoading) return;
    adminLoading = true;
    var script = node('script');
    script.src = '/js/admin.js';
    script.onload = function () {
      adminLoading = false;
      admin = window.PLAdmin(pos);
      if (view === 'stock' || view === 'settings') admin.enter(view);
    };
    script.onerror = function () { adminLoading = false; if (view === target) notice('Área administrativa indisponível. Abra a tela novamente.'); };
    document.head.appendChild(script);
  }
  function switchView(target, detail) {
    readSequence++;
    view = target;
    finance.leave();
    if (admin) admin.leave();
    pos.visible('workspace', target === 'pos');
    pos.visible('operations', target !== 'pos');
    var buttons = byId('navigation').querySelectorAll('[data-view]');
    Array.prototype.forEach.call(buttons, function (item) {
      item.setAttribute('aria-pressed', String(item.getAttribute('data-view') === target));
    });
    if (target === 'pos') { refreshCounter(); return; }
    closeCounter();
    byId('operations-title').textContent = names[target];
    byId('operations-list').textContent = '';
    notice('');
    if (detail) return;
    if (target === 'settings' || target === 'stock') openAdmin(target);
    else if (target === 'cash' || target === 'finance') finance.enter(target);
    else loadList();
  }
  byId('navigation').onclick = function (event) {
    var target = event.target.getAttribute('data-view');
    if (target && !busy) switchView(target);
  };
  var retryButton = button('Reenviar operação pendente', function () { if (pending) retry(); else displayQueue(); }, true);
  retryButton.id = 'retry-order';
  retryButton.hidden = true;
  byId('navigation').appendChild(retryButton);
  byId('new-order').onclick = byId('counter-new').onclick = function () { composeFor(null); };
  byId('counter-orders').onclick = function () { setCounterPane('queue'); refreshCounter(); };
  byId('counter-compose').onclick = function () { setCounterPane('editor'); };
  byId('counter-launch').onclick = function () { openCounter('is-floating', this); };
  byId('counter-center').onclick = function () {
    if (counterModal) closeCounter();
    else openCounter('is-centered', this);
  };
  byId('counter-close').onclick = byId('counter-scrim').onclick = closeCounter;
  byId('counter-identify').onclick = function () {
    var fields = byId('customer-fields');
    fields.hidden = !fields.hidden;
    this.setAttribute('aria-expanded', String(!fields.hidden));
    if (!fields.hidden) byId('customer-name').focus();
  };
  document.addEventListener('keydown', function (event) {
    if (!counterModal) return;
    if (event.keyCode === 27) { event.preventDefault(); closeCounter(); return; }
    if (event.keyCode !== 9) return;
    var controls = byId('counter-dock').querySelectorAll('button, input, select, textarea, a[href]');
    var active = Array.prototype.filter.call(controls, function (control) {
      return !control.disabled && control.offsetWidth > 0 && control.offsetHeight > 0;
    });
    if (!active.length) return;
    var boundary = event.shiftKey ? active[0] : active[active.length - 1];
    if (document.activeElement === boundary || !byId('counter-dock').contains(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? active[active.length - 1] : active[0]).focus();
    }
  });
  byId('submit-order').onclick = function () {
    var items = pos.units();
    if (!items.length) return;
    if (selected) {
      if (queue.some(function (entry) { return entry.id === selected.id; })) return notice('Aguarde a confirmação dos itens anteriores desta comanda.');
      enqueue(selected.id, { action: 'append', version: selected.version, items: items });
    } else {
      enqueue(null, { items: items, customerId: customerId, customerName: byId('customer-name').value,
        tableLabel: byId('table-label').value, takeaway: byId('takeaway').checked });
    }
  };
  byId('customer-name').oninput = function () { customerId = null; };
  byId('find-customer').onclick = function () {
    var panel = byId('customer-picker');
    if (!panel.hidden) { panel.hidden = true; return; }
    panel.hidden = false;
    panel.textContent = '';
    var search = field(panel, 'Buscar cliente cadastrado', byId('customer-name').value, 100);
    var results = node('div', 'customer-results'), requestNumber = 0;
    function find() {
      var current = ++requestNumber;
      api('GET', '/customers?q=' + encodeURIComponent(search.value), null, function (status, data) {
        if (current !== requestNumber) return;
        results.textContent = '';
        if (status !== 200) return notice(pos.message(data, 'Clientes indisponíveis.'));
        if (!data.customers.length) results.textContent = 'Nenhum cliente encontrado.';
        data.customers.forEach(function (customer) {
          results.appendChild(button(customer.name, function () {
            customerId = customer.id;
            byId('customer-name').value = customer.name;
            panel.hidden = true;
          }));
        });
      });
    }
    panel.appendChild(button('Buscar', find));
    panel.appendChild(button('Cadastrar cliente', function () {
      var name = byId('customer-name').value.trim() || search.value.trim();
      if (!name) return notice('Informe o nome do cliente.');
      api('POST', '/customers', { name: name }, function (status, data) {
        if (status !== 200) return notice(pos.message(data, 'Cadastro indisponível.'));
        customerId = data.id;
        byId('customer-name').value = data.name;
        panel.hidden = true;
        notice('Cliente cadastrado.');
      });
    }));
    panel.appendChild(results);
    find();
  };
  setInterval(function () { if (view === 'pos' && counterPane === 'queue' && !busy) refreshCounter(); }, 5000);
  setInterval(function () { if (pending && !busy) retry(); else flushQueue(); }, 8000);
  return {
    signIn: function (operator, local) {
      user = operator;
      if (!local) finance.signIn(operator);
      try {
        pending = JSON.parse(browserStorage().getItem(pendingKey()));
        var previousQueue = JSON.parse(browserStorage().getItem(queueKey().slice(0,-1))) || [];
        if (Array.isArray(previousQueue) && previousQueue.length) {
          previousQueue.forEach(function (entry) { browserStorage().setItem(queueKey() + entry.key, JSON.stringify(entry)); });
          browserStorage().removeItem(queueKey().slice(0,-1));
        }
        readQueue();
      } catch (ignore) { pending = null; queue = []; }
      resetIdentity();
      pausedDrafts = [];
      counterVersion = null;
      try { pausedDrafts = JSON.parse(browserStorage().getItem(pausedKey())) || []; } catch (ignore) {}
      if (!Array.isArray(pausedDrafts)) pausedDrafts = [];
      renderPaused();
      setCounterPane('queue');
      var restored = null;
      try { restored = JSON.parse(browserStorage().getItem('pl-order-selection-' + user.id)); } catch (ignore) {}
      setSelected(restored);
      pos.visible('navigation', true);
      setLocalAccess(local);
      remember();
      switchView('pos');
      if (pending) notice('Há uma operação aguardando confirmação.');
    },
    reconnect: function (operator) {
      user = operator;
      finance.signIn(operator);
      setLocalAccess(false);
      refreshCounter();
      flushQueue();
    },
    signOut: function () {
      finance.signOut();
      if (admin) admin.leave();
      user = selected = customerId = pending = blocked = null;
      queue = [];
      pausedDrafts = [];
      expandedItems = {};
      counterRead++;
      closeCounter();
      draining = false;
      busy = false;
      readSequence++;
      view = 'pos';
      pos.visible('navigation', false);
      pos.visible('operations', false);
    },
    addonTotal: addonTotal,
    draftOptions: draftOptions,
    draftChanged: function (hasItems) { hasDraft = hasItems; updateButton(); updateCounterLabel(); },
    showSelection: function () { setCounterPane('editor'); },
    isSending: function () { return busy || !!pending; },
    isBusy: function () { return busy; }
  };
};
