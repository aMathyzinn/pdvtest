import { openDatabase, transaction } from '../server/database/index.mjs';
import { hashPassword, validPassword, validUsername } from '../server/services/auth.mjs';

const db = openDatabase();
try {
  const args = process.argv.slice(2);
  if (args.length) {
    const [command, username, displayName, role = 'admin'] = args;
    const password = process.env.PL_NEW_PASSWORD;
    if (command !== 'user' || !validUsername(username) || !displayName?.trim() ||
        displayName.length > 80 || !['admin', 'operator'].includes(role) || !validPassword(password)) {
      throw new Error('Use npm run init -- user LOGIN "Nome" [admin|operator] e PL_NEW_PASSWORD com 12 a 200 caracteres.');
    }
    transaction(db, () => {
      const result = db.prepare('INSERT INTO users (username,display_name,role_id,password_hash) VALUES (?,?,?,?)')
        .run(username, displayName.trim(), role, hashPassword(password));
      db.prepare('INSERT INTO audit_logs (action,subject,detail) VALUES (?,?,?)')
        .run('user.provision', String(result.lastInsertRowid), JSON.stringify({ username, role, source: 'local-cli' }));
    });
    console.log('Conta criada.');
  } else {
    console.log('Banco inicializado. Produtos:', db.prepare('SELECT count(*) AS total FROM products').get().total);
  }
} finally {
  db.close();
}
