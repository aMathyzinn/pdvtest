(function () {
  'use strict';
  var browserStorage = window.PLOffline.storage;
  var portable = window.PLPortable;
  if (document.body.getAttribute('data-portable') && !portable) {
    document.getElementById('startup').textContent = 'Falha ao carregar o PDV local. Recarregue a página.';
    return;
  }
  var localMode = false, reconnecting = false, offline = window.PLOffline;
  var menu, csrf, user, category = 'all', draft = {}, custom = {}, badges = {}, busy = false, sales;
  function byId(id) { return document.getElementById(id); }
  function visible(id, value) { byId(id).hidden = !value; }
  function node(tag, className, value) {
    var element = document.createElement(tag);
    if (className) element.className = className;
    if (value !== undefined) element.textContent = value;
    return element;
  }
  function money(cents) {
    var sign = cents < 0 ? '−' : '';
    cents = Math.abs(cents);
    var whole = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return sign + 'R$ ' + whole + ',' + ('0' + (cents % 100)).slice(-2);
  }
  function state(online) {
    var indicator = byId('connection');
    indicator.textContent = portable ? 'Neste aparelho' : localMode ? 'Modo local' : (online ? 'Conectado' : 'Sem conexão');
    indicator.className = online && !localMode ? 'online' : 'offline';
  }
  function api(method, path, data, callback, key) {
    if (portable) return portable.api(method, path, data, callback, key);
    var xhr = new XMLHttpRequest(), called = false;
    function done() {
      if (called) return;
      called = true;
      var result;
      try { result = JSON.parse(xhr.responseText); } catch (ignore) { result = {}; }
      if (typeof result !== 'object' || !result) result = {};
      state(xhr.status > 0 && xhr.status < 500);
      callback(xhr.status, result);
    }
    xhr.open(method, '/api/v1' + path, true);
    xhr.timeout = 7000;
    xhr.onload = xhr.onerror = xhr.ontimeout = done;
    if (method !== 'GET') {
      xhr.setRequestHeader('Content-Type', 'application/json');
      if (csrf) xhr.setRequestHeader('X-CSRF-Token', csrf);
      if (key) xhr.setRequestHeader('Idempotency-Key', key);
    }
    xhr.send(data === null ? null : JSON.stringify(data));
  }
  function message(result, fallback) { return result.error && result.error.message || fallback; }
  function loggedOut() {
    localMode = false;
    offline.forget();
    user = csrf = menu = null;
    visible('local-mode', false);
    category = 'all';
    draft = {};
    if (sales) sales.signOut();
    visible('workspace', false);
    visible('logout', false);
    visible('startup', false);
    visible('sign-in', true);
  }
  function draftKey() { return 'pl-draft-' + user.id; }
  function loadDraft() {
    custom = {};
    try {
      draft = JSON.parse(browserStorage().getItem(draftKey())) || {};
      custom = JSON.parse(browserStorage().getItem(draftKey() + '-custom')) || {};
    } catch (ignore) { draft = {}; custom = {}; }
    if (!draft || Object.prototype.toString.call(draft) !== '[object Object]') draft = {};
  }
  function saveDraft() {
    try {
      browserStorage().setItem(draftKey(), JSON.stringify(draft));
      browserStorage().setItem(draftKey() + '-custom', JSON.stringify(custom));
      byId('draft-status').textContent = '';
    } catch (ignore) {
      byId('draft-status').textContent = 'O navegador não conseguiu guardar o rascunho. Mantenha esta tela aberta.';
    }
  }
  var refreshMenu;
  function showMenu(data) {
    menu = data;
    byId('brand-name').textContent = data.settings.brand_name;
    if (/^\/assets\//.test(data.settings.brand_logo)) byId('logo').src = portable ? portable.image(data.settings.brand_logo) : data.settings.brand_logo;
    renderMenu();
    renderDraft();
  }
  function openSession(session, localMenu) {
    localMode = !!localMenu;
    user = session.user;
    csrf = session.csrf || null;
    if (!localMode) offline.remember(user);
    loadDraft();
    if (portable && byId('portable-setup')) {
      location.reload();
      return;
    }
    visible('sign-in', false);
    visible('startup', false);
    visible('logout', !localMode);
    visible('local-mode', localMode);
    visible('workspace', true);
    sales.signIn(user, localMode);
    function requestMenu() {
      byId('menu-error').textContent = '';
      api('GET', '/menu', null, function (status, data) {
        if (status === 401) return loggedOut();
        if (status !== 200 || !data.products) {
          var cached = offline.menu(user.id);
          if (cached) {
            showMenu(cached);
            byId('menu-error').textContent = 'Cardápio salvo neste navegador. Os preços serão conferidos no envio.';
            return;
          }
          byId('menu-error').textContent = 'Não foi possível carregar o cardápio. ';
          var retry = node('button', 'quiet', 'Tentar novamente');
          retry.type = 'button';
          retry.onclick = requestMenu;
          byId('menu-error').appendChild(retry);
          return;
        }
        offline.saveMenu(user.id, data);
        showMenu(data);
      });
    }
    refreshMenu = requestMenu;
    if (localMode) {
      state(false);
      showMenu(localMenu);
    } else requestMenu();
  }
  function reconnect() {
    if (!localMode || reconnecting) return;
    reconnecting = true;
    api('GET', '/session', null, function (status, session) {
      reconnecting = false;
      if (!localMode) return;
      if (status === 401 || (status === 200 && session.user.id !== user.id)) {
        loggedOut();
        byId('login-status').textContent = 'Entre com a conta que registrou os pedidos para sincronizá-los.';
        return;
      }
      if (status !== 200) return;
      localMode = false;
      user = session.user;
      csrf = session.csrf;
      offline.remember(user);
      state(true);
      visible('logout', true);
      visible('local-mode', false);
      sales.reconnect(user);
      refreshMenu();
    });
  }
  function quantity(id) {
    var count = draft[id];
    return typeof count === 'number' && count % 1 === 0 && count > 0 && count <= 99 ? count : 0;
  }
  function renderMenu() {
    var groups = [{ id: 'all', name: 'Todos' }].concat(menu.categories);
    if (menu.products.some(function (product) { return product.favorite; })) groups.push({ id: 'favorite', name: 'Favoritos' });
    var categories = byId('categories'), products = byId('products');
    categories.textContent = products.textContent = '';
    badges = {};
    groups.forEach(function (group) {
      var button = node('button', '', group.name);
      button.type = 'button';
      button.setAttribute('data-category', group.id);
      button.setAttribute('aria-pressed', String(String(group.id) === category));
      categories.appendChild(button);
    });
    menu.products.forEach(function (item) {
      if (category !== 'all' && String(item.categoryId) !== category && !(category === 'favorite' && item.favorite)) return;
      var card = node('div', 'product'), button = node('button');
      var copy = node('span', 'product-copy'), image = node('img');
      button.type = 'button';
      button.setAttribute('data-product', item.id);
      button.setAttribute('aria-label', 'Adicionar ' + item.name + ', ' + money(item.priceCents));
      if (item.image && /^\/assets\//.test(item.image)) {
        image.src = portable ? portable.image(item.image) : item.image;
        image.alt = '';
        image.onerror = function () { image.hidden = true; };
        button.appendChild(image);
      }
      copy.appendChild(node('span', 'product-name', item.name));
      copy.appendChild(node('span', 'price', money(item.priceCents)));
      button.appendChild(copy);
      badges[item.id] = node('span', 'add', quantity(item.id) || '+');
      button.appendChild(badges[item.id]);
      card.appendChild(button);
      products.appendChild(card);
    });
    if (!products.firstChild) products.textContent = 'Nenhum produto disponível nesta categoria.';
  }
  function renderDraft() {
    var items = byId('items'), total = 0;
    items.textContent = '';
    menu.products.forEach(function (item) {
      var count = quantity(item.id);
      if (!count) return;
      var line = node('div', 'line'), subtotal = item.priceCents * count;
      var units = custom[item.id] || [];
      for (var index = 0; index < count; index++) subtotal += sales.addonTotal(units[index]);
      var title = node('p', '', count + ' × ' + item.name);
      line.appendChild(title);
      [-1, 1].forEach(function (delta) {
        var button = node('button', 'step', delta === -1 ? '−' : '+');
        button.type = 'button';
        button.setAttribute('data-product', item.id);
        button.setAttribute('data-delta', delta);
        button.setAttribute('aria-label', (delta === -1 ? 'Diminuir ' : 'Aumentar ') + item.name);
        line.appendChild(button);
      });
      line.appendChild(node('strong', 'price', money(subtotal)));
      line.appendChild(sales.draftOptions(item, count, units, function (values) {
        custom[item.id] = values;
        saveDraft();
        renderDraft();
      }));
      items.appendChild(line);
      total += subtotal;
    });
    visible('clear', !!items.firstChild);
    if (!items.firstChild) items.appendChild(node('p', 'draft-note', 'Toque em um produto para adicioná-lo.'));
    byId('total').textContent = money(total);
    sales.draftChanged(!!byId('items').querySelector('.line'));
  }
  function delegated(id, attribute, handler) {
    byId(id).addEventListener('click', function (event) {
      var target = event.target;
      while (target && target !== this) {
        if (target.getAttribute && target.hasAttribute(attribute)) return handler(target);
        target = target.parentNode;
      }
    });
  }
  function change(button) {
    var id = button.getAttribute('data-product');
    var count = Math.max(0, Math.min(99, quantity(id) + Number(button.getAttribute('data-delta') || 1)));
    if (sales.isSending()) return;
    if (count) draft[id] = count;
    else delete draft[id];
    if (custom[id] && custom[id].length > count) custom[id].length = count;
    if (badges[id]) badges[id].textContent = count || '+';
    saveDraft();
    renderDraft();
    if (button.parentNode && !button.hasAttribute('data-delta')) sales.showSelection();
    var replacement = byId('items').querySelector('[data-product="' + id + '"][data-delta="' + button.getAttribute('data-delta') + '"]');
    if (replacement && button.hasAttribute('data-delta')) replacement.focus();
  }
  delegated('categories', 'data-category', function (button) {
    category = button.getAttribute('data-category');
    renderMenu();
    byId('categories').querySelector('[aria-pressed="true"]').focus();
  });
  delegated('products', 'data-product', change);
  delegated('items', 'data-product', change);
  function clearDraft() {
    draft = {};
    custom = {};
    saveDraft();
    if (menu) {
      renderMenu();
      renderDraft();
    } else sales.draftChanged(false);
  }
  byId('clear').onclick = function () { if (!sales.isSending()) clearDraft(); };
  byId('logout').onclick = function () {
    if (sales.isBusy()) return;
    api('DELETE', '/session', {}, function (status, data) {
      if (status === 200 || status === 401) loggedOut();
      else byId('menu-error').textContent = message(data, 'Não foi possível sair. Verifique a conexão.');
    });
  };
  byId('login-form').onsubmit = function (event) {
    event.preventDefault();
    if (busy) return;
    busy = byId('login-button').disabled = true;
    byId('login-status').textContent = 'Verificando acesso…';
    api('POST', '/session', {
      brand: byId('setup-brand') && byId('setup-brand').value,
      username: byId('username').value.toLowerCase().replace(/^\s+|\s+$/g, ''),
      password: byId('password').value
    }, function (status, result) {
      busy = byId('login-button').disabled = false;
      byId('password').value = '';
      byId('login-status').textContent = status === 200 ? '' : message(result, 'Servidor indisponível. Tente novamente.');
      if (status === 200) openSession(result);
    });
  };
  function updateClock() {
    var now = new Date();
    byId('clock').textContent = ('0' + now.getHours()).slice(-2) + ':' + ('0' + now.getMinutes()).slice(-2);
  }
  sales = window.PLOrders({ api: api, node: node, money: money, message: message, visible: visible,
    isLocal: function () { return localMode; }, menu: function () { return menu; }, userId: function () { return user && user.id; }, refreshMenu: function () { if (user && refreshMenu) refreshMenu(); }, clearDraft: clearDraft,
    snapshotDraft: function () { return { draft: draft, custom: custom }; },
    useDraft: function (snapshot) {
      draft = snapshot && snapshot.draft || {};
      custom = snapshot && snapshot.custom || {};
      saveDraft();
      if (menu) { renderMenu(); renderDraft(); }
    }, restoreDraft: function (items) {
      draft = {};
      custom = {};
      var unavailable = [];
      items.forEach(function (item) {
        var available = menu.products.some(function (product) { return product.id === item.productId; });
        if (!available) { unavailable.push('#' + item.productId); return; }
        var id = item.productId;
        var allowed = menu.productAddons.filter(function (row) { return row.productId === id; }).map(function (row) { return row.addonId; });
        var modifiers = menu.modifiers.filter(function (row) { return row.productId === id; }).map(function (row) { return row.id; });
        (custom[id] || (custom[id] = [])).push({ note:item.note, addonIds:(item.addonIds || []).filter(function (addon) {
          return allowed.indexOf(addon) !== -1 && menu.addons.some(function (entry) { return entry.id === addon; });
        }), modifierIds:(item.modifierIds || []).filter(function (modifier) { return modifiers.indexOf(modifier) !== -1; }) });
        draft[id] = quantity(id) + 1;
      });
      saveDraft();
      renderMenu();
      renderDraft();
      return unavailable;
    }, units: function () {
      var result = [];
      menu.products.forEach(function (product) {
        for (var index = 0; index < quantity(product.id); index++) {
          var value = (custom[product.id] || [])[index] || {};
          result.push({ productId: product.id, addonIds: value.addonIds || [], modifierIds: value.modifierIds || [], note: value.note || '',
            expectedPriceCents: product.priceCents, expectedAddonsCents: sales.addonTotal(value) });
        }
      });
      return result;
    } });
  updateClock();
  setInterval(updateClock, 15000);
  setInterval(function () { if (!localMode) api('GET', '/health', null, function () {}); }, 20000);
  setInterval(reconnect, 4000);
  window.addEventListener('online', reconnect);
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('/offline-worker.js').catch(function () {});
  }
  api('GET', '/session', null, function (status, result) {
    if (status === 200) openSession(result);
    else {
      if (portable) {
        loggedOut();
        var setup = byId('portable-setup');
        if (result.first && !setup) {
          byId('sign-in').querySelector('h1').textContent = 'Configurar este aparelho';
          setup = node('div'); setup.id = 'portable-setup';
          var label = node('label', '', 'Nome do estabelecimento');
          var brand = node('input'); brand.id = 'setup-brand'; brand.value = 'Paulinho Lanches'; brand.maxLength = 60; brand.required = true;
          label.appendChild(brand); setup.appendChild(label);
          byId('login-form').insertBefore(setup, byId('login-form').firstChild);
          byId('login-button').textContent = 'Criar conta e abrir PDV';
          byId('login-status').textContent = 'Crie o primeiro administrador com uma senha de pelo menos 12 caracteres.';
          portable.backupControls(byId('sign-in'), true);
        } else if (status !== 401) byId('login-status').textContent = message(result, 'Armazenamento indisponível.');
        return;
      }
      var cached = (status === 0 || status >= 500) && offline.open();
      if (cached) { openSession(cached, cached.menu); return; }
      loggedOut();
      if (status !== 401) byId('login-status').textContent = 'Servidor indisponível. Verifique a conexão.';
    }
  });
}());
