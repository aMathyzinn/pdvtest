CREATE TABLE roles (id TEXT PRIMARY KEY) STRICT;
INSERT INTO roles VALUES ('admin'), ('operator');
CREATE TABLE users (
  id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL, role_id TEXT NOT NULL REFERENCES roles(id),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  csrf TEXT NOT NULL, expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sessions_expires ON sessions(expires_at);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
INSERT INTO settings VALUES ('brand_name','Paulinho Lanches'),
  ('brand_logo','/assets/branding/paulinho.svg'), ('timezone','America/Sao_Paulo'),
  ('currency','BRL');
CREATE TABLE categories (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, position INTEGER NOT NULL
) STRICT;
CREATE TABLE products (
  id INTEGER PRIMARY KEY, sku TEXT NOT NULL UNIQUE, category_id INTEGER NOT NULL REFERENCES categories(id),
  name TEXT NOT NULL, price_cents INTEGER NOT NULL CHECK(price_cents BETWEEN 0 AND 100000000),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0,1))
) STRICT;
CREATE INDEX products_category ON products(category_id, active);
CREATE TABLE product_images (
  product_id INTEGER PRIMARY KEY REFERENCES products(id), url TEXT NOT NULL
) STRICT;
CREATE TABLE addons (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE,
  price_cents INTEGER NOT NULL CHECK(price_cents BETWEEN 0 AND 100000000),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
) STRICT;
CREATE TABLE product_addons (
  product_id INTEGER NOT NULL REFERENCES products(id), addon_id INTEGER NOT NULL REFERENCES addons(id),
  PRIMARY KEY(product_id,addon_id)
) STRICT;
CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), action TEXT NOT NULL,
  subject TEXT NOT NULL, detail TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
