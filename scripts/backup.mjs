import { DatabaseSync } from 'node:sqlite';
import { makeBackup, restoreBackup, verifyDatabase } from '../server/services/backups.mjs';
const [action, source, target] = process.argv.slice(2);
if (action === 'restore' && source && target) console.log(await restoreBackup(source, target));
else if (action === 'verify' && source) { verifyDatabase(source); console.log('Cópia íntegra.'); }
else if (action === 'backup') {
  const db = new DatabaseSync(process.env.DB_PATH || 'data/paulinho.sqlite', { readOnly: true });
  try { console.log(await makeBackup(db)); } finally { db.close(); }
} else throw new Error('Use backup, verify ARQUIVO ou restore ORIGEM DESTINO_NOVO.');
