import express from 'express';
import { orderRoutes } from './routes/orders.mjs';
import { OrderError } from './services/orders.mjs';
import { cashRoutes } from './routes/cash.mjs';
import { adminRoutes, mediaRoute } from './routes/admin.mjs';
import { CashError } from './services/cash.mjs';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { transaction } from './database/index.mjs';
import { publicUser, randomToken, sessionMs, tokenHash, validPassword, validUsername, verifyPassword } from './services/auth.mjs';

const api = '/api/v1';
const cookieName = 'pl_session';
const productsQuery = `SELECT p.id,p.sku,p.category_id AS categoryId,p.name,p.price_cents AS priceCents,
  p.active,p.favorite,i.url AS image FROM products p LEFT JOIN product_images i ON i.product_id=p.id`;

function error(res, status, code, message) {
  return res.status(status).json({ error: { code, message } });
}

export function createApp(db, { publicOrigin, secure = false, production = false, logger = console } = {}) {
  const app = express();
  app.disable('x-powered-by');
  const attempts = new Map();
  let pendingLogins = 0;
  const cookie = { httpOnly: true, sameSite: 'lax', secure, path: '/' };
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    next();
  });
  app.use(api, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    const origin = req.get('origin');
    const expected = publicOrigin || (req.protocol + '://' + req.get('host'));
    if (origin && origin !== expected) return error(res, 403, 'ORIGIN', 'Origem não autorizada.');
    if (!req.is('application/json')) return error(res, 415, 'CONTENT_TYPE', 'Envie dados em JSON.');
    next();
  }, (req,res,next) => express.json({ limit: req.path.startsWith('/admin/assets/') ? '600kb' : '64kb' })(req,res,next));

  app.get(api + '/health', (req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ ok: true });
  });

  app.post(api + '/session', async (req, res) => {
    const now = Date.now();
    for (const [key, attempt] of attempts) if (attempt.until <= now) attempts.delete(key);
    const ip = req.ip;
    const attempt = attempts.get(ip) || { count: 0, until: now + 60_000 };
    if (attempt.count >= 8 || attempts.size >= 1000 && !attempts.has(ip) || pendingLogins >= 4) {
      return error(res, 429, 'LOGIN_LIMIT', 'Aguarde um minuto e tente novamente.');
    }
    attempt.count++;
    attempts.set(ip, attempt);
    const { username, password } = req.body || {};
    if (!validUsername(username) || !validPassword(password)) {
      return error(res, 401, 'LOGIN', 'Usuário ou senha inválidos.');
    }
    const user = db.prepare('SELECT * FROM users WHERE username=? AND active=1').get(username);
    pendingLogins++;
    let verified;
    try { verified = await verifyPassword(password, user?.password_hash); }
    finally { pendingLogins--; }
    if (!user || !verified || !db.prepare('SELECT id FROM users WHERE id=? AND active=1 AND password_hash=?').get(user.id, user.password_hash)) {
      return error(res, 401, 'LOGIN', 'Usuário ou senha inválidos.');
    }
    const token = randomToken();
    const csrf = randomToken();
    transaction(db, () => {
      db.prepare('DELETE FROM sessions WHERE expires_at <= ? OR token_hash = ?').run(now, readTokenHash(req));
      db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run(tokenHash(token), user.id, csrf, now + sessionMs);
    });
    res.cookie(cookieName, token, { ...cookie, maxAge: sessionMs });
    res.json({ user: publicUser(user), csrf });
  });

  function readTokenHash(req) {
    const token = (req.get('cookie') || '').match(/(?:^|;\s*)pl_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    return token ? tokenHash(token) : '';
  }

  app.use(api, (req, res, next) => {
    req.sessionHash = readTokenHash(req);
    const user = db.prepare(`SELECT u.*,s.csrf FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=? AND s.expires_at>? AND u.active=1`).get(req.sessionHash, Date.now());
    if (!user) return error(res, 401, 'SESSION', 'Entre para continuar.');
    if (!['GET', 'HEAD'].includes(req.method) && req.get('X-CSRF-Token') !== user.csrf) {
      return error(res, 403, 'CSRF', 'Atualize a página e tente novamente.');
    }
    req.user = user;
    next();
  });

  app.get(api + '/session', (req, res) => res.json({ user: publicUser(req.user), csrf: req.user.csrf }));
  app.delete(api + '/session', (req, res) => {
    db.prepare('DELETE FROM sessions WHERE token_hash=?').run(req.sessionHash);
    res.clearCookie(cookieName, cookie).json({ ok: true });
  });
  app.get(api + '/menu', (req, res) => {
    const settings = Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map(({key,value}) => [key,value]));
    res.json({
      settings,
      categories: db.prepare('SELECT id,name FROM categories ORDER BY position,id').all(),
      products: db.prepare(productsQuery + ' WHERE p.active=1 ORDER BY p.id').all(),
      addons: db.prepare('SELECT id,name,price_cents AS priceCents FROM addons WHERE active=1 ORDER BY id').all(),
      modifiers: db.prepare('SELECT id,product_id AS productId,name FROM product_modifiers WHERE active=1 ORDER BY name').all(),
      productAddons: db.prepare('SELECT product_id AS productId,addon_id AS addonId FROM product_addons').all()
    });
  });

  app.use(api + '/admin', (req, res, next) => {
    if (req.user.role_id !== 'admin') return error(res, 403, 'ROLE', 'Acesso reservado à administração.');
    next();
  });
  app.get(api + '/admin/products', (req, res) => {
    res.json({ products: db.prepare(productsQuery + ' ORDER BY p.id').all() });
  });
  app.use(api, orderRoutes(db));
  app.use(api, cashRoutes(db));
  app.use(api, adminRoutes(db));
  app.use(api, (req, res) => error(res, 404, 'ROUTE', 'Recurso indisponível.'));

  app.get('/assets/uploads/:id', (req,res) => mediaRoute(db,req,res));
  const source = fileURLToPath(new URL('../apps/pos-legacy/', import.meta.url));
  const built = fileURLToPath(new URL('../dist/pos-legacy/', import.meta.url));
  if (production && !existsSync(built + 'index.html')) throw new Error('Execute npm run build antes de iniciar em produção.');
  app.use(express.static(production ? built : source, {
    setHeaders(res, path) {
      res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(path) ? 'public,max-age=86400' : 'no-cache');
    }
  }));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof OrderError || err instanceof CashError) return error(res, err.status, err.code, err.message);
    if (err.type === 'entity.too.large') return error(res, 413, 'SIZE', 'Dados acima do limite.');
    if (err.type === 'entity.parse.failed') return error(res, 400, 'JSON', 'JSON inválido.');
    logger.error(JSON.stringify({ level: 'error', event: 'request_failed', method: req.method, code: err.code, name: err.name }));
    error(res, 500, 'SERVER', 'Falha no servidor. Tente novamente.');
  });
  return app;
}
