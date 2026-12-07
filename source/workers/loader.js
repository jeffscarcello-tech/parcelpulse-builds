// ParcelPulse site Worker (loader) — serves the app installed in D1 by parcelpulse-updater,
// reads order and shipping emails that Gmail forwards to INBOX_ADDRESS, and keeps your orders.
// Settings you might change are right here:
const LOADER = 'l10';
const INBOX_ADDRESS = 'parcels@shotpulse.app';            // Gmail forwards order emails here (Cloudflare Email Routing → this Worker)
const SUMMARY_FROM = 'parcels@shotpulse.app';             // morning email comes from here…
const SUMMARY_HOUR = 6;                                   // morning email after this local hour (only when something is happening)
const TZ = 'America/Winnipeg';
const AI_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const APP_URL = 'https://parceltest.shotpulse.app';
// Set in Cloudflare, never here: APP_KEY (the key in your phone's link), ADMIN_PASSWORD (manual install page),
// FORWARDERS (the main person's Gmail, comma-separated), SUMMARY_TO (the main person's morning email; a verified Email Routing address), MAIN_NAME (optional)
// Other people are added in the app (Settings → People) and kept in the D1 table `people`.

import { parseEmail } from './mime.js';
import '../core.js';
const C = globalThis.PPCore;
const allowed = env => String(env.FORWARDERS || '').toLowerCase().split(/[\s,]+/).filter(Boolean);

