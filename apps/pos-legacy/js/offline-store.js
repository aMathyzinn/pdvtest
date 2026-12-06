window.PLOffline = (function () {
  'use strict';
  function browserStorage() { return window.PLPortable ? window.PLPortable.storage : localStorage; }
  var prefix = 'pl-offline-v1-';
  function get(key) {
    try { return JSON.parse(browserStorage().getItem(prefix + key)); } catch (ignore) { return null; }
  }
  function put(key, value) {
    try { browserStorage().setItem(prefix + key, JSON.stringify(value)); return true; } catch (ignore) { return false; }
  }
  function forget() {
    var session = get('user');
    try {
      browserStorage().removeItem(prefix + 'user');
      if (session && session.id) {
        browserStorage().removeItem(prefix + 'menu-' + session.id);
        browserStorage().removeItem(prefix + 'counter-' + session.id);
      }
    } catch (ignore) {}
  }
  function safeMenu(menu) {
    return menu && menu.settings && Array.isArray(menu.products) && Array.isArray(menu.categories) &&
      Array.isArray(menu.addons) && Array.isArray(menu.productAddons) && Array.isArray(menu.modifiers);
  }
  function open() {
    var session = get('user');
    if (!session || typeof session.id !== 'number' || typeof session.displayName !== 'string' ||
        !(session.savedAt > 0) || Date.now() - session.savedAt > 43200000) return null;
    var catalog = get('menu-' + session.id);
    if (!safeMenu(catalog)) return null;
    return { user: { id: session.id, displayName: session.displayName, role: 'operator' }, menu: catalog };
  }
  function remember(user) {
    var previous = get('user');
    if (previous && previous.id !== user.id) forget();
    put('user', { id: user.id, displayName: user.displayName, savedAt: Date.now() });
  }
  function saveMenu(id, menu) {
    if (!safeMenu(menu)) return;
    put('menu-' + id, {
      settings: { brand_name: menu.settings.brand_name, brand_logo: menu.settings.brand_logo },
      products: menu.products, categories: menu.categories, addons: menu.addons,
      productAddons: menu.productAddons, modifiers: menu.modifiers
    });
  }
  function saveCounter(id, result) {
    put('counter-' + id, {
      savedAt: Date.now(), more: result.more,
      orders: result.orders.map(function (order) {
        return {
          id: order.id, version: order.version, customerName: order.customerName, tableLabel: order.tableLabel,
          takeaway: order.takeaway, operational: order.operational, financial: order.financial,
          items: order.items.map(function (item) {
            return {
              id: item.id, name: item.name, note: item.note, status: item.status, createdAt: item.createdAt,
              addedVersion: item.addedVersion, addons: item.addons.map(function (addon) { return { name: addon.name }; }),
              modifiers: item.modifiers.map(function (modifier) { return { name: modifier.name }; })
            };
          })
        };
      })
    });
  }
  return {
    storage: browserStorage, open: open, remember: remember, forget: forget, saveMenu: saveMenu, saveCounter: saveCounter,
    counter: function (id) {
      var result = get('counter-' + id);
      return result && Array.isArray(result.orders) ? result : null;
    },
    menu: function (id) {
      var menu = get('menu-' + id);
      return safeMenu(menu) ? menu : null;
    }
  };
}());
