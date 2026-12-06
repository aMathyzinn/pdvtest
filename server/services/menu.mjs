export const productsQuery = `SELECT p.id,p.sku,p.category_id AS categoryId,p.name,p.price_cents AS priceCents,
  p.active,p.favorite,i.url AS image FROM products p LEFT JOIN product_images i ON i.product_id=p.id`;

export function readMenu(db) {
  const settings = Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map(({key,value}) => [key,value]));
  return {
    settings,
    categories: db.prepare('SELECT id,name FROM categories ORDER BY position,id').all(),
    products: db.prepare(productsQuery + ' WHERE p.active=1 ORDER BY p.id').all(),
    addons: db.prepare('SELECT id,name,price_cents AS priceCents FROM addons WHERE active=1 ORDER BY id').all(),
    modifiers: db.prepare('SELECT id,product_id AS productId,name FROM product_modifiers WHERE active=1 ORDER BY name').all(),
    productAddons: db.prepare('SELECT product_id AS productId,addon_id AS addonId FROM product_addons').all()
  };
}
