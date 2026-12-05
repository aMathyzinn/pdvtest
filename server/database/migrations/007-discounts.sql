ALTER TABLE orders ADD COLUMN discount_cents INTEGER NOT NULL DEFAULT 0 CHECK(discount_cents>=0);
CREATE TABLE order_discounts (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), user_id INTEGER NOT NULL REFERENCES users(id),
  cash_session_id INTEGER REFERENCES cash_sessions(id), delta_cents INTEGER NOT NULL, reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX discount_by_date ON order_discounts(created_at);
CREATE INDEX discount_by_cash ON order_discounts(cash_session_id);
