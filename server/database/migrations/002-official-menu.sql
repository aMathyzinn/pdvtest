INSERT INTO categories VALUES (1,'Hambúrgueres',1),(2,'Cachorros-quentes',2),(3,'Bebidas',3);
INSERT INTO products (id,sku,category_id,name,price_cents) VALUES
(1,'x-tudo',1,'X-Tudo',1600),(2,'x-bacon',1,'X-Bacon',1100),
(3,'x-egg',1,'X-Egg',1100),(4,'x-calabresa',1,'X-Calabresa',1100),
(5,'x-burger',1,'X-Burger',900),(6,'hamburguer-simples',1,'Hambúrguer simples',700),
(7,'salsicha',2,'Cachorro-quente de salsicha',1100),
(8,'linguica',2,'Cachorro-quente de linguiça',1300),
(9,'salsicha-kids',2,'Cachorro-quente de salsicha Kids',700),
(10,'linguica-kids',2,'Cachorro-quente de linguiça Kids',900),
(11,'refrigerante',3,'Refrigerante',700),(12,'guaravita',3,'Guaravita / Guaraná natural',300),
(13,'cerveja-brt',3,'Cerveja BRT',1000),(14,'agua',3,'Garrafa de água',300);
INSERT INTO product_images SELECT id, '/assets/products/' || sku || '.jpg' FROM products;
INSERT INTO addons (id,name,price_cents) VALUES (1,'Hambúrguer extra',400),
(2,'Ovo extra',200),(3,'Bacon extra',200),(4,'Calabresa extra',200),
(5,'Cheddar extra',200),(6,'Molho quatro queijos',200);
INSERT INTO product_addons SELECT products.id,addons.id FROM products CROSS JOIN addons WHERE category_id IN (1,2);
