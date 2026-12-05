CREATE TABLE media_assets (
  id TEXT PRIMARY KEY,mime TEXT NOT NULL CHECK(mime IN ('image/jpeg','image/png')),content BLOB NOT NULL
) STRICT;
CREATE INDEX order_items_preparation ON order_items(status,id);
CREATE INDEX orders_cash_session ON orders(cash_session_id);
