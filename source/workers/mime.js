/* Small email (MIME) reader for forwarded order emails: headers, encoded subjects, multipart, base64 and quoted-printable, common charsets. */
function decodeBytes(bytes, charset) {
  const cs = String(charset || 'utf-8').toLowerCase().replace(/^"|"$/g, '');
  try { return new TextDecoder(cs === 'us-ascii' ? 'utf-8' : cs, { fatal: false }).decode(bytes); }
  catch (e) { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return s; }   // unknown charset: read as Latin-1
}
const strBytes = s => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; };
function b64Bytes(s) { s = s.replace(/[^A-Za-z0-9+/]/g, ''); while (s.length % 4) s += '='; try { return strBytes(atob(s)); } catch (e) { return new Uint8Array(0); } }
function qpBytes(s, header) {
  if (header) s = s.replace(/_/g, ' ');
  s = s.replace(/=\r?\n/g, ''); const out = [];
  for (let i = 0; i < s.length; i++) { const c = s[i]; if (c === '=' && /^[0-9A-Fa-f]{2}$/.test(s.substr(i + 1, 2))) { out.push(parseInt(s.substr(i + 1, 2), 16)); i += 2; } else out.push(s.charCodeAt(i) & 255); }
  return new Uint8Array(out);
}
export function decodeWords(v) {   // =?utf-8?B?...?= and =?iso-8859-1?Q?...?=
  return String(v || '').replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (m, cs, enc, txt) => decodeBytes(enc.toUpperCase() === 'B' ? b64Bytes(txt) : qpBytes(txt, true), cs.replace(/\*.*$/, '')));
}
function splitHead(raw) {
  const m = raw.match(/\r?\n\r?\n/); const at = m ? m.index : raw.length;
  const head = raw.slice(0, at), body = m ? raw.slice(at + m[0].length) : '';
  const headers = []; for (const line of head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) { const i = line.indexOf(':'); if (i > 0) headers.push({ key: line.slice(0, i).trim().toLowerCase(), value: line.slice(i + 1).trim() }); }
  return { headers, body };
}
const hget = (hs, k) => { const h = hs.find(x => x.key === k); return h ? h.value : ''; };
function param(v, name) { const m = String(v).match(new RegExp('(?:^|;)\\s*' + name + '\\*?=\\s*("([^"]*)"|[^;\\s]*)', 'i')); if (!m) return ''; let p = m[2] !== undefined ? m[2] : m[1]; if (/^[\w-]+''/.test(p)) { try { p = decodeURIComponent(p.replace(/^[\w-]+''/, '')); } catch (e) {} } return p; }
function walk(raw, out, depth) {
  if (depth > 8) return;
  const { headers, body } = splitHead(raw);
  const ct = hget(headers, 'content-type') || 'text/plain', type = ct.split(';')[0].trim().toLowerCase();
  if (type.startsWith('multipart/')) {
    const b = param(ct, 'boundary'); if (!b) return;
    const parts = body.split(new RegExp('\\r?\\n?--' + b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:--)?[ \\t]*\\r?\\n?'));
    for (const p of parts.slice(1)) if (p.trim()) walk(p, out, depth + 1);
    return;
  }
  if (/attachment/i.test(hget(headers, 'content-disposition'))) return;
  if (type !== 'text/plain' && type !== 'text/html') return;
  const cte = hget(headers, 'content-transfer-encoding').toLowerCase();
  const bytes = cte === 'base64' ? b64Bytes(body) : cte === 'quoted-printable' ? qpBytes(body) : strBytes(body);
  const text = decodeBytes(bytes, param(ct, 'charset') || 'utf-8');
  if (type === 'text/plain' && !out.text) out.text = text; else if (type === 'text/html' && !out.html) out.html = text;
}
function addr(v) {
  v = decodeWords(v); const m = v.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>/);
  if (m) return { name: m[1].trim() || null, address: m[2].trim().toLowerCase() };
  const a = v.match(/[^\s<>"',;]+@[^\s<>"',;]+/); return { name: null, address: a ? a[0].toLowerCase() : '' };
}
export function parseEmail(bytes) {
  let raw = ''; const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < u.length; i += 0x8000) raw += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));   // keep raw bytes; parts are decoded with their own charset
  const { headers } = splitHead(raw); const out = { text: '', html: '' };
  walk(raw, out, 0);
  const fix = v => /[\x80-\xff]/.test(v) ? decodeBytes(strBytes(v), 'utf-8') : v;
  return { headers: headers.map(h => ({ key: h.key, value: decodeWords(fix(h.value)) })), subject: decodeWords(fix(hget(headers, 'subject'))), from: addr(fix(hget(headers, 'from'))), date: hget(headers, 'date') || null, messageId: hget(headers, 'message-id') || null, text: out.text, html: out.html };
}