/* ---------- small helpers ---------- */
const json = (o, status) => new Response(JSON.stringify(o), { status: status || 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const res = (body, type, extra) => new Response(body, { headers: Object.assign({ 'Content-Type': type, 'Cache-Control': 'no-cache', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'" }, extra || {}) });
const b64bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha = async t => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
function same(a, b) { a = String(a || ''); b = String(b || ''); let ok = a.length === b.length && a.length > 0; for (let i = 0; i < Math.max(a.length, b.length); i++) ok = ok && a.charCodeAt(i) === b.charCodeAt(i); return ok; }
const ID_RE = /^[A-Za-z0-9._:-]{1,80}$/;

let ready = false;
async function ensure(db) {
  if (ready) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS appmeta (k TEXT PRIMARY KEY, v TEXT NOT NULL)'),
    db.prepare('CREATE TABLE IF NOT EXISTS apppart (ver TEXT NOT NULL, i INTEGER NOT NULL, d TEXT NOT NULL, PRIMARY KEY (ver, i))'),
    db.prepare('CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, date TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL)'),
    db.prepare('CREATE TABLE IF NOT EXISTS edits2 (owner TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (owner, id))'),
    db.prepare('CREATE TABLE IF NOT EXISTS mail_log (id TEXT PRIMARY KEY, at INTEGER NOT NULL, sender TEXT, subject TEXT, result TEXT)'),
    db.prepare('CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, name TEXT NOT NULL, key TEXT NOT NULL, keyhash TEXT NOT NULL UNIQUE, forwarders TEXT NOT NULL, summary_to TEXT, created INTEGER NOT NULL)'),
  ]);
  /* version 1 had one person: give everything an owner ('me' = the main key) and move the old edits over */
  for (const t of ['events', 'mail_log']) await db.prepare(`ALTER TABLE ${t} ADD COLUMN owner TEXT NOT NULL DEFAULT 'me'`).run().catch(() => {});
  const old = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'edits'").first();
  if (old) { await db.prepare("INSERT OR IGNORE INTO edits2 (owner, id, data, updated) SELECT 'me', id, data, updated FROM edits").run(); await db.prepare('DROP TABLE edits').run(); }
  ready = true;
}
const getMeta = async (db, k) => { const r = await db.prepare('SELECT v FROM appmeta WHERE k = ?1').bind(k).first(); if (!r) return null; try { return JSON.parse(r.v); } catch (e) { return r.v; } };
const setMeta = (db, k, v) => db.prepare('INSERT OR REPLACE INTO appmeta (k, v) VALUES (?1, ?2)').bind(k, JSON.stringify(v)).run();
/* per-person settings live under '<owner>:<name>'; the main person keeps the plain names from version 1 */
const ok_ = (o, k) => o === 'me' ? k : o + ':' + k;
const getM = (db, o, k) => getMeta(db, ok_(o, k)), setM = (db, o, k, v) => setMeta(db, ok_(o, k), v);

/* ---------- people: 'me' (the main key, APP_KEY) plus anyone the main person adds ---------- */
async function person(env, id) {
  if (id === 'me') return { id: 'me', name: env.MAIN_NAME || 'Me', admin: true, forwarders: allowed(env), summaryTo: env.SUMMARY_TO || null };
  const r = await env.DB.prepare('SELECT id, name, forwarders, summary_to FROM people WHERE id = ?1').bind(id).first();
  return r ? { id: r.id, name: r.name, admin: false, forwarders: r.forwarders.split(',').filter(Boolean), summaryTo: r.summary_to || null } : null;
}
async function owners(env) { const rows = (await env.DB.prepare('SELECT id FROM people').all()).results || []; return ['me', ...rows.map(r => r.id)]; }
async function ownerForForwarder(env, addr) {
  if (allowed(env).includes(addr)) return 'me';
  const rows = (await env.DB.prepare('SELECT id, forwarders FROM people').all()).results || [];
  const r = rows.find(p => p.forwarders.split(',').includes(addr)); return r ? r.id : null;
}

/* ---------- who is asking: the phone sends its key; wrong guesses lock out only that network address ---------- */
async function authed(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || 'x', hour = Math.floor(Date.now() / 3600000), lk = 'bad:' + ip + ':' + hour;
  const bad = (await getMeta(env.DB, lk)) || 0;
  if (bad >= 20) return { err: json({ error: 'locked', message: 'Too many wrong keys from this network. Try again in an hour.' }, 429) };
  const key = request.headers.get('X-PP-Key') || '';
  if (env.APP_KEY && same(key, env.APP_KEY)) return { owner: 'me' };
  if (key.length >= 16) { const r = await env.DB.prepare('SELECT id FROM people WHERE keyhash = ?1').bind(await sha('ppkey:' + key)).first(); if (r) return { owner: r.id }; }
  if (key) await setMeta(env.DB, lk, bad + 1);
  return { err: json({ error: 'key', message: 'This phone needs your ParcelPulse link.' }, 401) };
}
async function body(request, max) {
  const t = await request.text(); if (t.length > (max || 1500000)) throw new Error('too_big');
  return JSON.parse(t || '{}');
}
const GMAIL_RE = /^[a-z0-9._%+-]{1,64}@(gmail\.com|googlemail\.com)$/;
const linkFor = (request, key) => new URL(request.url).origin + '/#k=' + key;

/* ---------- API ---------- */
async function api(request, env, op, ctx) {
  const db = env.DB; await ensure(db);
  const a = await authed(request, env); if (a.err) return a.err;
  const o = a.owner, me = await person(env, o);
  if (!me) return json({ error: 'key', message: 'This link was removed.' }, 401);
  try {
    if (op === 'data' && request.method === 'GET') {
      if (env.CP_KEY) { const last = (await getM(db, o, 'cpcheck')) || 0; if (!last) await refreshTracking(env, o).catch(() => {}); else if (Date.now() - last > 30 * 60e3 && ctx) ctx.waitUntil(refreshTracking(env, o).catch(() => {})); }
      const ev = (await db.prepare('SELECT data FROM events WHERE owner = ?1 ORDER BY date DESC LIMIT 5000').bind(o).all()).results || [];
      const ed = (await db.prepare('SELECT id, data FROM edits2 WHERE owner = ?1').bind(o).all()).results || [];
      const edits = {}; for (const r of ed) { try { edits[r.id] = JSON.parse(r.data); } catch (e) {} }
      const log = (await db.prepare('SELECT at, sender, subject, result FROM mail_log WHERE owner = ?1 ORDER BY at DESC LIMIT 15').bind(o).all()).results || [];
      const meta = { lastMail: await getM(db, o, 'lastMail'), mailCount: (await getM(db, o, 'mailCount')) || 0, fwd: await getM(db, o, 'fwd'), summary: (await getM(db, o, 'summary')) !== false, lastSummary: await getM(db, o, 'lastSummary') };
      let people = null;
      if (me.admin) people = ((await db.prepare('SELECT id, name, key, forwarders, summary_to FROM people ORDER BY created').all()).results || []).map(p => ({ id: p.id, name: p.name, gmail: p.forwarders, link: linkFor(request, p.key), summaryTo: !!p.summary_to }));
      return json({ events: ev.map(r => { try { return JSON.parse(r.data); } catch (e) { return null; } }).filter(Boolean).concat(await trackEvents(db, o)), edits, meta, log, inbox: INBOX_ADDRESS, ai: !!env.AI, mailer: !!(env.MAILER && me.summaryTo), me: { id: me.id, name: me.name, admin: me.admin, gmail: me.forwarders.join(', ') }, people });
    }
    if (request.method !== 'POST' || op === 'data') return json({ error: 'method' }, 405);
    const b = await body(request);
    if (op === 'edit') {
      if (!ID_RE.test(b.id || '')) return json({ error: 'bad_id' }, 400);
      if (!b.data) await db.prepare('DELETE FROM edits2 WHERE owner = ?1 AND id = ?2').bind(o, b.id).run();
      else { const d = JSON.stringify(b.data); if (d.length > 4000) return json({ error: 'too_big' }, 400); await db.prepare('INSERT OR REPLACE INTO edits2 (owner, id, data, updated) VALUES (?1, ?2, ?3, ?4)').bind(o, b.id, d, Date.now()).run(); }
      return json({ ok: true });
    }
    if (op === 'event') {       // a package added by hand
      const raw = b.event || {}; if (!/^manual-[a-z0-9]{4,20}$/.test(raw.id || '')) return json({ error: 'bad_id' }, 400);
      const own = await db.prepare('SELECT owner FROM events WHERE id = ?1').bind(raw.id).first(); if (own && own.owner !== o) return json({ error: 'bad_id' }, 400);
      const ev = C.cleanEvent(raw, { id: raw.id, date: new Date().toISOString(), parser: 'manual' }); if (raw.link && /^m:[A-Z0-9]{4,40}$/.test(raw.link)) ev.link = raw.link;
      await putEvent(db, ev, o); return json({ ok: true, event: ev });
    }
    if (op === 'delete') { if (!ID_RE.test(b.id || '')) return json({ error: 'bad_id' }, 400); await db.prepare('DELETE FROM events WHERE id = ?1 AND owner = ?2').bind(b.id, o).run(); return json({ ok: true }); }
    if (op === 'import') {      // restore from a backup file (into this person's own list)
      const list = Array.isArray(b.events) ? b.events.slice(0, 3000) : []; let n = 0;
      for (const e of list) {
        if (!e || !ID_RE.test(e.id || '') || !e.date) continue;
        const own = await db.prepare('SELECT owner FROM events WHERE id = ?1').bind(e.id).first(); if (own && own.owner !== o) continue;
        const clean = C.cleanEvent(e, { id: e.id, threadId: e.threadId, date: e.date, from: e.from, fromName: e.fromName, subject: e.subject, viewUrl: e.viewUrl, parser: ['claude', 'basic', 'manual', 'ai', 'carrier'].includes(e.parser) ? e.parser : 'claude' });
        if (typeof e.preview === 'string' && e.preview) clean.preview = e.preview.slice(0, 2500);
        if (e.relevant === false) clean.relevant = false; if (e.link && /^[mot]:[A-Z0-9]{4,40}$/.test(e.link)) clean.link = e.link; if (e.eventDate) clean.eventDate = C.okDate(e.eventDate) ? e.eventDate : null;
        await putEvent(db, clean, o); n++;
      }
      const ed = b.edits && typeof b.edits === 'object' ? Object.entries(b.edits).slice(0, 2000) : [];
      for (const [id, d] of ed) if (ID_RE.test(id) && d && typeof d === 'object') await db.prepare('INSERT OR REPLACE INTO edits2 (owner, id, data, updated) VALUES (?1, ?2, ?3, ?4)').bind(o, id, JSON.stringify(d).slice(0, 4000), Date.now()).run();
      return json({ ok: true, events: n, edits: ed.length });
    }
    if (op === 'settings') { if (typeof b.summary === 'boolean') await setM(db, o, 'summary', b.summary); return json({ ok: true }); }
    if (op === 'summary-test') { const r = await morningSummary(env, o, true); return json({ ok: true, result: r }); }
    if (op === 'wipe') { if (b.confirm !== 'ERASE') return json({ error: 'confirm' }, 400); await db.batch([db.prepare('DELETE FROM events WHERE owner = ?1').bind(o), db.prepare('DELETE FROM edits2 WHERE owner = ?1').bind(o), db.prepare('DELETE FROM mail_log WHERE owner = ?1').bind(o)]); return json({ ok: true }); }
    /* people: only the main person can add or remove */
    if (op === 'people/add' || op === 'people/remove' || op === 'people/newlink') {
      if (!me.admin) return json({ error: 'not_allowed', message: 'Only the main ParcelPulse link can do that.' }, 403);
      if (op === 'people/add') {
        const name = String(b.name || '').replace(/[<>]/g, '').trim().slice(0, 40), gmail = String(b.gmail || '').trim().toLowerCase();
        if (!name) return json({ error: 'name', message: 'Add a name.' }, 400);
        if (!GMAIL_RE.test(gmail)) return json({ error: 'gmail', message: 'Use a Gmail address (it forwards the emails).' }, 400);
        if ((await ownerForForwarder(env, gmail))) return json({ error: 'gmail', message: 'That Gmail is already used here.' }, 400);
        if (((await db.prepare('SELECT COUNT(*) AS n FROM people').first()) || {}).n >= 10) return json({ error: 'full', message: 'Up to 10 people.' }, 400);
        const id = 'p' + (await sha(gmail + Date.now())).slice(0, 10), key = rnd();
        await db.prepare('INSERT INTO people (id, name, key, keyhash, forwarders, summary_to, created) VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6)').bind(id, name, key, await sha('ppkey:' + key), gmail, Date.now()).run();
        return json({ ok: true, id, link: linkFor(request, key) });
      }
      if (!/^p[0-9a-f]{10}$/.test(b.id || '')) return json({ error: 'bad_id' }, 400);
      if (op === 'people/newlink') { const key = rnd(); await db.prepare('UPDATE people SET key = ?1, keyhash = ?2 WHERE id = ?3').bind(key, await sha('ppkey:' + key), b.id).run(); return json({ ok: true, link: linkFor(request, key) }); }
      await db.batch([db.prepare('DELETE FROM people WHERE id = ?1').bind(b.id), db.prepare('DELETE FROM events WHERE owner = ?1').bind(b.id), db.prepare('DELETE FROM edits2 WHERE owner = ?1').bind(b.id), db.prepare('DELETE FROM mail_log WHERE owner = ?1').bind(b.id), db.prepare("DELETE FROM appmeta WHERE k LIKE ?1").bind(b.id + ':%')]);
      return json({ ok: true });
    }
    return json({ error: 'unknown' }, 404);
  } catch (e) { return json({ error: 'bad_request', message: String(e && e.message || e).slice(0, 120) }, 400); }
}
const rnd = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function putEvent(db, ev, owner) { await db.prepare('INSERT OR REPLACE INTO events (id, date, data, updated, owner) VALUES (?1, ?2, ?3, ?4, ?5)').bind(ev.id, ev.date, JSON.stringify(ev), Date.now(), owner || 'me').run(); }

/* ---------- reading forwarded emails ---------- */
const bareAddr = a => String(a || '').toLowerCase().replace(/^.*<([^>]+)>.*$/, '$1').trim();
/* Gmail's auto-forward sends from you+caf_=…@gmail.com; count that as you */
const forwarder = a => { const m = bareAddr(a).match(/^([^+@]+)(\+[^@]*)?@(gmail\.com|googlemail\.com)$/); return m ? m[1] + '@gmail.com' : bareAddr(a); };
function htmlToText(h) {
  return String(h || '').replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d|table)>/gi, '\n').replace(/<td[^>]*>/gi, ' | ').replace(/<a [^>]*href="([^"]*)"[^>]*>/gi, ' [$1] ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n)).replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}
const AI_RULES = `You read one shopping or shipping email for a family's delivery tracker and reply with one JSON object.
relevant=true only for PHYSICAL goods: order confirmations, shipping and delivery updates, store pickups, returns and refunds. Digital purchases (apps, games, ebooks), subscriptions, bills, payments, registrations, tickets, ads, newsletters, sale promotions and bounce notices: relevant=false and kind "other".
kind is one of: ordered, processing, shipped, in_transit, out_for_delivery, delivered, ready_for_pickup, picked_up, delayed, cancelled, return_started, return_shipped, return_received, refunded, other.
store = the shop or brand selling the goods, written nicely, never an email address. For carrier emails (UPS, Canada Post, FedEx, Purolator, DHL, Intelcom) use the shipper named in the email, else null.
carrier = the delivery company if named. tracking = carrier tracking numbers exactly as printed (also look inside links), never order numbers. orderNumber copied exactly without "#".
eta = expected delivery date, or pickup-ready date, as YYYY-MM-DD; resolve words like "Tuesday" or "tomorrow" from the sent date; etaEnd for a range; never invent a date. eventDate = date something was delivered or picked up, if stated.
items = what was bought, up to 8, short names without SKU codes; price as printed without currency sign. category is one of: shoes, clothing, hockey, sports, electronics, tools, home, toys, books, beauty, food, outdoor, kids, pets, auto, jewelry, office, other.
summary = one friendly line, max 12 words, about this email's news.`;
const AI_SCHEMA = { type: 'object', properties: { relevant: { type: 'boolean' }, kind: { type: 'string' }, store: { type: ['string', 'null'] }, orderNumber: { type: ['string', 'null'] }, carrier: { type: ['string', 'null'] }, tracking: { type: 'array', items: { type: 'string' } }, eta: { type: ['string', 'null'] }, etaEnd: { type: ['string', 'null'] }, eventDate: { type: ['string', 'null'] }, items: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, qty: { type: 'number' }, price: { type: ['string', 'null'] } } } }, category: { type: 'string' }, total: { type: ['string', 'null'] }, currency: { type: ['string', 'null'] }, pickupAt: { type: ['string', 'null'] }, summary: { type: 'string' } }, required: ['relevant', 'kind'] };
async function aiRead(env, msg) {
  if (!env.AI) return null;
  const d = new Date(msg.date), sent = isNaN(d) ? 'unknown' : d.toLocaleDateString('en-CA', { timeZone: TZ, weekday: 'long', year: 'numeric', month: '2-digit', day: '2-digit' });
  const user = `Sent: ${sent}\nFrom: ${msg.fromName || ''} <${msg.from || ''}>\nSubject: ${msg.subject || ''}\n\n${C.tidyBody(msg.body, 6000)}`;
  const out = await env.AI.run(AI_MODEL, { messages: [{ role: 'system', content: AI_RULES }, { role: 'user', content: user }], response_format: { type: 'json_schema', json_schema: AI_SCHEMA }, max_tokens: 900, temperature: 0 });
  let r = out && (out.response !== undefined ? out.response : out);
  if (typeof r === 'string') { const m = r.match(/\{[\s\S]*\}/); r = m ? JSON.parse(m[0]) : null; }
  return r && typeof r === 'object' ? r : null;
}
async function logMail(db, owner, id, sender, subject, result) {
  await db.prepare('INSERT OR REPLACE INTO mail_log (id, at, sender, subject, result, owner) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(id, Date.now(), String(sender || '').slice(0, 120), String(subject || '').slice(0, 200), result, owner || 'me').run();
  await db.prepare('DELETE FROM mail_log WHERE id NOT IN (SELECT id FROM mail_log ORDER BY at DESC LIMIT 400)').run();
}
export async function readEmail(env, rawBytes, envelopeFrom, envelopeTo) {
  const db = env.DB; await ensure(db);
  const mail = parseEmail(rawBytes);
  const subject = mail.subject || '', fromAddr = bareAddr(mail.from && mail.from.address), fromName = mail.from && mail.from.name || null;
  const mid = (mail.messageId || '').trim() || (fromAddr + '|' + subject + '|' + (mail.date || ''));
  /* 1) Gmail's "confirm forwarding" email: keep the code and link for whoever's Gmail asked */
  if (/forwarding-noreply@google\.com/.test(fromAddr) && /forwarding confirmation/i.test(subject)) {
    const text = mail.text || htmlToText(mail.html);
    const code = (subject.match(/\(#(\d{6,12})\)/) || text.match(/Confirmation code:\s*(\d{6,12})/i) || text.match(/code[^0-9]{0,60}(\d{6,12})/i) || text.match(/#(\d{6,12})\b/) || [])[1] || null;
    const link = (text.match(/https:\/\/mail(?:-settings)?\.google\.com\/mail\/[^\s<>"\]]+/) || [])[0] || null;
    const who = (subject.match(/from\s+([^\s]+@[^\s]+)/i) || [])[1] || '';
    const owner = await ownerForForwarder(env, forwarder(who));
    const id = 'g' + (await sha(mid)).slice(0, 20);
    if (!owner) { await logMail(db, 'me', id, fromAddr, subject, 'ignored: confirmation for a Gmail not set up here'); return 'ignored'; }
    await setM(db, owner, 'fwd', { code, link, at: Date.now() });
    await logMail(db, owner, id, fromAddr, subject, 'forwarding confirmation saved');
    return 'confirmation';
  }
  /* our own morning email, forwarded back by a Gmail filter: never read it as an order */
  if (fromAddr === INBOX_ADDRESS || fromAddr === bareAddr(SUMMARY_FROM) || /^ParcelPulse:/i.test(subject)) { await logMail(db, 'me', 'p' + (await sha(mid)).slice(0, 20), fromAddr, subject, 'ignored: ParcelPulse\'s own email'); return 'own_mail'; }
  /* 2) only read mail that a set-up Gmail forwarded, and file it under that person */
  let owner = await ownerForForwarder(env, forwarder(envelopeFrom));
  if (!owner) { const fh = (mail.headers || []).find(h => /^x-forwarded-for$/i.test(h.key)); if (fh) for (const a of fh.value.toLowerCase().split(/[\s,]+/)) { owner = await ownerForForwarder(env, forwarder(a)); if (owner) break; } }
  const id = 'm' + (await sha((owner && owner !== 'me' ? owner + '|' : '') + mid)).slice(0, 20);
  if (!owner) { await logMail(db, 'me', id, fromAddr, subject, 'ignored: not forwarded from a Gmail set up here'); return 'not_allowed'; }
  if (await db.prepare('SELECT 1 FROM events WHERE id = ?1').bind(id).first()) { await logMail(db, owner, id, fromAddr, subject, 'already read'); return 'duplicate'; }
  const plain = (mail.text || '').trim(), text = (plain.length > 400 || !mail.html ? plain : (plain + '\n' + htmlToText(mail.html)).trim()).slice(0, 40000);
  const dateIso = mail.date && !isNaN(new Date(mail.date)) ? new Date(mail.date).toISOString() : new Date().toISOString();
  const msg = { id, date: dateIso, from: fromAddr, fromName, subject, body: text, viewUrl: 'https://mail.google.com/mail/u/0/#search/' + encodeURIComponent('rfc822msgid:' + (mail.messageId || '').replace(/^<|>$/g, '')) };
  let raw = null, parser = 'ai';
  try { raw = await aiRead(env, msg); } catch (e) { raw = null; }
  if (!raw) { raw = C.quickParse(msg); parser = 'basic'; }
  const ev = C.cleanEvent(raw, Object.assign({}, msg, { parser }));
  if (raw.relevant === false) ev.relevant = false;
  /* an update email often skips the order number in the part the reader picked up: find it so it joins the order already in the app */
  if (ev.relevant && !ev.orderNumber) {
    const q = C.quickParse(msg); if (q && q.orderNumber) ev.orderNumber = String(q.orderNumber);
    if (!ev.orderNumber) {
      const since = new Date(Date.now() - 90 * 864e5).toISOString(), hay = (subject + '\n' + text).toUpperCase();
      const known = (await db.prepare("SELECT DISTINCT json_extract(data,'$.orderNumber') o FROM events WHERE owner = ?1 AND date >= ?2 AND json_extract(data,'$.orderNumber') IS NOT NULL").bind(owner, since).all()).results || [];
      const hit = known.map(r => String(r.o)).filter(o => o.replace(/\W/g, '').length >= 5 && hay.includes(o.toUpperCase())).sort((a, b) => b.length - a.length)[0];
      if (hit) ev.orderNumber = hit;
    }
  }
  const pv = text.replace(/https?:\/\/\S+/g, '').replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 2500); if (pv) ev.preview = pv;
  await putEvent(db, ev, owner);
  await setM(db, owner, 'lastMail', Date.now());
  await setM(db, owner, 'mailCount', ((await getM(db, owner, 'mailCount')) || 0) + 1);
  await logMail(db, owner, id, fromAddr, subject, (ev.relevant ? C.LABEL[ev.kind] : 'not an order') + (parser === 'basic' ? ' (basic read)' : ''));
  return (ev.relevant ? 'saved ' + ev.kind : 'saved not_order') + (owner === 'me' ? '' : ' for ' + owner);
}

/* ---------- morning email: what's arriving today, only when something is happening ---------- */
function localParts(d) { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value])); return { day: p.year + '-' + p.month + '-' + p.day, hour: +p.hour }; }
const escH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export async function buildSummary(env, today, owner) {
  const db = env.DB; await ensure(db); owner = owner || 'me';
  const ev = ((await db.prepare('SELECT data FROM events WHERE owner = ?1').bind(owner).all()).results || []).map(r => JSON.parse(r.data));
  ev.push(...await trackEvents(db, owner));
  const ed = {}; for (const r of ((await db.prepare('SELECT id, data FROM edits2 WHERE owner = ?1').bind(owner).all()).results || [])) ed[r.id] = JSON.parse(r.data);
  const orders = C.buildOrders(ev, ed, today), st = C.transitStats(orders);
  const act = orders.filter(o => !o.done && !o.hidden && !o.stale && o.kind !== 'cancelled');
  act.forEach(o => o.exp = C.expectedFor(o, st, today));
  const name = o => o.name + (o.items[0] ? ' (' + o.items[0].name + (o.items.length > 1 ? ' +' + (o.items.length - 1) : '') + ')' : '');
  const todayL = act.filter(o => o.kind === 'out_for_delivery' || (o.exp && o.exp.day === today && !o.exp.guess && !o.exp.pickup));
  const pick = act.filter(o => o.kind === 'ready_for_pickup');
  const tom = act.filter(o => o.exp && !o.exp.guess && o.exp.day === C.addDays(today, 1));
  const arrived = orders.filter(o => o.stage === 4 && !o.hidden && o.deliveredDay && C.diffDays(today, o.deliveredDay) === 1);
  const lines = [];
  if (todayL.length) lines.push(['Arriving today', todayL.map(name)]);
  if (pick.length) lines.push(['Ready to pick up', pick.map(o => name(o) + (o.pickupAt ? ' at ' + o.pickupAt : ''))]);
  if (tom.length) lines.push(['Due tomorrow', tom.map(name)]);
  if (arrived.length) lines.push(['Arrived yesterday', arrived.map(name)]);
  return { lines, onTheWay: act.length };
}
async function morningSummary(env, owner, force) {
  const db = env.DB; await ensure(db);
  const p = await person(env, owner); if (!p) return 'no_person';
  if (!env.MAILER || !p.summaryTo) return 'no_mailer';
  const now = localParts(new Date());
  if (!force) { if ((await getM(db, owner, 'summary')) === false) return 'off'; if (now.hour < SUMMARY_HOUR) return 'too_early'; if ((await getM(db, owner, 'lastSummary')) === now.day) return 'sent_today'; }
  const s = await buildSummary(env, now.day, owner);
  if (!force) await setM(db, owner, 'lastSummary', now.day);
  if (!s.lines.length && !force) return 'nothing_today';
  const subj = s.lines.length ? 'ParcelPulse: ' + s.lines.map(l => l[1].length + ' ' + l[0].toLowerCase()).join(', ') : 'ParcelPulse: nothing arriving today';
  const html = `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:520px"><h2 style="color:#3352ff;margin:0 0 8px">ParcelPulse</h2>${s.lines.map(([h, xs]) => `<h3 style="margin:16px 0 6px">${escH(h)}</h3><ul style="margin:0;padding-left:20px">${xs.map(x => `<li style="margin:4px 0">${escH(x)}</li>`).join('')}</ul>`).join('') || '<p>Nothing arriving today.</p>'}<p style="margin-top:18px">${s.onTheWay} on the way in total. <a href="${APP_URL}">Open ParcelPulse</a></p><p style="color:#888;font-size:12px">Turn this email off in ParcelPulse → Settings.</p></div>`;
  const text = s.lines.map(([h, xs]) => h + ':\n' + xs.map(x => ' - ' + x).join('\n')).join('\n\n') + '\n\n' + s.onTheWay + ' on the way. ' + APP_URL;
  const bnd = 'pp' + Date.now().toString(36);
  const enc = t => btoa(unescape(encodeURIComponent(t))).replace(/.{76}/g, '$&\r\n');
  const raw = [`From: ParcelPulse <${SUMMARY_FROM}>`, `To: <${p.summaryTo}>`, `Subject: =?UTF-8?B?${btoa(unescape(encodeURIComponent(subj)))}?=`, `Date: ${new Date().toUTCString()}`, `Message-ID: <${bnd}@shotpulse.app>`, 'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${bnd}"`, '', `--${bnd}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', enc(text), `--${bnd}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', enc(html), `--${bnd}--`, ''].join('\r\n');
  const { EmailMessage } = await import('cloudflare:email');
  await env.MAILER.send(new EmailMessage(SUMMARY_FROM, p.summaryTo, raw));
  return 'sent';
}
async function allSummaries(env) { await ensure(env.DB); for (const o of await owners(env)) await morningSummary(env, o).catch(() => {}); }

/* ---------- app files (installed in D1 by the updater) ---------- */
let appCache = null, appChecked = 0;
async function loadApp(db) {
  if (appCache && Date.now() - appChecked < 15000) return appCache;
  await ensure(db);
  const m = await db.prepare("SELECT v FROM appmeta WHERE k = 'cur'").first();
  appChecked = Date.now();
  if (!m) return (appCache = null);
  const cur = JSON.parse(m.v);
  if (appCache && appCache.ver === cur.ver) return appCache;
  const rows = (await db.prepare('SELECT d FROM apppart WHERE ver = ?1 ORDER BY i').bind(cur.ver).all()).results || [];
  if (rows.length !== cur.n) return appCache;
  try { const b = JSON.parse(rows.map(r => r.d).join('')); b.ver = cur.ver; appCache = b; } catch (e) {}
  return appCache;
}
const ADMIN_PAGE = `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>ParcelPulse admin</title>
<body style="font-family:-apple-system,sans-serif;max-width:480px;margin:30px auto;padding:0 16px">
<h2>ParcelPulse — manual install</h2><p>Backup only. Updates normally install by themselves from GitHub.</p>
<form method=post enctype=multipart/form-data><p>Password<br><input name=pw type=password style="width:100%;padding:10px"></p>
<p>app.json file<br><input name=f type=file accept=".json,application/json"></p><p><button style="padding:12px 20px">Install</button></p></form>`;
async function adminInstall(request, env) {
  const db = env.DB; await ensure(db);
  const ip = request.headers.get('CF-Connecting-IP') || 'x', lk = 'adminbad:' + ip + ':' + Math.floor(Date.now() / 3600000);
  const bad = (await getMeta(db, lk)) || 0; if (bad >= 10) return res('Locked for an hour after too many wrong passwords', 'text/plain');
  const fd = await request.formData();
  if (!env.ADMIN_PASSWORD || !same(fd.get('pw'), env.ADMIN_PASSWORD)) { await setMeta(db, lk, bad + 1); return res('Wrong password', 'text/plain'); }
  const f = fd.get('f'); if (!f || typeof f === 'string') return res('No file', 'text/plain');
  const text = await f.text(); let b;
  try { b = JSON.parse(text); } catch (e) { return res('Not a valid app file', 'text/plain'); }
  if (b.app !== 'parcelpulse' || typeof b.html !== 'string' || !b.build) return res('That is not a ParcelPulse app file', 'text/plain');
  const PART = 50000, ver = String(b.build).replace(/[^A-Za-z0-9]/g, '').slice(0, 14) + Date.now().toString(36), n = Math.ceil(text.length / PART);
  for (let i = 0; i < n; i += 8) { const st = []; for (let j = i; j < Math.min(n, i + 8); j++) st.push(db.prepare('INSERT OR REPLACE INTO apppart (ver, i, d) VALUES (?1, ?2, ?3)').bind(ver, j, text.slice(j * PART, (j + 1) * PART))); await db.batch(st); }
  await db.prepare("INSERT OR REPLACE INTO appmeta (k, v) VALUES ('cur', ?1)").bind(JSON.stringify({ ver, n })).run();
  await db.prepare('DELETE FROM apppart WHERE ver != ?1').bind(ver).run();
  appCache = null;
  return res('Installed ' + b.build + ' (GitHub updates continue to install newer builds)', 'text/plain');
}



/* ---------- Canada Post tracking (real dates from Canada Post's own tracking service) ---------- */
const CP_BASE = 'https://api.canadapost-postescanada.ca/prod/devportal-portaildesdeveloppeurs';
const CP_EVERY = 2 * 3600e3;          // check each parcel at most every 2 hours
const CP_MAX = 15;                    // parcels checked per run
async function cpToken(env) {
  const c = await getMeta(env.DB, 'cptok').catch(() => null);
  if (c && c.t && c.exp > Date.now() + 120e3) return c.t;
  const r = await fetch(CP_BASE + '/cpc-api-native-oauth-provider/oauth2/token', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'merchant', client_id: env.CP_KEY, client_secret: env.CP_SECRET }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error('cp_token_' + r.status);
  await setMeta(env.DB, 'cptok', { t: j.access_token, exp: Date.now() + (+j.expires_in || 3600) * 1000 });
  return j.access_token;
}
export function cpKind(desc) {
  const d = String(desc || '').toLowerCase();
  if (/out for delivery/.test(d)) return 'out_for_delivery';
  if (/attempt|unable|could not|return(ed)? to sender|delay|incorrect address/.test(d)) return 'delayed';
  if (/ready for pick ?up|available for pick ?up|pick ?up at|notice card/.test(d)) return 'ready_for_pickup';
  if (/picked up by (the )?(customer|recipient)|item picked up at/.test(d)) return 'picked_up';
  if (/deliver(ed|y completed)|livr/.test(d) && !/expected|scheduled|estimated/.test(d)) return 'delivered';
  if (/electronic information submitted|label (created|printed)/.test(d)) return 'processing';
  return 'in_transit';
}
export function cpEvent(pin, s, at) {
  const ymd = x => /^\d{4}-\d{2}-\d{2}$/.test(x || '') ? x : null;
  const evDay = s.eventDateTime && /^\d{8}/.test(s.eventDateTime) ? s.eventDateTime.slice(0, 4) + '-' + s.eventDateTime.slice(4, 6) + '-' + s.eventDateTime.slice(6, 8) : null;
  const kind = cpKind(s.eventDescription);
  const loc = String(s.eventLocation || '').replace(/,/g, ', ').replace(/\b([A-Z])([A-Z]+)\b/g, (m, a, b) => a + b.toLowerCase()).replace(/, (Ab|Bc|Mb|Nb|Nl|Ns|Nt|Nu|On|Pe|Qc|Sk|Yt)$/, (m, p) => ', ' + p.toUpperCase());
  const ev = { v: 1, id: 'cp:' + pin, threadId: null, date: new Date(at).toISOString(), from: 'canadapost.ca', fromName: 'Canada Post tracking', subject: 'Canada Post tracking',
    relevant: true, kind, store: null, orderNumber: null, carrier: 'Canada Post', tracking: [pin], eta: ymd(s.expectedDeliveryDate), etaEnd: null, eventDate: (kind === 'delivered' || kind === 'picked_up') ? evDay : null,
    items: [], category: 'other', total: null, currency: null, pickupAt: kind === 'ready_for_pickup' && loc ? loc : null,
    summary: (s.eventDescription || 'Tracking update') + (loc ? ' · ' + loc : '') + (evDay ? ' (' + evDay + ')' : ''), parser: 'carrier', scannedAt: new Date(at).toISOString() };
  if (ev.eventDate || kind === 'delivered') ev.eta = null;
  return ev;
}
async function cpLookup(env, pin) {
  const tok = await cpToken(env);
  const r = await fetch(CP_BASE + '/tracking/v1/pins/' + encodeURIComponent(pin) + '/summaries', { headers: { authorization: 'Bearer ' + tok, accept: 'application/json', 'content-type': 'application/json', 'accept-language': 'en-CA' } });
  if (r.status === 401) { await env.DB.prepare("DELETE FROM appmeta WHERE k = 'cptok'").run(); throw new Error('cp_401'); }
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('cp_' + r.status);
  const j = await r.json(); const s = Array.isArray(j) ? j[0] : j;
  return s && (s.eventDescription || s.expectedDeliveryDate) ? s : null;
}
async function cpPins(db, owner) {
  const since = new Date(Date.now() - 45 * 864e5).toISOString();
  const rows = (await db.prepare("SELECT data FROM events WHERE owner = ?1 AND date >= ?2").bind(owner, since).all()).results || [];
  const pins = new Set();
  for (const r of rows) { let e; try { e = JSON.parse(r.data); } catch (x) { continue; } if (e.carrier === 'Canada Post') for (const t of e.tracking || []) { const k = String(t).toUpperCase().replace(/[^A-Z0-9]/g, ''); if (k.length >= 11 && k.length <= 20) pins.add(k); } }
  return [...pins];
}
export async function refreshTracking(env, owner, force) {
  if (!env.CP_KEY || !env.CP_SECRET) return 'no_keys';
  const db = env.DB, map = (await getM(db, owner, 'cptrack')) || {}, now = Date.now();
  const todo = (await cpPins(db, owner)).filter(p => { const t = map[p]; return force || !t || (!t.done && now - t.at > CP_EVERY); }).slice(0, CP_MAX);
  let n = 0;
  for (const pin of todo) {
    try { const s = await cpLookup(env, pin); if (s) { const ev = cpEvent(pin, s, now); map[pin] = { at: now, done: ev.kind === 'delivered' || ev.kind === 'picked_up', ev }; n++; } else map[pin] = Object.assign({}, map[pin], { at: now }); }
    catch (e) { if (/cp_token/.test(e.message)) break; }
  }
  for (const k in map) if (now - map[k].at > 60 * 864e5) delete map[k];
  if (todo.length) await setM(db, owner, 'cptrack', map);
  await setM(db, owner, 'cpcheck', now);
  return 'checked ' + n;
}
async function trackEvents(db, owner) { const m = (await getM(db, owner, 'cptrack')) || {}; return Object.values(m).map(x => x.ev).filter(Boolean); }
async function allTracking(env) { await ensure(env.DB); for (const o of await owners(env)) await refreshTracking(env, o).catch(() => {}); }

export default {
  async email(message, env, ctx) {
    const raw = new Uint8Array(await new Response(message.raw).arrayBuffer());
    if (raw.length > 8000000) { message.setReject('Message too large'); return; }
    await readEmail(env, raw, message.from, message.to);
  },
  async scheduled(event, env, ctx) { ctx.waitUntil((async () => { await allTracking(env).catch(() => {}); await allSummaries(env); })()); },
  async fetch(request, env, ctx) {
    const url = new URL(request.url), p = url.pathname;
    if (p.startsWith('/api/') && p !== '/api/health') return api(request, env, p.slice(5), ctx);
    if (p === '/admin') return request.method === 'POST' ? adminInstall(request, env) : res(ADMIN_PAGE, 'text/html; charset=utf-8');
    const app = await loadApp(env.DB);
    if (p === '/api/health') {
      const g = await getMeta(env.DB, 'ghlast').catch(() => null);
      return res(JSON.stringify({ ok: !!app, app: 'parcelpulse', build: app ? app.build : null, label: app ? app.label : null, loader: LOADER, ai: !!env.AI, mailer: !!env.MAILER, key: !!env.APP_KEY, updater: g }, null, 2), 'application/json', { 'Cache-Control': 'no-store' });
    }
    if (!app) return res('<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><body style="font-family:-apple-system,sans-serif;text-align:center;padding:60px 20px;background:#3352ff;color:#fff"><h2>ParcelPulse</h2><p>Almost ready — the first version is being installed. Try again in a minute.</p>', 'text/html; charset=utf-8');
    if (p === '/' || p === '/index.html') {
      const tag = '"' + app.ver + '"';
      if (request.headers.get('If-None-Match') === tag) return new Response(null, { status: 304, headers: { ETag: tag } });
      return res(app.html, 'text/html; charset=utf-8', { ETag: tag });
    }
    if (p === '/sw.js') return res(app.sw, 'application/javascript; charset=utf-8');
    if (p === '/manifest.webmanifest') {   // a home-screen icon keeps the phone's key, so it opens signed in (iPhone home-screen apps don't share Safari's storage)
      const k = url.searchParams.get('k') || '';
      if (/^[A-Za-z0-9_-]{16,128}$/.test(k)) { try { const m = JSON.parse(app.manifest); m.start_url = '/#k=' + k; m.id = '/'; return res(JSON.stringify(m), 'application/manifest+json', { 'Cache-Control': 'no-store' }); } catch (e) {} }
      return res(app.manifest, 'application/manifest+json');
    }
    if (p === '/icon.svg') return res(app.icon_svg, 'image/svg+xml');
    if (p === '/icon-192.png') return res(b64bytes(app.i192), 'image/png');
    if (p === '/icon-512.png') return res(b64bytes(app.i512), 'image/png');
    if (p === '/apple-touch-icon.png' || p === '/apple-touch-icon-precomposed.png') return res(b64bytes(app.apple), 'image/png');
    const f = app.files && app.files[p];
    if (f) return res(b64bytes(f.b64), f.type, { 'Cache-Control': 'public, max-age=31536000, immutable' });
    return new Response('Not found', { status: 404 });
  }
};
