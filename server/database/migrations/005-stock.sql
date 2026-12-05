CREATE TABLE suppliers (id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE,contact TEXT NOT NULL DEFAULT '') STRICT;
CREATE TABLE ingredients (
  id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE,unit TEXT NOT NULL,quantity_milli INTEGER NOT NULL DEFAULT 0,
  minimum_milli INTEGER NOT NULL DEFAULT 0 CHECK(minimum_milli>=0), unit_cost_cents INTEGER CHECK(unit_cost_cents>=0),
  supplier_id INTEGER REFERENCES suppliers(id)
) STRICT;
CREATE TABLE recipes (
  id INTEGER PRIMARY KEY,product_id INTEGER UNIQUE REFERENCES products(id),addon_id INTEGER UNIQUE REFERENCES addons(id),
  CHECK((product_id IS NULL)!=(addon_id IS NULL))
) STRICT;
CREATE TABLE recipe_items (
  recipe_id INTEGER NOT NULL REFERENCES recipes(id),ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  quantity_milli INTEGER NOT NULL CHECK(quantity_milli>0),modifier_id INTEGER REFERENCES product_modifiers(id),
  PRIMARY KEY(recipe_id,ingredient_id)
) STRICT;
CREATE TABLE stock_movements (
  id INTEGER PRIMARY KEY,ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),user_id INTEGER NOT NULL REFERENCES users(id),
  item_id INTEGER REFERENCES order_items(id),kind TEXT NOT NULL CHECK(kind IN ('entry','adjustment','loss','prepare')),
  delta_milli INTEGER NOT NULL CHECK(delta_milli!=0),balance_milli INTEGER NOT NULL,note TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE UNIQUE INDEX stock_prepared_unit ON stock_movements(item_id,ingredient_id) WHERE item_id IS NOT NULL;
CREATE INDEX stock_history ON stock_movements(ingredient_id,id);
CREATE TABLE stock_applied (item_id INTEGER PRIMARY KEY REFERENCES order_items(id)) STRICT;
CREATE TABLE stock_operations (key TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), fingerprint TEXT NOT NULL, response TEXT NOT NULL) STRICT;
ALTER TABLE order_items ADD COLUMN cost_cents INTEGER CHECK(cost_cents>=0);
INSERT INTO settings VALUES ('stock_block_negative','0');
