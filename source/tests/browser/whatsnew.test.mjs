// What's new, on the built app with real service workers. Build first, then: node whatsnew.test.mjs   (ONLY=390, 320, 844 or 1280 for one size; pictures in the temp folder)
// Old page -> this version -> a made-up next version: the lines above Update now, the card once after updating, new people see nothing,
// nothing cut off, covered or hard to read, and the plain message when the site sends no lines.
import http from 'node:http'; import https from 'node:https'; import fs from 'node:fs'; import { createRequire } from 'node:module'; import { execSync } from 'node:child_process';
const req = createRequire(import.meta.url); let pw; try { pw = req('playwright'); } catch (e) { pw = req(execSync('npm root -g').toString().trim() + '/playwright'); } const { chromium } = pw;
import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), app = 'ParcelPulse', key = 'pp_lastbuild', seed0 = '{"pp.key":"\\"abcdefghijklmnopqrst\\""}', newF = path.join(here, '../../../dist/app.json'), rd = f => JSON.parse(fs.readFileSync(f, 'utf8')), N = rd(newF), out = path.join(os.tmpdir(), 'whatsnew-' + app); fs.mkdirSync(out, { recursive: true });
/* the version before: the same page under another name, whose list knows nothing newer and whose sw.js sends no lines */
const O = JSON.parse(JSON.stringify(N)); O.build = 'aa-old-0'; O.html = O.html.replaceAll(N.build, O.build); O.sw = O.sw.replace(/\/\*NEWS.*NEWS\*\//, '').replaceAll(N.build, O.build);
const X = ['The first made-up line, long enough to need two rows on a small phone screen.', 'Second line.', 'Third line.', 'Fourth line, never shown.'];
const next = (b, nb, news) => { const c = JSON.parse(JSON.stringify(b)); c.html = c.html.replaceAll(b.build, nb); c.sw = c.sw.replaceAll(b.build, nb); c.build = nb;
  const m = /\/\*NEWS(\{.*\})NEWS\*\//.exec(c.sw), old = rd(newF).sw.match(/\/\*NEWS(\{.*\})NEWS\*\//)[1], list = JSON.parse(old).news, l = news.concat(list);
  c.sw = c.sw.replace(m[0], () => '/*NEWS' + JSON.stringify({ build: nb, news: l }) + 'NEWS*/'); const a = JSON.stringify(list), a2 = JSON.stringify(list).replaceAll(b.build, nb); if (!c.html.includes(a2)) throw new Error('list not in page'); c.html = c.html.replace(a2, () => JSON.stringify(l)); return c; };
const N1 = next(N, 'zz-next-1', [{ b: 'zz-next-1', t: [X[0]] }]), N2 = next(N, 'zz-next-2', [{ b: 'zz-next-2', t: [X[0], X[1]] }, { b: 'zz-next-1', t: [X[2], X[3]] }]);
const quiet = JSON.parse(JSON.stringify(N2)); quiet.sw = quiet.sw.replace(/\/\*NEWS.*NEWS\*\//, '');
let cur = O; const type = { html: 'text/html; charset=utf-8', js: 'application/javascript; charset=utf-8' };
const h = (q, r) => { const p = new URL(q.url, 'http://x').pathname, send = (b, t, s = 200) => { r.writeHead(s, { 'Content-Type': t, 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' }); r.end(b); };
  if (p === '/api/health') return send(JSON.stringify({ app: cur.app, build: cur.build, label: cur.label, loader: 'x' }), 'application/json'); if (p.startsWith('/api/')) return send('{"error":"off"}', 'application/json', 503);
  if (p === '/' || p === '/index.html') return send(cur.html, type.html); if (p === '/sw.js') return send(cur.sw, type.js); if (p.startsWith('/manifest')) return send(cur.manifest, 'application/manifest+json'); if (p === '/icon.svg') return send(cur.icon_svg, 'image/svg+xml');
  const png = { '/icon-192.png': 'i192', '/icon-512.png': 'i512', '/apple-touch-icon.png': 'apple' }[p]; if (png) return send(Buffer.from(cur[png], 'base64'), 'image/png'); const f = (cur.files || {})[p]; if (f) return send(f.b64 ? Buffer.from(f.b64, 'base64') : f.text, f.type); send('no', 'text/plain', 404); };
const tls = false; if (tls) execSync('openssl req -x509 -newkey rsa:2048 -nodes -keyout k.pem -out c.pem -days 2 -subj /CN=localhost', { cwd: out, stdio: 'ignore' });
const srv = tls ? https.createServer({ key: fs.readFileSync(out + '/k.pem'), cert: fs.readFileSync(out + '/c.pem') }, h) : http.createServer(h); await new Promise(k => srv.listen(0, k)); const url = (tls ? 'https' : 'http') + '://localhost:' + srv.address().port + '/';
let ok = 0, bad = 0; const is = (v, m) => { v ? ok++ : (bad++, console.log('  FAIL ' + app + ': ' + m)); };
const br = await chromium.launch({ args: ['--ignore-certificate-errors'], ...(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {}) }), sizes = [[390, 844, 'dark'], [320, 568, 'light'], [844, 390, 'light'], [1280, 800, 'dark']], wait = ms => new Promise(k => setTimeout(k, ms));
const until = async (f, ms = 16000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await f()) return true; } catch (e) {} await wait(150); } return false; };
const seed = JSON.parse(seed0 || '{}'); if (!Object.keys(seed).length) seed.wn_test = '1';
/* the visible new-version button */
const btn = pg => pg.evaluateHandle(() => [...document.querySelectorAll('button')].find(b => /^Update( now)?$/.test(b.textContent.trim()) && b.offsetParent !== null && b.getBoundingClientRect().height > 0 && getComputedStyle(b).visibility !== 'hidden') || null);
const has = async pg => !!(await btn(pg)).asElement();
const fits = (pg, sel) => pg.evaluate(s => { const e = document.querySelector(s); if (!e) return 'none'; const r = e.getBoundingClientRect(); if (r.left < -0.5 || r.right > innerWidth + 0.5 || r.top < -0.5 || r.bottom > innerHeight + 0.5) return 'off screen ' + JSON.stringify(r); for (const x of e.querySelectorAll('li,b,span,button')) { const q = x.getBoundingClientRect(); if (!q.width) continue; if (q.left < r.left - 0.5 || q.right > r.right + 0.5 || q.bottom > r.bottom + 0.5) return 'sticks out: ' + x.textContent; if (x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).display !== 'inline') return 'cut: ' + x.textContent; const o = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); if (o && !e.contains(o)) return 'covered: ' + x.textContent; }
  const lum = c => { const v = (c.match(/[\d.]+/g) || []).slice(0, 3).map(n => { n /= 255; return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; }, bg = x => { for (; x; x = x.parentElement) { const c = getComputedStyle(x).backgroundColor; if (c && !/^rgba.*, 0\)$|transparent/.test(c)) return c; } return 'rgb(255,255,255)'; };
  for (const x of e.querySelectorAll('li,b,button')) { const a = lum(getComputedStyle(x).color), b = lum(bg(x)), k = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); if (k < 4.5) if (getComputedStyle(x).backgroundImage === 'none') return 'weak contrast ' + k.toFixed(2) + ': ' + x.textContent; }
  const bt = e.querySelector('button'); if (bt && bt.getBoundingClientRect().height < 35.5) return 'small button ' + bt.getBoundingClientRect().height; return ''; }, sel);
