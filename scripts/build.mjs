import { cp, readFile, writeFile } from 'node:fs/promises';
import { minify } from 'terser';
import { parse } from 'acorn';

const source = 'apps/pos-legacy';
const target = 'dist/pos-legacy';
await cp(source, target, { recursive: true });
const cssPath = target + '/css/pos.css';
for (const name of ['pos.js', 'orders.js', 'cash.js', 'admin.js', 'offline-store.js']) {
  const jsPath = target + '/js/' + name;
  const js = await readFile(jsPath, 'utf8');
  parse(js, { ecmaVersion: 5 });
  const result = await minify(js, { ecma: 5, safari10: true, format: { ascii_only: true } });
  parse(result.code, { ecmaVersion: 5 });
  await writeFile(jsPath, result.code);
}
const css = await readFile(cssPath, 'utf8');
await writeFile(cssPath, css.trim().replace(/\n\s*/g, '').replace(/\s*([{};])\s*/g, '$1'));
