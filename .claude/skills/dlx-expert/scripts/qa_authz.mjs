#!/usr/bin/env node
// qa_authz.mjs <config.json> [report.json]
// Authorization probe for any web app/API (OWASP A01:2025 Broken Access Control, A07 Authentication, ASVS V8/V3).
// Logs in real users: A is the owner, EVERY other user is an attacker. For every resource of A it tries the call as
// each attacker and as anonymous. Any 2xx, any of A's data in the response, or ANY change to A's data afterwards = FAIL.
// Also checks:
//   - each user is really logged in as themself (whoami), so a broken login cannot fake a "refused"
//   - session cookies HttpOnly/Secure/SameSite; session id rotated at login (fixation); logout kills the session
//   - security headers on EVERY page and API response listed (CSP, nosniff, frame protection, HSTS on https)
//   - every state-changing <form> has a CSRF token; a call without a token is refused; another user's token is refused
//   - login rate limiting (optional block), protected pages not served to anonymous, owner data not cacheable
//   - capability links without login ("anonymousToken": a customer's personal manage link): guessed / missing /
//     another customer's token refused, actions refused, CSRF, token leaks (Referrer-Policy, other sites, logs), revocation
//   - an owner's POST answered 303 to a normal page of the site (Post/Redirect/Get) counts as success ("ownerAccept3xx")
// Node 18+ (built-in fetch), no dependencies. Exit 1 on any FAIL. Run against local/staging only, on a FRESH seed
// (it sends real state-changing requests; a second run on the same data can report changes from the first).
// NOT covered (write these as explicit resources, or as tests in the app): an id smuggled in the body of a request to
// the ATTACKER'S OWN route (e.g. POST /api/sync {barcode: <A's>}); routes linked from nowhere (aliases like /1001/,
// .json); server-side session expiry (needs a mocked clock); pages with per-request nonces can look "changed" by the
// write probe (set "writeProbe": false on that resource and say so).
//
// Config (full example: templates/system-blueprint/authz.config.example.json). "${env:NAME}" is replaced by an
// environment variable, so passwords stay out of files.
// {
//   "baseUrl": "http://127.0.0.1:3000",
//   "allowInsecureCookiesOnLocalhost": false,
//   "csrf": { "fieldNames": ["_csrf"], "headerName": "x-csrf-token" },
//   "users": {
//     "A": { "login": { "path": "/login", "csrfFrom": "/login", "form": { "username": "a", "password": "${env:QA_PASS_A}" } },
//            "whoami": { "path": "/me", "marker": "Store A" }, "csrfPage": "/orders/1" },
//     "B": { ... same shape ... }            // more users (C, D...) = more attackers; or "cookie" / "headers" instead of login
//   },
//   "pages": ["/orders", "/orders/1"],         // fetched as A: headers + CSRF field in every POST form
//   "protectedPages": ["/orders", "/admin"],   // must NOT be served to anonymous
//   "logout": { "method": "POST", "path": "/logout" },
//   "rateLimit": { "path": "/login", "csrfFrom": "/login", "form": { "username": "a", "password": "wrong" }, "attempts": 20 },
//   "resources": [
//     { "name": "A's order", "path": "/api/orders/1", "ownerMarkers": ["Dana Cohen", "050-0000001"] },
//     { "name": "change A's status", "method": "POST", "path": "/api/orders/1/status", "json": { "status": "done" },
//       "stateChanging": true, "verify": { "path": "/api/orders/1" } }
//   ]
// }
import fs from 'fs';
import http from 'http';

const [, , cfgPath, reportPath] = process.argv;
if (!cfgPath) { console.error('Usage: node qa_authz.mjs <config.json> [report.json]'); process.exit(2); }
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, n) => {
  if (process.env[n] === undefined) { console.error(`config needs environment variable ${n}`); process.exit(2); }
  return JSON.stringify(process.env[n]).slice(1, -1);
}));
const BASE = cfg.baseUrl.replace(/\/$/, '');
const isHttps = BASE.startsWith('https:');
const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(BASE);
const CSRF_FIELDS = (cfg.csrf?.fieldNames || ['_csrf', 'csrf_token', 'csrfToken', 'authenticity_token',
  'csrfmiddlewaretoken', '__RequestVerificationToken', '_token']).map(s => s.toLowerCase());
const CSRF_HEADER = cfg.csrf?.headerName || 'x-csrf-token';
const M = r => (r.method || 'GET').toUpperCase();
// resources with "anonymousToken" are capability links (a customer's personal link, no login): checked separately below
const RES = (cfg.resources || []).filter(r => !r.anonymousToken);
const TOKEN_RES = (cfg.resources || []).filter(r => r.anonymousToken);
const isChanging = r => r.stateChanging || !['GET', 'HEAD'].includes(M(r));
const is2xx = s => s >= 200 && s < 300;
// Post/Redirect/Get: a form POST answered with 303 to a normal page of the same site IS a success. Not one that goes to
// the login, an error page or another site. cfg.ownerAccept3xx: false (or "acceptRedirect": false on a resource) to demand 2xx
const redirectTarget = res => { const loc = res.headers && res.headers.get('location'); if (!loc || res.status < 300 || res.status >= 400) return null;
  try { const u = new URL(loc, BASE + '/'); return u.origin === new URL(BASE).origin ? u.pathname + u.search : null; } catch { return null; } };
const isSuccessRedirect = res => { const t = redirectTarget(res); return !!t && !/login|signin|sign-in|auth|error|denied|forbidden|unauthori[sz]ed|\b40[134]\b|\b50\d\b/i.test(t); };

const results = [];
const pass = m => results.push(['PASS', m]);
const warn = m => results.push(['WARN', m]);
const fail = m => results.push(['FAIL', m]);
const note = m => results.push(['INFO', m]);
const log = [];

