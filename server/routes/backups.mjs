import { Router } from 'express';
import { CashError } from '../services/cash.mjs';
import { stat } from 'node:fs/promises';
import { backupPath, listBackups, makeBackup } from '../services/backups.mjs';

export function backupRoutes(db) {
  const router = Router();
  router.get('/admin/backups', async (req,res) => res.json({ backups: await listBackups() }));
  router.post('/admin/backups', async (req,res) => {
    const name = await makeBackup(db);
    db.prepare('INSERT INTO audit_logs (user_id,action,subject,detail) VALUES (?,?,?,?)').run(req.user.id,'backup.create',name,'{}');
    res.json({ name });
  });
  router.get('/admin/backups/:name', async (req,res) => {
    const path = backupPath(req.params.name);
    if (!path || !(await stat(path).catch(() => null))?.isFile()) throw new CashError(404,'BACKUP','Backup não encontrado.');
    res.download(path,req.params.name);
  });
  return router;
}