for (const [w, H, theme] of sizes) { if (process.env.ONLY && process.env.ONLY !== String(w)) continue;
  const blk = c => c.route(u => u.hostname !== 'localhost', r => r.abort()); const S = w + 'x' + H, ctx = await br.newContext({ viewport: { width: w, height: H }, colorScheme: theme, ignoreHTTPSErrors: true, ...(w === 390 && process.env.UA ? { userAgent: process.env.UA } : {}) }); await blk(ctx); const pg = await ctx.newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message));
  // 1 a new person
  cur = N; await pg.goto(url); await wait(3500); is(!(await pg.$('.wn')), S + ' new person sees no list'); is(await pg.evaluate(k => localStorage.getItem(k), key) === N.build, S + ' version remembered');
  await pg.goto('about:blank'); await ctx.clearCookies();
  // 2 somebody on today's version, updating to this one
  cur = O; const ctx2 = await br.newContext({ viewport: { width: w, height: H }, colorScheme: theme, ignoreHTTPSErrors: true }), p = (await blk(ctx2), await ctx2.newPage()); p.on('pageerror', e => errs.push(e.message));
  await p.goto(url); await p.evaluate(s => { for (const k in s) localStorage.setItem(k, s[k]); }, seed); await p.reload(); await p.evaluate(() => navigator.serviceWorker.ready); await wait(1500); cur = N;
  const come = async () => { await wait(8300); await p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); r && r.update().catch(() => {}); window.dispatchEvent(new Event('online')); }); };
  await come(); is(await until(() => has(p)), S + ' old page offers the new version'); await p.evaluate(k => localStorage.removeItem(k), key);   // as on a version from before the list
  const tap = async () => { const b = (await btn(p)).asElement(); if (b) await b.evaluate(x => x.click()); };
  await tap(); is(await until(() => p.$('.wn')), S + ' list after the first update'); const list = JSON.parse(N.sw.match(/\/\*NEWS(\{.*\})NEWS\*\//)[1]).news.flatMap(n => n.t).slice(0, 3);
  is(JSON.stringify(await p.$$eval('.wn li', l => l.map(x => x.textContent))) === JSON.stringify(list), S + ' newest lines, ' + list.length); await p.screenshot({ path: `${out}/${app}-${w}-after.png` }); const f1 = await fits(p, '.wn'); is(!f1, S + ' card ' + f1);
  await p.click('.wn button').catch(() => {}); is(!(await p.$('.wn')), S + ' OK closes it'); await p.reload(); await wait(3000); is(!(await p.$('.wn')), S + ' shown once');
  // 3 the next version, two at once
  cur = N2; await come(); is(await until(() => p.$('.wnl')), S + ' lines above Update now'); await wait(500); is(await has(p), S + ' button there'); is(JSON.stringify(await p.$$eval('.wnl li', l => l.map(x => x.textContent))) === JSON.stringify(X.slice(0, 3)), S + ' three lines, newest first');
  await p.screenshot({ path: `${out}/${app}-${w}-banner.png` }); await p.evaluate(() => { let e = document.querySelector('.wnl').parentElement; while (e.parentElement !== document.body && !e.id && !/toast|upd/.test(e.className)) e = e.parentElement; e.setAttribute('data-wnhost', ''); }); const f2 = await fits(p, '[data-wnhost]'); is(!f2, S + ' banner ' + f2);
  await tap(); is(await until(() => p.$('.wn')), S + ' list after updating'); is(JSON.stringify(await p.$$eval('.wn li', l => l.map(x => x.textContent))) === JSON.stringify(X.slice(0, 3)), S + ' same lines after');
  await ctx2.close();
  // 4 a site that sends no lines: the plain message
  if (w === 390) { cur = N; const c3 = await br.newContext({ viewport: { width: w, height: H }, ignoreHTTPSErrors: true }), q = (await blk(c3), await c3.newPage()); await q.goto(url); await q.evaluate(([s, k, b]) => { for (const i in s) localStorage.setItem(i, s[i]); localStorage.setItem(k, b); }, [seed, key, N.build]); await q.reload(); await q.evaluate(() => navigator.serviceWorker.ready); await wait(1500); cur = quiet; await wait(8300); await q.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); r && r.update().catch(() => {}); window.dispatchEvent(new Event('online')); }); is(await until(() => has(q)), 'plain message without lines'); is(!(await q.$('.wnl')), 'no empty list'); await c3.close(); }
  is(!errs.length, S + ' page errors ' + errs.slice(0, 2)); await ctx.close(); }
console.log(app + ': ' + ok + ' passed, ' + bad + ' failed'); await br.close(); srv.close(); process.exit(bad ? 1 : 0);
