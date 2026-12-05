CREATE TABLE customers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 100),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE TABLE product_modifiers (
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id),
  name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), UNIQUE(product_id,name)
) STRICT;
CREATE TABLE orders (
  id INTEGER PRIMARY KEY, version INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER NOT NULL REFERENCES users(id), customer_id INTEGER REFERENCES customers(id),
  customer_name TEXT NOT NULL, table_label TEXT NOT NULL,
  takeaway INTEGER NOT NULL CHECK(takeaway IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  closed_at TEXT, cancelled_at TEXT
) STRICT;
CREATE TABLE order_items (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id),
  product_id INTEGER NOT NULL REFERENCES products(id), name TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK(price_cents >= 0), note TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK(status IN ('waiting','preparing','ready','delivered','cancelled')),
  added_version INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX order_items_parent ON order_items(order_id,id);
CREATE TABLE order_item_addons (
  item_id INTEGER NOT NULL REFERENCES order_items(id), addon_id INTEGER NOT NULL REFERENCES addons(id),
  name TEXT NOT NULL, price_cents INTEGER NOT NULL CHECK(price_cents >= 0),
  PRIMARY KEY(item_id,addon_id)
) STRICT;
CREATE TABLE order_item_modifiers (
  item_id INTEGER NOT NULL REFERENCES order_items(id), modifier_id INTEGER NOT NULL REFERENCES product_modifiers(id),
  name TEXT NOT NULL, PRIMARY KEY(item_id,modifier_id)
) STRICT;
CREATE TABLE order_status_history (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id),
  user_id INTEGER NOT NULL REFERENCES users(id), action TEXT NOT NULL,
  version INTEGER NOT NULL, detail TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX order_history_parent ON order_status_history(order_id,id);
CREATE TABLE payments (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  method TEXT NOT NULL CHECK(method IN ('pix','cash','debit','credit')),
  amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
  tendered_cents INTEGER NOT NULL CHECK(tendered_cents >= amount_cents),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX payments_parent ON payments(order_id,id);
CREATE TABLE refunds (
  id INTEGER PRIMARY KEY, payment_id INTEGER NOT NULL REFERENCES payments(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount_cents INTEGER NOT NULL CHECK(amount_cents > 0), reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX refunds_payment ON refunds(payment_id);
CREATE TABLE sync_operations (
  key TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  fingerprint TEXT NOT NULL, resource_id INTEGER NOT NULL REFERENCES orders(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
