CREATE TABLE cash_sessions (
  id INTEGER PRIMARY KEY,
  opened_by INTEGER NOT NULL REFERENCES users(id),
  opened_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  opening_cents INTEGER NOT NULL CHECK(opening_cents >= 0),
  opening_note TEXT NOT NULL,
  closed_by INTEGER REFERENCES users(id), closed_at TEXT, counted_cents INTEGER, closing_note TEXT, closing_summary TEXT,
  CHECK ((closed_at IS NULL AND counted_cents IS NULL AND closed_by IS NULL AND closing_summary IS NULL)
    OR (closed_at IS NOT NULL AND counted_cents >= 0 AND closed_by IS NOT NULL AND closing_summary IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX single_cash_session ON cash_sessions((1)) WHERE closed_at IS NULL;
CREATE TABLE cash_movements (
  id INTEGER PRIMARY KEY, cash_session_id INTEGER NOT NULL REFERENCES cash_sessions(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK(kind IN ('entry','exit','withdrawal','supply')),
  amount_cents INTEGER NOT NULL CHECK(amount_cents > 0), description TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX cash_movements_session ON cash_movements(cash_session_id);
CREATE TABLE expense_categories (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, inventory_acquisition INTEGER NOT NULL CHECK(inventory_acquisition IN (0,1))
) STRICT;
INSERT INTO expense_categories VALUES (1,'Ingredientes',1),(2,'Bebidas',1),(3,'Gás',0),(4,'Energia',0),
 (5,'Embalagens',1),(6,'Transporte',0),(7,'Manutenção',0),(8,'Outras despesas',0);
CREATE TABLE expenses (
  id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES expense_categories(id),
  user_id INTEGER NOT NULL REFERENCES users(id), cash_session_id INTEGER REFERENCES cash_sessions(id),
  amount_cents INTEGER NOT NULL CHECK(amount_cents > 0), description TEXT NOT NULL,
  method TEXT NOT NULL CHECK(method IN ('cash','pix','debit','credit')),
  expense_date TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX expenses_date ON expenses(expense_date);
CREATE INDEX expenses_cash ON expenses(cash_session_id);
CREATE TABLE cash_operations (
  key TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  fingerprint TEXT NOT NULL, response TEXT NOT NULL
) STRICT;
ALTER TABLE orders ADD COLUMN cash_session_id INTEGER REFERENCES cash_sessions(id);
ALTER TABLE order_items ADD COLUMN cash_session_id INTEGER REFERENCES cash_sessions(id);
ALTER TABLE payments ADD COLUMN cash_session_id INTEGER REFERENCES cash_sessions(id);
ALTER TABLE refunds ADD COLUMN cash_session_id INTEGER REFERENCES cash_sessions(id);
CREATE INDEX cash_sales_session ON order_items(cash_session_id);
CREATE INDEX payments_cash_session ON payments(cash_session_id);
CREATE INDEX refunds_cash_session ON refunds(cash_session_id);
CREATE INDEX orders_created ON orders(created_at);
CREATE INDEX payments_created ON payments(created_at);
CREATE INDEX refunds_created ON refunds(created_at);
ALTER TABLE order_items ADD COLUMN category_snapshot TEXT;
UPDATE order_items SET category_snapshot=(SELECT c.name FROM products p JOIN categories c ON c.id=p.category_id WHERE p.id=order_items.product_id);