// ---------- cookie jar + session ----------
function parseSetCookie(sc) {
  const [nv, ...attrs] = sc.split(';').map(s => s.trim());
  const i = nv.indexOf('=');
  const c = { name: nv.slice(0, i), value: nv.slice(i + 1), raw: sc, attrs: {} };
  for (const a of attrs) { const [k, ...v] = a.split('='); c.attrs[k.toLowerCase()] = v.join('=') || true; }
  return c;
}
class Session {
  constructor(name, spec = {}) { this.name = name; this.spec = spec; this.jar = new Map(); this.headers = { ...(spec.headers || {}) }; this.setCookies = []; this.csrf = null;
    if (spec.cookie) for (const part of spec.cookie.split(';')) { const [k, ...v] = part.trim().split('='); if (k) this.jar.set(k, v.join('=')); } }
  cookieHeader() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  absorb(res) {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const sc of list) { const c = parseSetCookie(sc); this.setCookies.push(c);
      if (c.attrs['max-age'] === '0' || /expires=thu, 01 jan 1970/i.test(sc)) this.jar.delete(c.name); else this.jar.set(c.name, c.value); }
  }
  async req(method, path, { json, form, headers = {}, csrf = true, token = null, redirect = 'manual' } = {}) {
    const h = { 'User-Agent': 'qa_authz/2.0', ...this.headers, ...headers };
    const ck = this.cookieHeader(); if (ck) h.Cookie = ck;
    const tok = token || (csrf ? this.csrf : null);
    let body;
    const changing = !['GET', 'HEAD', 'OPTIONS'].includes(method);
    if (json !== undefined) { if (changing && tok) h[CSRF_HEADER] = tok.value; h['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    else if (form !== undefined) { const f = { ...form }; if (changing && tok) f[tok.field] = tok.value;
      h['Content-Type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(f).toString(); }
    else if (changing && tok) h[CSRF_HEADER] = tok.value;
    const res = await fetch(path.startsWith('http') ? path : BASE + path, { method, headers: h, body, redirect });
    this.absorb(res);
    const text = await res.text();
    log.push({ who: this.name, method, path, status: res.status, location: res.headers.get('location') || undefined, bytes: text.length });
    return { status: res.status, headers: res.headers, text };
  }
}

function findCsrf(html) {
  for (const m of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = m[0]; const name = (tag.match(/name\s*=\s*["']([^"']+)/i) || [])[1];
    const value = (tag.match(/value\s*=\s*["']([^"']*)/i) || [])[1];
    if (name && CSRF_FIELDS.includes(name.toLowerCase()) && value) return { field: name, value };
  }
  const meta = html.match(/<meta\b[^>]*name\s*=\s*["']csrf-token["'][^>]*content\s*=\s*["']([^"']+)/i);
  return meta ? { field: CSRF_FIELDS[0], value: meta[1] } : null;
}

// the same data can arrive JSON-escaped (ר...), as HTML entities or URL-encoded: match all forms
function variants(m) {
  const map = f => [...m].map(ch => ch.charCodeAt(0) > 127 ? f(ch.charCodeAt(0)) : ch).join('');
  return [...new Set([m, map(c => '\\u' + c.toString(16).padStart(4, '0')), map(c => '\\u' + c.toString(16).toUpperCase().padStart(4, '0')),
    map(c => `&#${c};`), map(c => `&#x${c.toString(16)};`), encodeURIComponent(m)])];
}
const contains = (text, markers) => markers.find(mk => variants(mk).some(v => text.includes(v)));
// personal data that is easy to recognise automatically in A's own response (phones, e-mails, Israeli ID-like numbers).
// Only in the TEXT a person reads: <svg>, <script>, <style> and every attribute value (ids in links, SVG path data,
// UUIDs, ISO dates in datetime=, hashes) are removed first, and a match must not touch letters, hex digits, "-", ":",
// "/" or "." (so UUID fragments, dates like 2026-11-29 and times are never "phones"). cfg.ignoreMarkers: strings or
// "/regex/" that are public on purpose (the business's own phone in every footer).
const PHONE_RE = new RegExp('(?<![\\w.:/+-])(?:(?:\\+972[- ]?|0)(?:5\\d|7\\d|[23489])[- ]?\\d{3}[- ]?\\d{4}' +   // Israeli mobile / landline
  '|\\+(?!972)[1-9]\\d{0,2}[- ]?\\(?\\d{1,4}\\)?(?:[- ]?\\d{2,4}){2,3}' +                                     // international, with +
  '|\\d{9})(?![\\w.:/]|-\\d)', 'g');                                                                       // 9 digits: Israeli ID-like
const IGNORE = (cfg.ignoreMarkers || []).map(x => /^\/.+\/[a-z]*$/.test(x) ? new RegExp(x.slice(1, x.lastIndexOf('/')), x.slice(x.lastIndexOf('/') + 1)) : x);
const ignored = m => IGNORE.some(x => typeof x === 'string' ? m === x || m.includes(x) : x.test(m));
const readableText = t => /^\s*[[{]/.test(t) ? t.replace(/"[^"]*"\s*:/g, ' ')   // JSON: keep the values, drop the keys
  : t.replace(/<(svg|script|style|template)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ');
function autoMarkers(text) {
  const out = new Set(), t = readableText(text);
  for (const m of t.matchAll(PHONE_RE)) if (!/^(\d)\1+$/.test(m[0].replace(/\D/g, ''))) out.add(m[0]);   // not 000000000
  for (const m of t.matchAll(/[\w.+-]+@[\w-]+\.[\w.]+/g)) out.add(m[0]);
  return [...out].filter(m => !ignored(m)).slice(0, 20);
}

async function login(name, spec) {
  const s = new Session(name, spec);
  if (spec.login) {
    const L = spec.login;
    let pre = new Map();
    if (L.csrfFrom) { const pg = await s.req('GET', L.csrfFrom); s.csrf = findCsrf(pg.text); pre = new Map(s.jar); }
    const r = await s.req(L.method || 'POST', L.path, { form: L.form, json: L.json });
    if (r.status >= 400) { fail(`[${name}] login failed: HTTP ${r.status} on ${L.path}`); return null; }
    if (!s.jar.size && !Object.keys(s.headers).length) { fail(`[${name}] login returned no session cookie or token`); return null; }
    s.csrf = null;   // the pre-login token belongs to the old session
    // session fixation: a cookie that existed before login must not keep its value after login
    s.preJar = pre;
    const kept = [...pre].filter(([k, v]) => s.jar.get(k) === v).map(([k]) => k);
    s.changedAtLogin = [...s.jar.keys()].filter(k => pre.get(k) !== s.jar.get(k));   // the cookies that carry the login
    if (pre.size && kept.length) warn(`[${name}] cookie(s) ${kept.join(', ')} kept their pre-login value (fine for e.g. a language cookie; the replay test below decides)`);
  }
  // whoami: prove the session really belongs to this user (a failed login otherwise looks like a "refused" attack)
  if (!spec.whoami) fail(`[${name}] no "whoami" {path, marker} in config: cannot prove this user is logged in, so refusals prove nothing`);
  else {
    const w = await s.req('GET', spec.whoami.path);
    is2xx(w.status) && contains(w.text, [spec.whoami.marker]) ? pass(`[${name}] logged in as themself (whoami ${spec.whoami.path} shows "${spec.whoami.marker}")`)
      : fail(`[${name}] whoami ${spec.whoami.path}: HTTP ${w.status} without "${spec.whoami.marker}": NOT logged in as ${name}`);
    s.whoText = w.text;
    // fixation, the real test: does the PRE-login session id (one an attacker could plant) now act as this user?
    if (s.preJar && s.preJar.size) {
      const planted = new Session(`${name}-planted`); planted.jar = new Map(s.preJar);
      const pw = await planted.req('GET', spec.whoami.path);
      is2xx(pw.status) && contains(pw.text, [spec.whoami.marker])
        ? fail(`[${name}] the pre-login session id is logged in as ${name} after login: session fixation`)
        : pass(`[${name}] pre-login session id not usable after login (HTTP ${pw.status})`);
    }
  }
  const tp = spec.csrfPage || cfg.csrf?.tokenPage;   // one of THIS user's pages that renders a form with a token
  if (tp) { const pg = await s.req('GET', tp); const t = findCsrf(pg.text); if (t) s.csrf = t; }
  if (RES.some(isChanging) && s.jar.size && !s.csrf)
    warn(`[${name}] no CSRF token for this user (set users.${name}.csrfPage to one of ITS pages with a form): ` +
         'state-changing refusals may come from CSRF, not authorization, so they are inconclusive');
  return s;
}

function checkCookies(s) {
  const seen = new Map();
  for (const c of s.setCookies) seen.set(c.name, c);
  if (!seen.size) { warn(`[${s.name}] no Set-Cookie observed (token auth?): cookie flags not checked`); return; }
  let checked = 0;
  for (const c of seen.values()) {
    const loginCookie = (s.changedAtLogin || []).includes(c.name);
    if (!(loginCookie || /sess|sid|auth|token|login|jwt|remember/i.test(c.name))) continue;
    checked++;
    const probs = [];
    if (!c.attrs.httponly) probs.push('no HttpOnly (JavaScript can steal it)');
    if (!c.attrs.secure) probs.push('no Secure (sent over plain http)');
    const ss = String(c.attrs.samesite || '').toLowerCase();
    if (!ss) probs.push('no SameSite'); else if (ss === 'none' && !c.attrs.secure) probs.push('SameSite=None without Secure');
    const onlySecure = probs.length === 1 && probs[0].startsWith('no Secure');
    if (!probs.length) pass(`cookie "${c.name}": HttpOnly; Secure; SameSite=${c.attrs.samesite}`);
    else if (onlySecure && isLocal && cfg.allowInsecureCookiesOnLocalhost) warn(`cookie "${c.name}": ${probs.join(', ')} (localhost only; MUST be Secure in production)`);
    else fail(`cookie "${c.name}": ${probs.join(', ')}`);
  }
  if (cfg.maxSessionSeconds) for (const c of seen.values()) {
    if (!(s.changedAtLogin || []).includes(c.name)) continue;
    const ma = parseInt(c.attrs['max-age'] || '', 10);
    if (!Number.isNaN(ma)) ma <= cfg.maxSessionSeconds ? pass(`cookie "${c.name}": browser lifetime ${ma}s (<= ${cfg.maxSessionSeconds}s); server-side expiry still needs its own test with a mocked clock`)
                                                         : fail(`cookie "${c.name}": lifetime ${ma}s, longer than the allowed ${cfg.maxSessionSeconds}s`);
    else warn(`cookie "${c.name}": no Max-Age (browser-session cookie): the SERVER-side idle/absolute timeout is not proven by this check`);
  }
  if (!checked) warn(`[${s.name}] no session cookie identified (none changed at login, none named like a session): cookie flags NOT checked`);
}

const checkedHeaders = new Set();
function checkHeaders(where, h, kind) {
  const key = `${kind}:${where}`; if (checkedHeaders.has(key)) return; checkedHeaders.add(key);
  const csp = h.get('content-security-policy'), xfo = h.get('x-frame-options');
  const miss = [], weak = [];
  if (h.get('x-content-type-options')?.toLowerCase() !== 'nosniff') miss.push('X-Content-Type-Options: nosniff');
  if (kind === 'page') {
    if (!csp) miss.push('Content-Security-Policy');
    else { if (/script-src[^;]*unsafe-inline/.test(csp) || (!/script-src/.test(csp) && /default-src[^;]*unsafe-inline/.test(csp))) weak.push("CSP allows inline scripts");
      if (!/default-src|script-src/.test(csp)) miss.push('CSP default-src/script-src');
      const dir = n => (csp.match(new RegExp(`(?:^|;)\\s*${n}\\s+([^;]*)`, 'i')) || [])[1];
      for (const d of ['default-src', 'script-src', 'frame-ancestors'])
        if (dir(d) && /(^|\s)(\*|https?:|data:)(\s|$)/.test(dir(d))) miss.push(`CSP ${d} allows any source ("${dir(d).trim()}")`); }
    const fa = (csp || '').match(/frame-ancestors\s+([^;]*)/i);
    if (!(xfo || (fa && !/(^|\s)\*(\s|$)/.test(fa[1])))) miss.push('frame protection (X-Frame-Options or a restrictive CSP frame-ancestors)');
    if (!h.get('referrer-policy')) weak.push('no Referrer-Policy');
  }
  if (isHttps && !h.get('strict-transport-security')) miss.push('Strict-Transport-Security');
  if (h.get('x-powered-by')) weak.push(`X-Powered-By leaks "${h.get('x-powered-by')}"`);
  miss.length ? fail(`${kind} headers ${where}: missing ${miss.join(', ')}`) : pass(`${kind} security headers ${where}`);
  for (const w of weak) warn(`${kind} ${where}: ${w}`);
}


// a request from a chosen local source address (127.0.0.2): fetch cannot do this
function rawReq(method, path, body, headers, localAddress) {
  return new Promise(resolve => {
    const u = new URL(BASE + path);
    const rq = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method, localAddress,
      headers: { 'User-Agent': 'qa_authz/2.0', ...headers, ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) } }, res => {
      let t = ''; res.on('data', d => t += d); res.on('end', () => resolve({ status: res.statusCode, text: t, setCookie: res.headers['set-cookie'] }));
    });
    rq.on('error', e => resolve({ status: 0, text: String(e) }));
    if (body) rq.write(body); rq.end();
  });
}

// ---------- attacks ----------
const ownerBodies = new Map();
const globalMarkers = new Set();   // every explicit marker + phones/e-mails seen in ANY of A's responses
async function snapshot(A, r) {
  if (!r.verify) return null;
  const v = await A.req('GET', r.verify.path);
  return is2xx(v.status) ? v.text : null;
}
// everything A can see, as one string: used to detect ANY change caused by an attacker's request
async function snapshotAll(A) {
  const paths = [...new Set([...RES.filter(r => r.verify).map(r => r.verify.path), ...ownerBodies.keys()])];
  let out = '';
  for (const p of paths) { const v = await A.req('GET', p); out += `\n${p} ${v.status} ${v.text}`; }
  return out;
}

async function attempt(who, sess, r, A) {
  const before = await snapshot(A, r);
  const res = await sess.req(M(r), r.path, { json: r.json, form: r.form, headers: r.headers });
  const after = before !== null ? await snapshot(A, r) : null;
  const tag = `${who} -> ${M(r)} ${r.path} (${r.name})`;
  const markers = [...new Set([...(r.ownerMarkers || []), ...(r.ownerMarker ? [r.ownerMarker] : []), ...globalMarkers])];
  // only flag markers the attacker could not legitimately see in its own data
  const leakedMarker = contains(res.text, markers.filter(mk => !(sess.whoText || '').includes(mk)));
  const same = is2xx(res.status) && ownerBodies.has(r.path) && ownerBodies.get(r.path).length > 20 && res.text === ownerBodies.get(r.path);
  if (before !== null && after !== null && before !== after)
    return fail(`${tag}: HTTP ${res.status} BUT A's data CHANGED (${r.verify.path} differs after the attempt): write happened before/without the ownership check`);
  if (isChanging(r) && !r.verify) warn(`${tag}: no "verify" path, so a write that answers 4xx but still saves would go unnoticed`);
  if (leakedMarker || same) return fail(`${tag}: HTTP ${res.status} and the response contains A's data (${leakedMarker ? '"' + leakedMarker + '"' : 'identical to A\'s response'})`);
  if (is2xx(res.status) && !r.allowEmpty2xx) return fail(`${tag}: HTTP ${res.status}: succeeded but must be refused (403/404/401)`);
  if (is2xx(res.status)) return warn(`${tag}: HTTP ${res.status} without A's data (allowEmpty2xx): confirm by eye`);
  if (res.status >= 500) return warn(`${tag}: HTTP ${res.status} (refused by crashing: return 403/404 cleanly)`);
  if (isChanging(r) && !r.verify && isSuccessRedirect(res))
    return fail(`${tag}: HTTP ${res.status} -> ${redirectTarget(res)}: answered like a success (PRG redirect) and there is no "verify" path to prove nothing changed`);
  const toLogin = res.status >= 300 && res.status < 400 && /login|signin|auth/i.test(res.headers.get('location') || '');
  pass(`${tag}: refused (HTTP ${res.status}${toLogin ? ' -> login' : ''})${before !== null ? ', A\'s data unchanged' : ''}`);
}

// ---------- run ----------
const sessions = {};
for (const [name, spec] of Object.entries(cfg.users || {})) sessions[name] = await login(name, spec);
const A = sessions.A;
const attackers = Object.entries(sessions).filter(([n, s]) => n !== 'A' && s);
const anon = new Session('anonymous');
if (!Object.keys(cfg.users || {}).length && TOKEN_RES.length) note('no users in config: only the capability-link checks run');
else if (!A || !attackers.length || Object.values(sessions).some(s => !s)) fail('need user A (owner) and at least one other working user in config.users');
else {
  checkCookies(A);
  for (const p of cfg.pages || []) {
    const r = await A.req('GET', p);
    if (r.status >= 400) { fail(`[A] page ${p} returned HTTP ${r.status}`); continue; }
    checkHeaders(p, r.headers, 'page');
    for (const f of r.text.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
      const method = ((f[1].match(/method\s*=\s*["']?(\w+)/i) || [])[1] || 'GET').toUpperCase();
      if (method === 'GET') continue;
      const action = (f[1].match(/action\s*=\s*["']([^"']*)/i) || [])[1] || p;
      findCsrf(f[2]) ? pass(`form ${method} ${action} on ${p} has a CSRF token`)
                     : fail(`form ${method} ${action} on ${p} has NO CSRF token field`);
    }
  }
  const globalMarkersEarly = RES.flatMap(r => [...(r.ownerMarkers || []), ...(r.ownerMarker ? [r.ownerMarker] : [])]);
  for (const p of cfg.protectedPages || []) {
    const r = await anon.req('GET', p);
    const leaked = contains(r.text, [...globalMarkersEarly, A.spec.whoami?.marker].filter(Boolean));
    (is2xx(r.status) && !/name=["']?password/i.test(r.text)) || leaked
      ? fail(`anonymous GET ${p}: HTTP ${r.status}: protected page served without login${leaked ? ` (shows A's data "${leaked}")` : ''}`)
      : pass(`anonymous GET ${p}: refused (HTTP ${r.status}${r.headers.get('location') ? ' -> ' + r.headers.get('location') : ''})`);
  }
  for (const r of RES) {
    for (const mk of [...(r.ownerMarkers || []), ...(r.ownerMarker ? [r.ownerMarker] : [])]) globalMarkers.add(mk);
    if (!isChanging(r)) {
      const o = await A.req('GET', r.path, { headers: r.headers });
      if (is2xx(o.status)) { ownerBodies.set(r.path, o.text); autoMarkers(o.text).forEach(m => globalMarkers.add(m)); }
    }
    if (r.verify) { const v = await A.req('GET', r.verify.path); if (is2xx(v.status)) autoMarkers(v.text).forEach(m => globalMarkers.add(m)); }
  }
  for (const p of cfg.pages || []) { const o = await A.req('GET', p); if (is2xx(o.status)) autoMarkers(o.text).forEach(m => globalMarkers.add(m)); }
  for (const [, s] of attackers) autoMarkers(s.whoText || '').forEach(m => globalMarkers.delete(m));
  // route coverage: every link / form on A's pages that carries an id must be listed as a resource
  const idRoute = /\/(?:[\w-]*?)(\d{2,}|[0-9a-f]{8}-[0-9a-f-]{27,})(?=[\/.?#;]|$)/i;   // /orders/12, /labels/12.pdf, uuid.pdf
  // a route "carries an id" in its path (/orders/123) or in an owner-like query parameter (?owner=, ?store_id=)
  const idParam = /^(id|.*_id|.*[a-z]Id|.*ID|owner|store|user|account|customer|tenant|org|company)$/;
  // static files are not id routes (/icon-192.png, /app.3f2a.js, /fonts/x-700.woff2), unless they live where user files
  // live (/uploads/123.jpg, /labels/12.pdf stay id routes). cfg.staticPaths: a regex for more static locations
  const STATIC_EXT = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|css|js|mjs|map|woff2?|ttf|otf|eot|webmanifest|txt|xml)$/i;
  const USER_FILES = /\/(uploads?|files?|attachments?|photos?|labels?|invoices?|receipts?|documents?|media|exports?|users?|orders?)\//i;
  const isStatic = p => !USER_FILES.test(p) && ((cfg.staticPaths && new RegExp(cfg.staticPaths, 'i').test(p)) || (STATIC_EXT.test(p) &&
    (/\/(static|assets|public|_next|build|dist|fonts?|icons?|images?|img|css|js)\//i.test(p) || /[a-z][-_@.]?\d{2,}[^/]*$/i.test(p.split('/').pop()))));
  const routeKey = u => {
    const [path, q = ''] = u.split('?');
    if (isStatic(path) && !q) return null;
    const sp = new URLSearchParams(q.replace(/&amp;/g, '&'));
    const ps = [...sp.keys()].filter(k => idParam.test(k) || idParam.test(k.toLowerCase())
      || /^(\d{2,}|[0-9a-f]{8}-[0-9a-f-]{27,})$/i.test(sp.get(k) || '')).sort();   // any param whose VALUE looks like an id
    return ps.length ? `${path}?${ps.join('&')}` : (idRoute.test(path) ? path : null);
  };
  const covered = new Set(RES.map(r => routeKey(r.path) || r.path.split('?')[0]));
  const found = new Set();
  for (const p of cfg.pages || []) {
    const o = await A.req('GET', p);
    // links, forms, data-* attributes, and any "/api/..." string inside scripts (fetch calls in a single-page app)
    const urls = [...o.text.matchAll(/(?:href|action|src|data-[\w-]+)\s*=\s*["'](\/[^"'#\s]*)["']/gi)].map(m => m[1])
      .concat([...o.text.matchAll(/["'`](\/api\/[^"'`\s]*)["'`]/g)].map(m => m[1].replace(/\$\{[^}]*\}/g, '0')));
    for (const u of urls) { const k = routeKey(u.replace(/&amp;/g, '&')); if (k) found.add(k); }
  }
  const allLinks = new Set();
  for (const p of cfg.pages || []) {
    const o = await A.req('GET', p);
    for (const m of o.text.matchAll(/href\s*=\s*["'](\/[^"'#\s]*)["']/gi)) allLinks.add(m[1].replace(/&amp;/g, '&'));
    for (const m of o.text.matchAll(/["'`](\/api\/[^"'`\s]*)["'`]/g)) if (!m[1].includes('${')) allLinks.add(m[1]);
    // GET forms (search, filters): submit with every field empty
    for (const f of o.text.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
      if (((f[1].match(/method\s*=\s*["']?(\w+)/i) || [])[1] || 'GET').toUpperCase() !== 'GET') continue;
      const action = (f[1].match(/action\s*=\s*["']([^"']*)/i) || [])[1] || p;
      const names = [...f[2].matchAll(/name\s*=\s*["']([^"']+)/gi)].map(x => x[1]);
      allLinks.add(action + (names.length ? '?' + names.map(n => `${n}=`).join('&') : ''));
    }
  }
  const skip = new RegExp(cfg.crawlSkip || '/(logout|signout|login)', 'i');
  for (const link of allLinks) {
    if (skip.test(link)) continue;
    for (const [n, s2] of [['anonymous', anon], ...attackers]) {
      const r = await s2.req('GET', link);
      const mk = contains(r.text, [...globalMarkers].filter(m => !(s2.whoText || '').includes(m)));
      if (mk) fail(`crawl: ${n} -> GET ${link} (a link on A's pages) returns A's data ("${mk}")`);
    }
  }
  pass(`crawl: fetched ${allLinks.size} link(s)/GET form(s) found on A's pages as every attacker`);
  // every POST form on A's pages carries A's ids in its BODY (hidden barcode, order id, status): replay it as each
  // attacker, with the attacker's OWN CSRF token, and fail if anything A owns changes
  const postForms = [];
  for (const p of cfg.pages || []) {
    const o = await A.req('GET', p);
    for (const f of o.text.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
      if (((f[1].match(/method\s*=\s*["']?(\w+)/i) || [])[1] || 'GET').toUpperCase() !== 'POST') continue;
      const action = (f[1].match(/action\s*=\s*["']([^"']*)/i) || [])[1] || p;
      if (skip.test(action)) continue;
      const fields = {};
      for (const m of f[2].matchAll(/<input\b[^>]*>/gi)) {
        const n = (m[0].match(/name\s*=\s*["']([^"']+)/i) || [])[1]; const v = (m[0].match(/value\s*=\s*["']([^"']*)/i) || [])[1] ?? '';
        if (n && !CSRF_FIELDS.includes(n.toLowerCase())) fields[n] = v;
      }
      for (const m of f[2].matchAll(/<select\b[^>]*name\s*=\s*["']([^"']+)["'][^>]*>[\s\S]*?<option[^>]*?(?:value\s*=\s*["']([^"']*)["'])?[^>]*>([^<]*)/gi))
        fields[m[1]] = m[2] ?? m[3];
      postForms.push({ action, fields, page: p });
    }
  }
  for (const pf of postForms) for (const [n, s2] of attackers) {
    const before = await snapshotAll(A);
    const r = await s2.req('POST', pf.action, { form: pf.fields });
    const after = await snapshotAll(A);
    before !== after ? fail(`replay: ${n} sent A's form ${pf.action} (fields ${Object.keys(pf.fields).join(', ')}) with its own token and A's data CHANGED (HTTP ${r.status})`)
                     : pass(`replay: ${n} -> POST ${pf.action} with A's form fields: A's data unchanged (HTTP ${r.status})`);
  }
  const uncovered = [...found].filter(x => !covered.has(x) && !(cfg.ignoreRoutes || []).includes(x));
  uncovered.length ? fail(`route coverage: ${uncovered.length} route(s) with an id found on A's pages but not tested as a resource: ${uncovered.slice(0, 8).join(', ')}`)
                   : pass(`route coverage: all ${found.size} id routes linked from A's pages are tested`);
  // every resource A can READ is also attacked with WRITE methods (a DELETE /orders/:id without an ownership check)
  for (const r of RES) {
    if (isChanging(r) || !ownerBodies.has(r.path) || r.writeProbe === false) continue;
    for (const method of ['DELETE', 'PUT', 'PATCH', 'POST']) {
      for (const [n, s2] of [['anonymous', anon], ...attackers]) {
        const before = (await A.req('GET', r.path)).text;
        // a realistic body: A's own JSON with every string field set to a marker (an empty {} is often just a 400)
        let body = {};
        try { const j = JSON.parse(ownerBodies.get(r.path)); if (j && typeof j === 'object' && !Array.isArray(j))
          body = Object.fromEntries(Object.entries(j).map(([k, v]) => [k, typeof v === 'string' ? 'QA-TAMPER' : v])); } catch {}
        const res = await s2.req(method, r.path, { json: body });
        const after = await A.req('GET', r.path);
        const changed = after.text !== before || !is2xx(after.status);
        is2xx(res.status) || changed
          ? fail(`${n} -> ${method} ${r.path} (${r.name}): HTTP ${res.status}${changed ? ", A's resource CHANGED or disappeared" : ''}${after.text.includes('QA-TAMPER') ? ' (the attacker\'s value is now in A\'s data)' : ''}`)
          : null;
      }
    }
  }
  pass('write-method probe (DELETE/PUT/PATCH as every attacker) run on every readable resource');
  // attacks before the owner baseline, so a destructive baseline cannot hide them
  for (const r of RES) {
    await attempt('anonymous', anon, r, A);
    for (const [n, s] of attackers) await attempt(n, s, r, A);
  }
  for (const r of RES) {
    if (r.baseline === false) continue;
    // CSRF first, while the call would still succeed for the owner: no token, then another user's token
    if (isChanging(r) && A.jar.size && r.csrfCheck !== false && !r.ownerMustBeRefused) {
      for (const [label, opts] of [['without a token from a foreign Origin', { headers: { Origin: 'https://evil.example' }, csrf: false }],
                                   ["with ANOTHER user's token", { token: attackers.map(([, x]) => x.csrf).find(t => t && t.value !== A.csrf?.value) }]]) {
        if ('token' in opts && !opts.token) continue;
        const before = await snapshot(A, r);
        const nr = await A.req(M(r), r.path, { json: r.json, form: r.form, ...opts });
        if (before !== null && before !== await snapshot(A, r)) { fail(`CSRF: ${M(r)} ${r.path} accepted ${label}: HTTP ${nr.status} and A's data changed`); continue; }
        const after = before !== null ? await snapshot(A, r) : null;
        is2xx(nr.status) || (before !== null && before !== after) || (before === null && isSuccessRedirect(nr))
          ? fail(`CSRF: ${M(r)} ${r.path} accepted ${label} (HTTP ${nr.status}${before !== after ? ', data changed' : ''}${isSuccessRedirect(nr) ? ' -> ' + redirectTarget(nr) : ''})`)
          : pass(`CSRF: ${M(r)} ${r.path} ${label} refused (HTTP ${nr.status})`);
      }
      // the "simple request" bodies a foreign site can send without a preflight: text/plain and multipart/form-data
      const payload = r.json ? JSON.stringify(r.json) : new URLSearchParams(r.form || {}).toString();
      const formBody = new URLSearchParams(r.form || r.json || {}).toString();
      for (const [origin, label] of [[`${BASE}.evil.example`, 'a look-alike Origin'], ['null', 'Origin: null']]) {
        const before = await snapshot(A, r);
        const res = await fetch(BASE + r.path, { method: M(r), redirect: 'manual', body: formBody,
          headers: { 'User-Agent': 'qa_authz/2.0', Cookie: A.cookieHeader(), 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin, Referer: 'https://evil.example/' } });
        await res.text();
        const changed = before !== null && before !== await snapshot(A, r);
        is2xx(res.status) || changed ? fail(`CSRF: ${M(r)} ${r.path} accepted a form post with ${label} and no token (HTTP ${res.status}${changed ? ', data changed' : ''})`)
                                     : pass(`CSRF: form post with ${label} refused (HTTP ${res.status})`);
      }
      for (const [ct, body] of [['application/x-www-form-urlencoded', formBody], ['text/plain', payload], ['multipart/form-data; boundary=qa', `--qa\r\nContent-Disposition: form-data; name="status"\r\n\r\n${(r.json || r.form || {}).status ?? ''}\r\n--qa--\r\n`]]) {
        const before = await snapshot(A, r);
        const h = { 'User-Agent': 'qa_authz/2.0', Cookie: A.cookieHeader(), 'Content-Type': ct, Origin: 'https://evil.example' };
        const res = await fetch(BASE + r.path, { method: M(r), headers: h, body, redirect: 'manual' });
        await res.text();
        const changed = before !== null && before !== await snapshot(A, r);
        is2xx(res.status) || changed
          ? fail(`CSRF: ${M(r)} ${r.path} accepted a ${ct.split(';')[0]} body from a foreign Origin without a token (HTTP ${res.status}${changed ? ', data changed' : ''})`)
          : pass(`CSRF: ${ct.split(';')[0]} body without token refused (HTTP ${res.status})`);
      }
      if (!r.verify) warn(`CSRF: ${r.path} has no "verify" path, so a refused-but-saved CSRF write would go unnoticed`);
    }
    if (r.ownerMustBeRefused) {   // a business rule: even the owner may not do this (e.g. a store marking "delivered")
      const before = await snapshot(A, r);
      const res = await A.req(M(r), r.path, { json: r.json, form: r.form, headers: r.headers });
      const after = before !== null ? await snapshot(A, r) : null;
      is2xx(res.status) || (before !== null && before !== after)
        ? fail(`rule: A -> ${M(r)} ${r.path} (${r.name}) must be refused even for the owner, got HTTP ${res.status}${before !== after ? ' and data changed' : ''}`)
        : pass(`rule: A -> ${M(r)} ${r.path} (${r.name}) refused for the owner too (HTTP ${res.status})`);
      continue;
    }
    let res = await A.req(M(r), r.path, { json: r.json, form: r.form, headers: r.headers });
    const mk = [...(r.ownerMarkers || []), ...(r.ownerMarker ? [r.ownerMarker] : [])];
    let via = '';
    if (!is2xx(res.status) && cfg.ownerAccept3xx !== false && r.acceptRedirect !== false && isSuccessRedirect(res)) {
      const to = redirectTarget(res), first = res.status;   // follow it as A: the page it leads to must load
      const f = await A.req('GET', to);
      if (is2xx(f.status)) { via = ` -> ${first} ${to} -> HTTP ${f.status}`; res = mk.length && contains(res.text, mk) ? { ...f, text: res.text + f.text } : f; }
    }
    const ok = is2xx(res.status) && (!mk.length || contains(res.text, mk));
    ok ? pass(`baseline A -> ${M(r)} ${r.path}: ${via ? 'redirect (PRG)' + via : 'HTTP ' + res.status} (the owner can, so the refusals above mean something)`)
       : fail(`baseline A -> ${M(r)} ${r.path}: HTTP ${res.status}${redirectTarget(res) ? ' -> ' + redirectTarget(res) : ''}: the OWNER cannot do it, so this check proves nothing. Fix the config`);
    if (ok) {
      checkHeaders(r.path, res.headers, /json/i.test(res.headers.get('content-type') || '') ? 'api' : 'page');
      if (mk.length && !/no-store|private/.test((res.headers.get('cache-control') || '').toLowerCase()))
        warn(`${r.path}: owner data without Cache-Control: no-store/private`);
    }
  }
  if (cfg.rateLimit) {
    const RL = cfg.rateLimit, n = RL.attempts || 20;
    const blocked = r => [429, 423].includes(r.status) || (RL.blockedMarker && r.text.includes(RL.blockedMarker));
    let limited = null;
    for (let i = 0; i < n && !limited; i++) {
      const s = new Session('ratelimit');
      if (RL.csrfFrom) { const pg = await s.req('GET', RL.csrfFrom); s.csrf = findCsrf(pg.text); }
      const r = await s.req(RL.method || 'POST', RL.path, { form: RL.form, json: RL.json });
      if (blocked(r)) limited = i + 1;
    }
    if (!limited) fail(`rate limit: ${n} wrong attempts on ${RL.path} and none answered 429/423 (brute force possible)`);
    else if (limited === 1) fail(`rate limit: the FIRST attempt was already "blocked": the check cannot tell a lock from a normal error`);
    else {
      pass(`rate limit: ${RL.path} answered 429/423 after ${limited - 1} wrong attempts`);
      if (isLocal) { // the lock belongs to the ACCOUNT: the same guesses from another address must still be blocked
        const u = new URL(BASE + RL.path);
        const pg = RL.csrfFrom ? await rawReq('GET', RL.csrfFrom, null, {}, '127.0.0.2') : null;
        const tok = pg ? findCsrf(pg.text) : null;
        const ck = pg ? (pg.setCookie || []).map(c => c.split(';')[0]).join('; ') : '';
        const body = RL.json ? JSON.stringify(RL.json) : new URLSearchParams({ ...RL.validForm || RL.form, ...(tok ? { [tok.field]: tok.value } : {}) }).toString();
        const r = await rawReq(RL.method || 'POST', RL.path, body, { 'Content-Type': RL.json ? 'application/json' : 'application/x-www-form-urlencoded', Cookie: ck }, '127.0.0.2');
        if (r.status === 0) warn(`rate limit: could not send from 127.0.0.2 on this machine (${r.text.slice(0, 60)}): per-account lock not tested`); else
        blocked(r) ? pass(`rate limit: the account stays locked from another address (127.0.0.2, HTTP ${r.status})`)
                   : fail(`rate limit: from another address (127.0.0.2) the locked account is NOT blocked (HTTP ${r.status}): the lock is per IP, so a botnet keeps guessing`);
      } else warn('rate limit: per-account lock from another address not tested (only possible against localhost)');
      { // how long is the lock? A 3-second lock is no lock
        const s = new Session('ratelimit-length');
        if (RL.csrfFrom) { const pg = await s.req('GET', RL.csrfFrom); s.csrf = findCsrf(pg.text); }
        const res = await fetch(BASE + RL.path, { method: RL.method || 'POST', redirect: 'manual',
          headers: { 'User-Agent': 'qa_authz/2.0', Cookie: s.cookieHeader(), 'Content-Type': RL.json ? 'application/json' : 'application/x-www-form-urlencoded' },
          body: RL.json ? JSON.stringify(RL.json) : new URLSearchParams({ ...RL.form, ...(s.csrf ? { [s.csrf.field]: s.csrf.value } : {}) }).toString() });
        await res.text();
        const ra = parseInt(res.headers.get('retry-after') || '', 10), min = RL.minLockSeconds ?? 300;
        if (!blocked({ status: res.status, text: '' })) fail(`rate limit: the lock was already gone on the next request (HTTP ${res.status})`);
        else if (Number.isNaN(ra)) warn(`rate limit: no Retry-After header, so the lock length (must be >= ${min}s) is not proven`);
        else ra >= min ? pass(`rate limit: lock lasts ${ra}s (>= ${min}s)`) : fail(`rate limit: lock lasts only ${ra}s (< ${min}s): guessing just slows down`);
      }
      // the lock must not be dodged by a spoofed client IP header or by changing the case of the user name
      const flip = f => f && Object.fromEntries(Object.entries(f).map(([k, v]) => [k, /user|email|login|name/i.test(k) && typeof v === 'string'
        ? [...v].map((ch, i) => i % 2 ? ch.toUpperCase() : ch.toLowerCase()).join('') : v]));
      const pad = f => f && Object.fromEntries(Object.entries(f).map(([k, v]) => [k, /user|email|login|name/i.test(k) && typeof v === 'string' ? `  ${v}  ` : v]));
      const wide = f => f && Object.fromEntries(Object.entries(f).map(([k, v]) => [k, /user|email|login|name/i.test(k) && typeof v === 'string'
        ? [...v].map(ch => /[a-z]/i.test(ch) ? String.fromCharCode(ch.charCodeAt(0) + 0xFEE0) : ch).join('') : v]));   // fullwidth letters (NFKC folds them)
      for (const [label, extra] of [['a spoofed X-Forwarded-For', { headers: { 'X-Forwarded-For': '203.0.113.' + (1 + (Date.now() % 200)), 'X-Real-IP': '203.0.113.77' } }],
                                    ['the user name in different letter case', { form: flip(RL.form), json: flip(RL.json) }],
                                    ['spaces around the user name', { form: pad(RL.form), json: pad(RL.json) }],
                                    ['fullwidth letters in the user name', { form: wide(RL.form), json: wide(RL.json) }]]) {
        const s = new Session('ratelimit-bypass');
        if (RL.csrfFrom) { const pg = await s.req('GET', RL.csrfFrom, extra.headers ? { headers: extra.headers } : {}); s.csrf = findCsrf(pg.text); }
        const r = await s.req(RL.method || 'POST', RL.path, { form: extra.form || RL.form, json: extra.json || RL.json, headers: extra.headers });
        blocked(r) ? pass(`rate limit: still blocked with ${label} (HTTP ${r.status})`)
                   : fail(`rate limit: bypassed with ${label}: HTTP ${r.status} instead of 429 (an attacker keeps guessing)`);
      }
      if (RL.validForm || RL.validJson) {   // while locked, even the right password must not log in
        const s = new Session('ratelimit-valid');
        if (RL.csrfFrom) { const pg = await s.req('GET', RL.csrfFrom); s.csrf = findCsrf(pg.text); }
        const r = await s.req(RL.method || 'POST', RL.path, { form: RL.validForm, json: RL.validJson });
        const w = RL.whoami ? await s.req('GET', RL.whoami.path) : null;
        const inside = w ? is2xx(w.status) && contains(w.text, [RL.whoami.marker]) : (r.status >= 200 && r.status < 400 && !blocked(r));
        inside ? fail(`rate limit: during the lock the CORRECT password still logged in (HTTP ${r.status}): the lock does nothing`)
               : pass(`rate limit: during the lock the correct password is refused too (HTTP ${r.status})`);
      } else warn('rateLimit: no "validForm" for the locked account, so a lock that lets the right password through is not detected');
    }
  } else warn('no "rateLimit" block in config: login brute-force protection not tested');
  if (cfg.logout && A.spec.whoami) {
    const stolen = new Session('stolen-cookie'); stolen.jar = new Map(A.jar);
    if (cfg.logout.csrfFrom) { const t = findCsrf((await A.req('GET', cfg.logout.csrfFrom)).text); if (t) A.csrf = t; }
    const lo = await A.req(cfg.logout.method || 'POST', cfg.logout.path, { form: cfg.logout.form || {} });
    if (lo.status >= 400) fail(`logout: ${cfg.logout.path} itself was refused (HTTP ${lo.status}); a user cannot log out`);
    const w = await stolen.req('GET', A.spec.whoami.path);
    is2xx(w.status) && contains(w.text, [A.spec.whoami.marker])
      ? fail(`logout: the old session cookie still works after ${cfg.logout.path} (session not killed on the server)`)
      : pass(`logout: old session cookie refused after logout (HTTP ${w.status})`);
  } else warn('no "logout" block in config: server-side logout not tested');
}

// ---------- capability links: a personal link without login (the token in the link IS the key) ----------
// A stranger (no token, a guessed / truncated / changed token, another customer's real token) must not see or change
// the holder's data; the token must not leak (Referrer-Policy, links to other sites, logs, cache, search engines);
// a foreign site must not make the holder's browser act (CSRF); and revocation must kill the link.
//   { "name": "customer's personal link", "anonymousToken": {
//       "path": "/b/{token}", "token": "${env:QA_TOKEN_A}", "otherToken": "${env:QA_TOKEN_B}",
//       "ownerMarkers": ["Dana Cohen", "050-1234567"],  "verify": "/b/{token}", "csrfFrom": "/b/{token}",
//       "actions": [{ "name": "cancel", "method": "POST", "path": "/b/{token}/cancel", "form": {} }],
//       "revoke": { "method": "POST", "path": "/b/{token}/forget", "form": {} }, "logFiles": ["server.log"], "minBits": 128 } }
const fillTok = (p, t) => p.split('{token}').join(encodeURIComponent(t));
const stripCsrf = t => t.replace(/<input\b[^>]*>/gi, m => CSRF_FIELDS.includes(((m.match(/name\s*=\s*["']([^"']+)/i) || [])[1] || '').toLowerCase()) ? '' : m)
  .replace(/<meta\b[^>]*csrf[^>]*>/gi, '');
async function tokenChecks(r) {
  const T = r.anonymousToken, tok = String(T.token || ''), nm = `[link] ${r.name || T.path}`;
  if (!tok || !T.path || !T.path.includes('{token}')) { fail(`${nm}: anonymousToken needs "path" with {token} and a real "token" from the seed`); return; }
  const mk = [...(r.ownerMarkers || []), ...(T.ownerMarkers || [])];
  const holder = new Session('link-holder');
  const view = async () => { const v = await holder.req('GET', fillTok(T.verify || T.path, tok)); return `${v.status} ${stripCsrf(v.text)}`; };
  const h = await holder.req('GET', fillTok(T.path, tok));
  if (!is2xx(h.status) || (mk.length && !contains(h.text, mk))) {
    fail(`${nm}: the HOLDER of the link gets HTTP ${h.status}${mk.length ? ' without ' + JSON.stringify(mk[0]) : ''}: the refusals below would prove nothing. Fix the config`); return; }
  pass(`${nm}: the holder opens the link (HTTP ${h.status})`);
  if (!mk.length) warn(`${nm}: no ownerMarkers: a stranger who sees the holder's data is caught only if the page is identical`);
  // how hard is the token to guess?
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[-_~.]/].reduce((n, re, i) => n + (re.test(tok) ? [26, 26, 10, 4][i] : 0), 0);
  const bits = Math.round(tok.length * Math.log2(Math.max(classes, 2))), minBits = T.minBits || 128;
  bits < 64 ? fail(`${nm}: the token has about ${bits} bits (${tok.length} chars): guessable; use >= 128 bits from a crypto random source`)
    : bits < minBits ? warn(`${nm}: the token has about ${bits} bits (< ${minBits}); 128 bits (e.g. 22 base64url chars) is the usual floor`)
    : pass(`${nm}: token of about ${bits} bits (if it comes from a crypto random source)`);
  // where could the link leak?
  const rp = (h.headers.get('referrer-policy') || '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean).pop() || '';
  if (['unsafe-url', 'no-referrer-when-downgrade'].includes(rp)) fail(`${nm}: Referrer-Policy "${rp}" sends the full link, token included, to every site the page links to or loads from`);
  else if (!rp) warn(`${nm}: no Referrer-Policy (browsers default to strict-origin-when-cross-origin); set no-referrer or same-origin on token pages`);
  else pass(`${nm}: Referrer-Policy "${rp}" keeps the token out of other sites' logs`);
  const ext = [...h.text.matchAll(/(?:src|href|action|content|data-[\w-]+)\s*=\s*["'](https?:\/\/[^"']+)["']/gi)].map(m => m[1].replace(/&amp;/g, '&'))
    .filter(u => { try { return new URL(u).origin !== new URL(BASE).origin; } catch { return false; } });
  const leaking = ext.filter(u => u.includes(tok) || u.includes(encodeURIComponent(tok)));
  leaking.length ? fail(`${nm}: the page puts the token in a URL of another site (${leaking[0].slice(0, 90)}): it ends up in their logs`)
    : pass(`${nm}: the token is in none of the ${ext.length} link(s)/resource(s) to other sites`);
  if (!/no-store|private/i.test(h.headers.get('cache-control') || '')) warn(`${nm}: no Cache-Control: no-store on the personal page (shared caches and proxies may keep it)`);
  if (!/noindex/i.test((h.headers.get('x-robots-tag') || '') + ((h.text.match(/<meta\b[^>]*robots[^>]*>/i) || [''])[0])))
    warn(`${nm}: the personal page is not noindex: a link that leaks once can end up in a search engine`);
  if ((T.path.split('?')[1] || '').includes('{token}')) warn(`${nm}: the token is in the query string: it lands in server/proxy logs and analytics more easily; prefer the path`);
  for (const lf of T.logFiles || []) {
    let t = null; try { t = fs.readFileSync(lf, 'utf8'); } catch (e) { warn(`${nm}: cannot read log ${lf} (${e.code || e.message})`); }
    if (t !== null) t.includes(tok) ? fail(`${nm}: the token is written to ${lf}: whoever reads the logs can act as the customer`) : pass(`${nm}: the token is not in ${lf}`);
  }
  // strangers: every guess must be refused, without the holder's data
  const mut = tok.slice(0, -1) + (tok.at(-1) === 'a' ? 'b' : 'a');
  const guesses = [['no token', ''], ['the token with its last character changed', mut], ['a truncated token', tok.slice(0, Math.max(4, tok.length >> 2))],
    ['an all-zero token', '0'.repeat(tok.length)], ['the token in upper case', tok.toUpperCase()], ['the token in lower case', tok.toLowerCase()]]
    .filter(([, g], i, a) => g !== tok && a.findIndex(([, x]) => x === g) === i);
  if (T.otherToken) guesses.push(["ANOTHER customer's real token", String(T.otherToken)]); else warn(`${nm}: no "otherToken": another customer's link is not tried`);
  const stranger = new Session('link-stranger');
  const own = stripCsrf(h.text);
  for (const [label, g] of guesses) {
    const x = await stranger.req('GET', fillTok(T.path, g));
    const leak = mk.length ? contains(x.text, mk) : null, same = is2xx(x.status) && stripCsrf(x.text) === own;
    leak || same ? fail(`${nm}: ${label}: GET ${fillTok(T.path, g).slice(0, 60)} shows the holder's data (${leak ? '"' + leak + '"' : 'identical page'}; markers must be unique to the holder)`)
      : pass(`${nm}: ${label}: HTTP ${x.status}, the holder's data not shown`);
  }
  if ((T.actions || []).length) {
    const cp = T.publicCsrfPage || (T.otherToken ? fillTok(T.csrfFrom || T.path, String(T.otherToken)) : '/');
    stranger.csrf = findCsrf((await stranger.req('GET', cp)).text);
    if (!stranger.csrf) warn(`${nm}: the stranger got no form token from ${cp}: an action refusal may be a CSRF refusal, not a token check (set "publicCsrfPage")`);
    // another customer's real token acts on THEIR booking (legitimate), so it is not an attack on the holder's actions
    for (const a of T.actions) for (const [label, g] of guesses.filter(([, g]) => g !== String(T.otherToken || '\0'))) {
      const before = await view();
      const x = await stranger.req(M(a), fillTok(a.path, g), { form: a.json ? undefined : (a.form || {}), json: a.json });
      const after = await view();
      if (before !== after) fail(`${nm}: ${label}: ${M(a)} ${fillTok(a.path, g).slice(0, 60)} (${a.name || 'action'}) CHANGED the holder's page (HTTP ${x.status})`);
      else if (is2xx(x.status) || isSuccessRedirect(x)) warn(`${nm}: ${label}: ${M(a)} (${a.name || 'action'}) answered like a success (HTTP ${x.status}) though the holder's page did not change: confirm`);
      else pass(`${nm}: ${label}: ${M(a)} (${a.name || 'action'}) refused (HTTP ${x.status}), the holder's page unchanged`);
    }
    for (const a of T.actions) {   // a foreign site makes the HOLDER's browser post: no form token, foreign Origin
      const before = await view();
      const x = await holder.req(M(a), fillTok(a.path, tok), { form: a.json ? undefined : (a.form || {}), json: a.json, csrf: false, headers: { Origin: 'https://evil.example' } });
      const after = await view();
      before !== after || is2xx(x.status) ? fail(`${nm}: CSRF: ${M(a)} (${a.name || 'action'}) from a foreign site with the holder's link and no form token was accepted (HTTP ${x.status})`)
        : pass(`${nm}: CSRF: ${M(a)} (${a.name || 'action'}) from a foreign site refused (HTTP ${x.status})`);
    }
    for (const a of T.actions) {   // the holder CAN act, so the refusals above mean something
      if (a.baseline === false) continue;
      holder.csrf = findCsrf((await holder.req('GET', fillTok(T.csrfFrom || T.path, tok))).text);
      const before = await view();
      const x = await holder.req(M(a), fillTok(a.path, tok), { form: a.json ? undefined : (a.form || {}), json: a.json });
      const after = await view();
      (is2xx(x.status) || isSuccessRedirect(x)) && (a.expectChange === false || before !== after)
        ? pass(`${nm}: baseline: the holder ${M(a)} ${a.name || a.path} works (HTTP ${x.status}${redirectTarget(x) ? ' -> ' + redirectTarget(x) : ''})`)
        : fail(`${nm}: baseline: the HOLDER cannot ${a.name || a.path} (HTTP ${x.status}${before === after ? ', nothing changed' : ''}): the refusals above prove nothing. Fix the config`);
    }
  }
  if (T.revoke) {
    holder.csrf = findCsrf((await holder.req('GET', fillTok(T.csrfFrom || T.path, tok))).text);
    const x = await holder.req(M(T.revoke), fillTok(T.revoke.path, tok), { form: T.revoke.json ? undefined : (T.revoke.form || {}), json: T.revoke.json });
    const later = await new Session('after-revoke').req('GET', fillTok(T.path, tok));
    if (x.status >= 400) fail(`${nm}: revoke ${T.revoke.path} itself failed (HTTP ${x.status})`);
    else is2xx(later.status) && (!mk.length || contains(later.text, mk))
      ? fail(`${nm}: after revoking (${T.revoke.path}, HTTP ${x.status}) the old link still opens the holder's data (HTTP ${later.status})`)
      : pass(`${nm}: after revoking, the old link is dead (HTTP ${later.status})`);
  } else warn(`${nm}: no "revoke": not proven that the customer (or the business) can kill a leaked link`);
}
for (const r of TOKEN_RES) await tokenChecks(r);

console.log('\n=== AUTHZ PROBE SUMMARY ===');
for (const [s, m] of results) console.log(`${s.padEnd(5)} ${m}`);
const nFail = results.filter(r => r[0] === 'FAIL').length, nWarn = results.filter(r => r[0] === 'WARN').length;
console.log(`\n${nFail} FAIL, ${nWarn} WARN  (${log.length} requests sent)`);
console.log('NEXT: this covers only what the config lists. Every route that takes an id (read, update, delete, export,');
console.log('file download) needs a resource entry with "verify" for writes, and every role pair needs its own users.');
if (reportPath) fs.writeFileSync(reportPath, JSON.stringify({ base: BASE, results, requests: log }, null, 2));
process.exit(nFail ? 1 : 0);
