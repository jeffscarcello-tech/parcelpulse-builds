// Starts the real site Worker locally (Miniflare) with the built app installed and sample orders, for browser tests.
import { Miniflare } from '../../../tools/node_modules/miniflare/dist/src/index.js';
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
const here = path.dirname(fileURLToPath(import.meta.url)), dist = path.resolve(here, '..', '..', '..', 'dist');
const require = createRequire(import.meta.url); const { events } = require('./fixture.cjs');
const port = +(process.argv[2] || 8787), seed = process.argv[3] !== 'empty';
const mf = new Miniflare({ modules: true, scriptPath: path.join(dist, 'worker.js'), modulesRoot: dist, compatibilityDate: '2026-08-01', d1Databases: ['DB'], bindings: { APP_KEY: 'k_test_1234567890abcdef', ADMIN_PASSWORD: 'pw-test', FORWARDERS: 'pat.example@gmail.com', SUMMARY_TO: 'pat.example@gmail.com' }, port, host: '127.0.0.1' });
const url = await mf.ready;
const fd = new FormData(); fd.append('pw', 'pw-test'); fd.append('f', new Blob([fs.readFileSync(process.env.APPFILE || path.join(dist, 'app.json'))]), 'app.json');
console.log('install', await (await fetch(url + 'admin', { method: 'POST', body: fd })).text());
if (seed) { const r = await fetch(url + 'api/import', { method: 'POST', headers: { 'X-PP-Key': 'k_test_1234567890abcdef', 'Content-Type': 'application/json' }, body: JSON.stringify({ events: Object.values(events()) }) }); console.log('seed', await r.text()); }
console.log('READY', url.href);
process.on('SIGTERM', async () => { await mf.dispose(); process.exit(0); });
