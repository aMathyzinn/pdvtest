import { cp, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { transformAsync } from '@babel/core';
import presetEnv from '@babel/preset-env';
import { parse } from 'acorn';
import './build.mjs';

const target = 'dist/portable';
await cp('dist/pos-legacy', target, { recursive: true });
const migrations = [];
const directory = 'server/database/migrations';
for (const name of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
  migrations.push({ name, sql: await readFile(directory + '/' + name, 'utf8') });
}
const result = await build({
  entryPoints: ['portable/runtime.mjs'], write: false, bundle: true, platform: 'browser',
  format: 'iife', target: 'es2017', minify: true,
  inject: [resolve('portable/buffer.mjs')],
  plugins: [{ name: 'portable-platform', setup(plugin) {
    plugin.onResolve({ filter: /business-time\.mjs$/ }, () => ({ path: resolve('portable/business-time.mjs') }));
    plugin.onResolve({ filter: /^portable:timezone$/ }, () => ({ path: 'timezone', namespace: 'zone' }));
    plugin.onLoad({ filter: /.*/, namespace: 'zone' }, async () => {
      const data = JSON.parse(await readFile('node_modules/moment-timezone/data/packed/latest.json', 'utf8'));
      return { contents: JSON.stringify(data.zones.find(zone => zone.startsWith('America/Sao_Paulo|'))), loader: 'json' };
    });
    plugin.onResolve({ filter: /^express$/ }, () => ({ path: resolve('portable/router.mjs') }));
    plugin.onResolve({ filter: /^node:crypto$/ }, () => ({ path: resolve('portable/crypto.mjs') }));
    plugin.onResolve({ filter: /services\/auth\.mjs$/ }, () => ({ path: resolve('portable/auth.mjs') }));
    plugin.onResolve({ filter: /^portable:migrations$/ }, () => ({ path: 'migrations', namespace: 'portable' }));
    plugin.onLoad({ filter: /.*/, namespace: 'portable' }, () => ({ contents: JSON.stringify(migrations), loader: 'json' }));
  } }]
});
async function legacy(name, input) {
  const { code } = await transformAsync(input, { babelrc: false, configFile: false, compact: true, comments: false,
    sourceType: 'script', presets: [[presetEnv, { targets: { ie: '11' }, modules: false }]] });
  parse(code, { ecmaVersion: 5 });
  await writeFile(target + '/js/' + name, code);
}
await legacy('sqlite.js', await readFile('node_modules/sql.js/dist/sql-asm.js', 'utf8'));
await legacy('portable.js', result.outputFiles[0].text);
await cp('portable/controls.js', target + '/js/portable-controls.js');
const notices = [];
for (const dependency of ['sql.js', 'fflate', 'core-js', 'buffer', 'base64-js', 'ieee754', 'scrypt-js', 'js-sha256', 'moment', 'moment-timezone']) {
  const folder = 'node_modules/' + dependency;
  const license = (await readdir(folder)).find(name => /^license(?:\.txt)?$/i.test(name));
  notices.push(dependency + '\n' + await readFile(folder + '/' + license, 'utf8'));
}
await writeFile(target + '/licenses.txt', notices.join('\n\n'));
const html = await readFile(target + '/index.html', 'utf8');
await writeFile(target + '/index.html', html.replace('<body>', '<body data-portable="true">')
  .replace('<script src="/js/offline-store.js">', '<script src="/js/sqlite.js"></script>\n<script src="/js/portable.js"></script>\n<script src="/js/portable-controls.js"></script>\n<script src="/js/offline-store.js">'));
const worker = await readFile(target + '/offline-worker.js', 'utf8');
await writeFile(target + '/offline-worker.js', worker.replace('paulinho-shell-v1', 'paulinho-shell-portable-v2')
  .replace("  '/',", "  '/', '/js/sqlite.js', '/js/portable.js', '/js/portable-controls.js', '/js/admin.js',"));
