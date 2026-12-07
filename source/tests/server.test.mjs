// Server tests for the ParcelPulse site Worker, run in a local Cloudflare runtime (Miniflare) with a stand-in AI and mailer.
import { Miniflare } from '../../tools/node_modules/miniflare/dist/src/index.js';
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), dist = path.join(here, '..', '..', 'dist');
const wrapper = `import worker, { readEmail, buildSummary, cpKind, cpEvent } from './worker.js';
let FAKE = null, SENT = [];
const wrap = env => Object.assign({}, env, { AI: { run: async (m, o) => { if (FAKE === 'throw') throw new Error('ai down'); return { response: FAKE }; } }, MAILER: { send: async m => { SENT.push(m); } } });
export default {
  async fetch(req, env, ctx) {
    const u = new URL(req.url);
    if (u.pathname === '/t/ai') { FAKE = await req.json(); return new Response('ok'); }
    if (u.pathname === '/t/email') { const b = await req.arrayBuffer(); const r = await readEmail(wrap(env), new Uint8Array(b), u.searchParams.get('from'), 'parcels@shotpulse.app'); return new Response(r); }
    if (u.pathname === '/t/summary') { return Response.json(await buildSummary(wrap(env), u.searchParams.get('day'))); }
    if (u.pathname === '/t/cp') { const d = ['Item in transit','Out for delivery','Delivered','Item delivered to your community mailbox','Notice card left indicating where item can be picked up','Item available for pickup at Post Office','Attempted delivery','Electronic information submitted by shipper','Item processed']; return Response.json({ kinds: d.map(cpKind), ev: cpEvent('7023210000123456', { expectedDeliveryDate: '2026-12-09', eventDateTime: '20261204:224227', eventDescription: 'Item in transit', eventLocation: 'KAMLOOPS,BC' }, Date.UTC(2026, 11, 6, 13)), del: cpEvent('7023210000123456', { expectedDeliveryDate: '2026-12-09', eventDateTime: '20261208:140000', eventDescription: 'Delivered', eventLocation: 'WINNIPEG,MB' }, Date.UTC(2026, 11, 8, 20)) }); }
    if (u.pathname === '/t/sent') { return Response.json(SENT.length); }
    return worker.fetch(req, wrap(env), ctx);
  }
};`;
fs.writeFileSync(path.join(dist, '_test_wrapper.mjs'), wrapper);
const mf = new Miniflare({ modules: true, scriptPath: path.join(dist, '_test_wrapper.mjs'), modulesRoot: dist, modulesRules: [{ type: 'ESModule', include: ['**/*.js', '**/*.mjs'] }], compatibilityDate: '2026-08-01', d1Databases: ['DB'], bindings: { APP_KEY: 'k_test_1234567890abcdef', ADMIN_PASSWORD: 'pw-test', FORWARDERS: 'pat.example@gmail.com', SUMMARY_TO: 'pat.example@gmail.com' } });
let fails = 0, n = 0; const ok = (c, m) => { n++; if (!c) { fails++; console.log('FAIL', m); } else console.log('ok', m); };
const F = (p, o) => mf.dispatchFetch('http://x' + p, o);
const K = { 'X-PP-Key': 'k_test_1234567890abcdef', 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.1.1.1' };
const post = (p, b, h) => F(p, { method: 'POST', headers: h || K, body: JSON.stringify(b) });
try {
  // a version-1 database: events without owners and the old edits table
  const d1 = await mf.getD1Database('DB');
  await d1.exec("CREATE TABLE events (id TEXT PRIMARY KEY, date TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL)");
  await d1.exec("CREATE TABLE edits (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated INTEGER NOT NULL)");
  await d1.prepare("INSERT INTO events VALUES ('v1old','2026-11-01T00:00:00Z',?1,1)").bind(JSON.stringify({ id: 'v1old', date: '2026-11-01T00:00:00Z', kind: 'shipped', store: 'Old Shop', orderNumber: 'OLD12345', relevant: true, tracking: [], items: [] })).run();
  await d1.prepare("INSERT INTO edits VALUES ('o:OLD12345', ?1, 1)").bind(JSON.stringify({ name: 'Kept nickname' })).run();
  let r = await F('/api/health'); let j = await r.json(); ok(j.ok === false && j.loader === 'l10' && j.key === true, 'health before install');
  r = await F('/'); ok((await r.text()).includes('Almost ready'), 'almost-ready page');
  r = await F('/t/cp'); j = await r.json();
  ok(JSON.stringify(j.kinds) === JSON.stringify(['in_transit','out_for_delivery','delivered','delivered','ready_for_pickup','ready_for_pickup','delayed','processing','in_transit']), 'Canada Post scan wording mapped: ' + j.kinds.join(','));
  ok(j.ev.eta === '2026-12-09' && j.ev.carrier === 'Canada Post' && j.ev.tracking[0] === '7023210000123456' && j.ev.summary === 'Item in transit · Kamloops, BC (2026-12-04)', 'tracking becomes an update with the real date: ' + j.ev.summary);
  ok(j.del.kind === 'delivered' && j.del.eventDate === '2026-12-08' && j.del.eta === null, 'delivered scan marks it delivered on the right day');
  // manual install
  const fd = new FormData(); fd.append('pw', 'nope'); fd.append('f', new Blob([fs.readFileSync(path.join(dist, 'app.json'))]), 'app.json');
  const formReq = async (f, ip) => { const q = new Request('http://x/admin', { method: 'POST', body: f }); return F('/admin', { method: 'POST', headers: { 'Content-Type': q.headers.get('content-type'), 'CF-Connecting-IP': ip }, body: await q.arrayBuffer() }); };
  r = await formReq(fd, '9.9.9.9'); const at = await r.text(); ok(at === 'Wrong password', 'admin wrong password');
  const fd2 = new FormData(); fd2.append('pw', 'pw-test'); fd2.append('f', new Blob([fs.readFileSync(path.join(dist, 'app.json'))]), 'app.json');
  r = await formReq(fd2, '8.8.8.8'); ok((await r.text()).startsWith('Installed pp-'), 'admin install');
  r = await F('/'); const tag = r.headers.get('ETag'); const html = await r.text(); ok(html.includes('ParcelPulse') && tag && r.headers.get('X-Frame-Options') === 'DENY', 'serves app with ETag and no framing');
  r = await F('/', { headers: { 'If-None-Match': tag } }); ok(r.status === 304, '304 on same ETag');
  for (const p of ['/sw.js', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', '/fredoka-600.woff2', '/nunito-800.woff2']) { r = await F(p); ok(r.status === 200 && (await r.arrayBuffer()).byteLength > 100, 'file ' + p); }
  r = await F('/api/health'); j = await r.json(); ok(j.ok && /^pp-/.test(j.build), 'health after install ' + j.build);
  // auth
  r = await F('/api/data'); ok(r.status === 401, 'no key -> 401');
  for (let i = 0; i < 20; i++) await F('/api/data', { headers: { 'X-PP-Key': 'wrong', 'CF-Connecting-IP': '6.6.6.6' } });
  r = await F('/api/data', { headers: { 'X-PP-Key': 'k_test_1234567890abcdef', 'CF-Connecting-IP': '6.6.6.6' } }); ok(r.status === 429, 'locked after 20 wrong keys (even with right key, same network)');
  r = await F('/api/data', { headers: K }); j = await r.json(); ok(r.status === 200 && j.events.length === 1 && j.inbox === 'parcels@shotpulse.app', 'data with right key (one version-1 order)');
  // import (move-in)
  r = await post('/api/import', { events: [ { id: 's100e01', date: '2026-12-04T17:31:40Z', kind: 'shipped', store: 'Maple Gear Co', orderNumber: '5550123401', carrier: 'Canada Post', tracking: ['4015873000999001'], relevant: true, parser: 'claude', items: [{ name: 'Kimono', qty: 1, price: '13.83' }], category: 'clothing' }, { id: 'bad id!', date: 'x' }, { id: 'x1', date: '2026-11-01T00:00:00Z', kind: 'other', relevant: false }, { id: 'f2', date: '2026-11-19T22:25:35Z', kind: 'in_transit', carrier: 'FedEx', tracking: [], link: 't:550100000777', relevant: true } ], edits: { 'o:5550123401': { name: 'PJs' } } });
  j = await r.json(); ok(j.events === 3 && j.edits === 1, 'import skips bad ids');
  r = await F('/api/data', { headers: K }); j = await r.json(); const lv = j.events.find(e => e.id === 's100e01');
  ok(lv && lv.tracking[0] === '4015873000999001' && j.edits['o:5550123401'].name === 'PJs' && j.events.find(e => e.id === 'x1').relevant === false && j.events.find(e => e.id === 'f2').link === 't:550100000777', 'imported data reads back (link + not-order kept)');
  // edits
  r = await post('/api/edit', { id: 'o:5550123401', data: { received: true, receivedOn: '2026-12-05' } }); ok(r.status === 200, 'edit saved');
  r = await post('/api/edit', { id: 'o:5550123401', data: null }); r = await F('/api/data', { headers: K }); j = await r.json(); ok(!j.edits['o:5550123401'], 'edit cleared');
  r = await post('/api/edit', { id: '../x', data: { a: 1 } }); ok(r.status === 400, 'bad edit id refused');
  // manual event
  r = await post('/api/event', { event: { id: 'manual-abc123', kind: 'shipped', store: 'Etsy <b>', tracking: ['LX123456789CA'], link: 'm:MANUALABC123' } }); j = await r.json(); ok(j.ok && j.event.carrier === 'Canada Post' && j.event.parser === 'manual', 'manual event');
  r = await post('/api/event', { event: { id: 'evil', kind: 'shipped' } }); ok(r.status === 400, 'manual event bad id refused');
  // emails
  const mk = (from, subject, body, opts) => ['From: ' + from, 'To: parcels@shotpulse.app', 'Subject: ' + subject, 'Date: Sat, 05 Dec 2026 15:20:32 +0000', 'Message-ID: <' + (opts && opts.mid || Math.random().toString(36).slice(2)) + '@mail.test>', 'MIME-Version: 1.0', 'Content-Type: ' + (opts && opts.html ? 'text/html' : 'text/plain') + '; charset=utf-8', '', body].join('\r\n');
  const em = (raw, from) => F('/t/email?from=' + encodeURIComponent(from), { method: 'POST', body: raw }).then(r => r.text());
  await F('/t/ai', { method: 'POST', body: JSON.stringify({ relevant: true, kind: 'out_for_delivery', store: 'Blue Loon Apparel', orderNumber: '650001', carrier: 'Purolator', tracking: ['520900000111'], eta: '2026-12-05', items: [{ name: 'Hockey stick', qty: 1 }], category: 'hockey', summary: 'Out for delivery today' }) });
  const raw1 = mk('Blue Loon Apparel <orders@blueloon.example>', 'Your order #650001 is out for delivery', 'Purolator tracking number: 520900000111. Arriving today.', { mid: 'phl1' });
  ok((await em(raw1, 'pat.example+caf_=parcels=shotpulse.app@gmail.com')) === 'saved out_for_delivery', 'forwarded email read by AI');
  ok((await em(raw1, 'pat.example+caf_=parcels=shotpulse.app@gmail.com')) === 'duplicate', 'same email twice is ignored');
  ok((await em(mk('Spam <x@evil.test>', 'Your order shipped', 'buy now', { mid: 's1' }), 'x@evil.test')) === 'not_allowed', 'email not from your Gmail is ignored');
  const FW = 'pat.example+caf_=parcels=shotpulse.app@gmail.com';
  await F('/t/ai', { method: 'POST', body: JSON.stringify({ relevant: true, kind: 'shipped', store: 'Blue Loon Apparel', orderNumber: null, carrier: 'Canada Post', tracking: ['7310125099990001'], items: [], category: 'clothing', summary: 'Second box shipped' }) });
  ok((await em(mk('Blue Loon Apparel <orders@blueloon.example>', 'Your order #650001 has shipped', 'A second box is on its way. Tracking 7310125099990001', { mid: 'phl2' }), FW)) === 'saved shipped', 'update email read');
  await F('/t/ai', { method: 'POST', body: JSON.stringify({ relevant: true, kind: 'shipped', store: 'Blue Loon Apparel', orderNumber: null, carrier: 'Canada Post', tracking: ['7310125099990002'], items: [], category: 'clothing', summary: 'Third box' }) });
  ok((await em(mk('Blue Loon Apparel <orders@blueloon.example>', 'Good news, more is coming', 'Reference: 650001. Tracking 7310125099990002', { mid: 'phl3' }), FW)) === 'saved shipped', 'update email without the word order read');
  { const d = await (await F('/api/data', { headers: K })).json(); const evs = d.events.filter(e => (e.tracking || []).some(t => /^731012509999000[12]$/.test(t)));
    ok(evs.length === 2 && evs.every(e => e.orderNumber === '650001'), 'update emails join the order already in the app: ' + evs.map(e => e.orderNumber).join(',')); }
  ok((await em(mk('ParcelPulse <parcels@shotpulse.app>', 'ParcelPulse: 2 arrived yesterday', 'Blue Loon Apparel arrived', { mid: 'own1' }), FW)) === 'own_mail', 'ParcelPulse\'s own morning email is never read as an order');
  await F('/t/ai', { method: 'POST', body: JSON.stringify('throw') });
  ok((await em(mk('UPS <mcinfo@ups.com>', 'UPS Update: Package Scheduled for Delivery Tomorrow', '<p>From <b>BEST BUY</b></p><p>Estimated Delivery Sunday 12/06/2026</p><p>1Z999AA10123456784</p>', { mid: 'u1', html: true }), 'pat.example@gmail.com')) === 'saved shipped', 'AI down -> basic read of an HTML email');
  ok((await em(mk('Gmail Team <forwarding-noreply@google.com>', '(#123456789) Gmail Forwarding Confirmation - Receive Mail from pat.example@gmail.com', 'pat.example@gmail.com has requested to automatically forward mail.\nConfirmation code: 123456789\nTo allow, click: https://mail-settings.google.com/mail/vf-abc123-xyz', { mid: 'g1' }), 'forwarding-noreply@google.com')) === 'confirmation', 'Gmail confirmation saved');
  ok((await em(mk('Gmail Team <forwarding-noreply@google.com>', '(#999) Gmail Forwarding Confirmation - Receive Mail from stranger@gmail.com', 'stranger@gmail.com wants to forward', { mid: 'g2' }), 'forwarding-noreply@google.com')) === 'ignored', 'confirmation for another account ignored');
  ok((await em(mk('Gmail Team <forwarding-noreply@google.com>', 'Gmail Forwarding Confirmation - Receive Mail from pat.example@gmail.com', 'pat.example@gmail.com has requested to forward mail.\nTo allow, enter this code: 246813579\nhttps://mail.google.com/mail/vf-zz9', { mid: 'g3' }), 'forwarding-noreply@google.com')) === 'confirmation', 'confirmation in other wording read');
  r = await F('/api/data', { headers: K }); j = await r.json();
  ok(j.meta.fwd.code === '246813579', 'code found even without the (#) subject');
  await em(mk('Gmail Team <forwarding-noreply@google.com>', '(#123456789) Gmail Forwarding Confirmation - Receive Mail from pat.example@gmail.com', 'Confirmation code: 123456789\nhttps://mail-settings.google.com/mail/vf-abc123-xyz', { mid: 'g1b' }), 'forwarding-noreply@google.com');
  r = await F('/api/data', { headers: K }); j = await r.json();
  const ups = j.events.find(e => e.subject && e.subject.startsWith('UPS Update'));
  ok(j.meta.fwd && j.meta.fwd.code === '123456789' && j.meta.fwd.link.startsWith('https://mail-settings.google.com/'), 'confirmation code + link in data');
  ok(ups && typeof ups.preview === 'string' && ups.preview.includes('Estimated Delivery') && !/https?:/.test(ups.preview), 'email text kept for reading in the app, links removed');
  ok(ups && ups.parser === 'basic' && ups.tracking.includes('1Z999AA10123456784') && ups.eta === '2026-12-06' && ups.store === 'Best Buy', 'basic read got tracking, date and shipper');
  ok(j.meta.mailCount >= 2 && j.log.length >= 5, 'mail count + log');
  const phl = j.events.find(e => e.orderNumber === '650001'); ok(phl && phl.viewUrl.includes('rfc822msgid'), 'Gmail link to the email');

  // MIME edge cases: multipart with quoted-printable HTML, base64 text, encoded subject, utf-8 sender name
  await F('/t/ai', { method: 'POST', body: JSON.stringify('throw') });
  const mp = ['From: =?UTF-8?Q?Caf=C3=A9_Shop?= <orders@cafe.test>', 'To: parcels@shotpulse.app', 'Subject: =?UTF-8?B?T3JkZXIgIzc3NzEyMyBoYXMgc2hpcHBlZCDwn5qa?=', 'Date: Fri, 04 Dec 2026 10:00:00 -0600', 'Message-ID: <mp1@cafe.test>', 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary="BB"', '', '--BB', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', btoa('Your order #777123 has shipped. Canada Post tracking number: 4015873000999999'), '--BB', 'Content-Type: text/html; charset="utf-8"', 'Content-Transfer-Encoding: quoted-printable', '', '<p>Caf=C3=A9 order shipped =', 'today</p>', '--BB--', ''].join('\r\n');
  ok((await em(mp, 'pat.example@gmail.com')) === 'saved shipped', 'multipart email with encoded subject read');
  r = await F('/api/data', { headers: K }); j = await r.json(); const cafe = j.events.find(e => e.orderNumber === '777123');
  ok(cafe && cafe.subject.startsWith('Order #777123 has shipped') && cafe.fromName === 'Café Shop' && cafe.tracking.includes('4015873000999999') && cafe.carrier === 'Canada Post', 'encoded subject, sender name and base64 body decoded');

  // version-1 data moved over to the main person
  r = await F('/api/data', { headers: K }); j = await r.json(); ok(j.events.some(e => e.id === 'v1old') && j.edits['o:OLD12345'] && j.edits['o:OLD12345'].name === 'Kept nickname' && j.me.admin === true, 'version 1 orders and edits belong to the main person');
  // people
  r = await post('/api/people/add', { name: 'Sam', gmail: 'Sam.Example@gmail.com' }); j = await r.json(); ok(j.ok && /#k=[A-Za-z0-9_-]{20,}$/.test(j.link), 'main person adds Sam and gets a link');
  const samKey = j.link.split('#k=')[1], SK = Object.assign({}, K, { 'X-PP-Key': samKey }), samId = j.id;
  r = await post('/api/people/add', { name: 'Dup', gmail: 'sam.example@gmail.com' }); ok(r.status === 400, 'same Gmail twice refused');
  r = await post('/api/people/add', { name: 'X', gmail: 'x@hotmail.com' }); ok(r.status === 400, 'non-Gmail refused');
  r = await F('/api/data', { headers: SK }); j = await r.json(); ok(r.status === 200 && j.me.name === 'Sam' && j.me.admin === false && j.events.length === 0 && j.people === null, "Sam's link opens Sam's empty list, no people list");
  r = await post('/api/people/add', { name: 'Y', gmail: 'y.example@gmail.com' }, SK); ok(r.status === 403, 'Sam cannot add people');
  await F('/t/ai', { method: 'POST', body: JSON.stringify({ relevant: true, kind: 'shipped', store: 'Sams Shop', orderNumber: 'SAM55555', tracking: [], items: [], category: 'books', summary: 'Book shipped' }) });
  ok((await em(mk('Sams Shop <o@sams.test>', 'Order SAM55555 shipped', 'shipped', { mid: 'sam1' }), 'sam.example+caf_=parcels=shotpulse.app@gmail.com')) === 'saved shipped for ' + samId, "Sam's forwarded email goes to Sam");
  ok((await em(mk('Gmail Team <forwarding-noreply@google.com>', '(#55555555) Gmail Forwarding Confirmation - Receive Mail from sam.example@gmail.com', 'Confirmation code: 55555555', { mid: 'g9' }), 'forwarding-noreply@google.com')) === 'confirmation', "Sam's Gmail confirmation saved");
  r = await F('/api/data', { headers: SK }); j = await r.json(); ok(j.events.length === 1 && j.events[0].orderNumber === 'SAM55555' && j.meta.fwd.code === '55555555' && j.meta.mailCount === 1, "Sam sees only Sam's order and code");
  r = await F('/api/data', { headers: K }); j = await r.json(); ok(!j.events.some(e => e.orderNumber === 'SAM55555') && j.people.length === 1 && j.people[0].name === 'Sam' && j.meta.fwd.code === '123456789', "main person doesn't see Sam's order; sees Sam in People");
  r = await post('/api/edit', { id: 'o:SAM55555', data: { name: 'Sam nick' } }, SK); r = await F('/api/data', { headers: K }); j = await r.json(); ok(!j.edits['o:SAM55555'], "Sam's edits stay Sam's");
  r = await post('/api/delete', { id: j.events[0].id }, SK); r = await F('/api/data', { headers: K }); const before = (await r.json()).events.length; ok(before === j.events.length, "Sam can't delete the main person's emails");
  r = await post('/api/people/newlink', { id: samId }); j = await r.json(); const samKey2 = j.link.split('#k=')[1];
  r = await F('/api/data', { headers: SK }); ok(r.status === 401, 'old link stops after New link');
  r = await F('/api/data', { headers: Object.assign({}, K, { 'X-PP-Key': samKey2 }) }); ok(r.status === 200, 'new link works');
  r = await post('/api/people/remove', { id: samId }); r = await F('/api/data', { headers: Object.assign({}, K, { 'X-PP-Key': samKey2 }) }); ok(r.status === 401, 'removed person is locked out');
  r = await F('/api/data', { headers: K }); j = await r.json(); ok(j.people.length === 0, 'removed from People');
  // home-screen icon keeps the key
  r = await F('/manifest.webmanifest?v=1&k=' + 'k_test_1234567890abcdef'); j = await r.json(); ok(j.start_url === '/#k=k_test_1234567890abcdef', 'manifest start_url carries the key');
  r = await F('/manifest.webmanifest?k=<bad>'); j = await r.json(); ok(j.start_url === '/', 'bad key ignored in manifest');
  // summary
  r = await F('/t/summary?day=2026-12-05'); j = await r.json(); ok(j.lines.some(l => l[0] === 'Arriving today' && l[1][0].startsWith('Blue Loon Apparel')), 'morning summary lists today\'s delivery');
  r = await post('/api/settings', { summary: false }); r = await F('/api/data', { headers: K }); j = await r.json(); ok(j.meta.summary === false, 'summary off saved');
  r = await post('/api/summary-test', {}); j = await r.json(); ok(j.result === 'sent' || /cloudflare:email/.test(JSON.stringify(j)), 'summary test send: ' + JSON.stringify(j).slice(0, 80));
  // wipe
  r = await post('/api/wipe', {}); ok(r.status === 400, 'wipe needs confirm');
  r = await post('/api/wipe', { confirm: 'ERASE' }); r = await F('/api/data', { headers: K }); j = await r.json(); ok(j.events.length === 0, 'wipe erases');
  r = await F('/api/data', { method: 'POST', headers: K, body: 'x'.repeat(10) }); ok(r.status === 405, 'POST to data refused');
  r = await F('/api/edit', { method: 'POST', headers: K, body: '{bad json' }); ok(r.status === 400, 'bad json -> 400');
} catch (e) { fails++; console.log('CRASH', e.stack); }
await mf.dispose(); fs.unlinkSync(path.join(dist, '_test_wrapper.mjs'));
console.log(fails ? fails + ' of ' + n + ' FAILED' : 'ALL ' + n + ' SERVER TESTS PASS'); process.exit(fails ? 1 : 0);
