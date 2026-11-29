#!/usr/bin/env node
// authz_gen.mjs <spec.json> <out-dir>
// מייצר קובצי config ל-qa_authz.mjs, קובץ לכל זוג תפקידים, מתוך נתוני הדמו האמיתיים (מזהים מה-seed).
// למה: המזהים משתנים בכל seed טרי, וכתיבה ידנית של עשרות משאבים מדלגת על נתיבים. כאן כל נתיב מוגדר פעם אחת
// כתבנית, והשורות מגיעות ממסד הנתונים (SQLite דרך node:sqlite, Node 22.5+), מקובץ JSON או מרשימה.
//
// spec (דוגמה מלאה: templates/system-blueprint/authz.spec.example.json):
// {
//   "baseUrl": "http://127.0.0.1:3200",
//   "db": "data/qa.db",                                  // רשות: SQLite לשאילתות "rows"
//   "vars": { "ids": "@data/seed-ids.json" },            // רשות: קובצי JSON; בתבנית {ids.users.dan}
//   "common": { "csrf": {...}, "logout": {...}, "rateLimit": {...}, "maxSessionSeconds": 43200 },
//   "users": { "dan": { "login": {...}, "whoami": {...}, "csrfPage": "/staff", "vars": { "id": "{ids.users.dan}" } } },
//   "routes": {
//     "appt-read": { "rows": "SELECT id, customer_name FROM appointments WHERE barber_id = :owner_id LIMIT 30",
//                    "resource": { "name": "appointment of {customer_name}", "path": "/staff/appt/{id}", "ownerMarkers": ["{customer_name}"] } }
//   },
//   "pairs": [ { "name": "barber-vs-barber", "owner": "dan", "attackers": ["avi"], "routes": ["appt-read"],
//                "pages": ["/staff", "/staff/appt/{first:appt-read.id}"], "protectedPages": ["/staff", "/admin"], "resources": [] } ]
// }
// תבניות: {עמודה} מהשורה, {owner.<var>} ו-{owner.name} של הבעלים, {ids.x.y} מ-vars, {first:<route>.<עמודה>} = השורה
// הראשונה של נתיב. :owner_<var> בשאילתה = משתנה של הבעלים, ו-"params": {"x": "{ids.y}"} נותן :x. ${env:NAME} נשאר כמו שהוא (qa_authz ממלא אותו).
// "rows" יכול להיות גם "@file.json#path.in.file" או מערך. route שהחזיר 0 שורות = שגיאה (שום דבר לא נבדק).
import fs from 'node:fs';
import path from 'node:path';

const [specPath, outDir] = process.argv.slice(2);
if (!specPath || !outDir) { console.error('Usage: node authz_gen.mjs <spec.json> <out-dir>'); process.exit(2); }
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const base = path.dirname(path.resolve(specPath));
const rel = p => path.resolve(base, p);
const dig = (o, keys) => keys.reduce((x, k) => (x == null ? undefined : x[k]), o);
const loadRef = ref => { const [file, p = ''] = ref.slice(1).split('#'); const j = JSON.parse(fs.readFileSync(rel(file), 'utf8')); return p ? dig(j, p.split('.')) : j; };
const vars = Object.fromEntries(Object.entries(spec.vars || {}).map(([k, v]) => [k, typeof v === 'string' && v.startsWith('@') ? loadRef(v) : v]));

let db = null;
async function openDb() {
  if (db || !spec.db) return db;
  const { DatabaseSync } = await import('node:sqlite');
  db = new DatabaseSync(rel(spec.db), { readOnly: true });
  return db;
}
const errors = [];
// {x} -> value; ${env:...} untouched; unknown -> error
function fill(v, ctx) {
  if (typeof v === 'string') return v.replace(/(?<!\$)\{([\w.:-]+)\}/g, (m, key) => {
    let val;
    if (key.startsWith('first:')) { const [route, col] = key.slice(6).split('.'); val = ctx.first?.(route)?.[col]; }
    else if (key.startsWith('owner.')) val = ctx.owner?.[key.slice(6)];
    else if (ctx.row && key in ctx.row) val = ctx.row[key];
    else val = dig(vars, key.split('.'));
    if (val === undefined || val === null) { errors.push(`unknown placeholder ${m} (in "${v.slice(0, 60)}")`); return m; }
    return String(val);
  });
  if (Array.isArray(v)) return v.map(x => fill(x, ctx));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, ctx)]));
  return v;
}

async function rowsOf(routeName, owner) {
  const R = spec.routes?.[routeName];
  if (!R) { errors.push(`pair uses unknown route "${routeName}"`); return []; }
  let rows = [];
  if (Array.isArray(R.rows)) rows = R.rows;
  else if (typeof R.rows === 'string' && R.rows.startsWith('@')) rows = loadRef(R.rows) || [];
  else if (typeof R.rows === 'string') {
    const d = await openDb(); if (!d) { errors.push(`route "${routeName}" has SQL rows but the spec has no "db"`); return []; }
    const params = { ...fill(R.params || {}, { owner }) };   // "params": {"x": "{ids.aviNext}"} -> :x
    for (const m of R.rows.matchAll(/:owner_(\w+)/g)) params[`owner_${m[1]}`] = owner[m[1]];
    rows = d.prepare(R.rows).all(params);
  } else if (!R.rows) rows = [{}];
  if (!Array.isArray(rows)) rows = [rows];
  if (R.limit) rows = rows.slice(0, R.limit);
  return rows;
}

fs.mkdirSync(outDir, { recursive: true });
const written = [];
for (const P of spec.pairs || []) {
  const uspec = name => { const u = spec.users?.[name]; if (!u) errors.push(`pair "${P.name}": unknown user "${name}"`); return u || {}; };
  const ownerSpec = uspec(P.owner);
  const owner = { name: P.owner, ...fill(ownerSpec.vars || {}, {}) };
  const cache = {};
  for (const r of P.routes || []) cache[r] = await rowsOf(r, owner);
  const ctx0 = { owner, first: r => (cache[r] || [])[0] };
  const resources = [];
  for (const r of P.routes || []) {
    if (!cache[r].length) errors.push(`pair "${P.name}": route "${r}" returned 0 rows for owner ${P.owner}: nothing of it would be tested`);
    const tmpl = spec.routes[r].resource, list = Array.isArray(tmpl) ? tmpl : [tmpl];
    for (const row of cache[r]) for (const t of list) resources.push(fill(t, { ...ctx0, row }));
  }
  resources.push(...fill(P.resources || [], ctx0));
  const strip = u => { const { vars: _v, ...rest } = u; return rest; };
  const users = { A: fill(strip(ownerSpec), ctx0) };
  (P.attackers || []).forEach((n, i) => { users[String.fromCharCode(66 + i)] = fill(strip(uspec(n)), { owner: { name: n, ...fill(uspec(n).vars || {}, {}) } }); });
  const cfg = { baseUrl: spec.baseUrl, ...(spec.common || {}), ...(P.extra || {}), users,
    pages: fill(P.pages || [], ctx0), protectedPages: fill(P.protectedPages || [], ctx0), resources };
  const seen = new Set();
  for (const x of resources) { const { name: _n, ...rest } = x; const k = JSON.stringify(rest);   // same call twice = a copy-paste slip
    if (seen.has(k)) errors.push(`pair "${P.name}": the same resource twice: ${(x.method || 'GET').toUpperCase()} ${x.path}`); seen.add(k); }
  const f = path.join(outDir, `authz.${P.name}.json`);
  fs.writeFileSync(f, JSON.stringify(cfg, null, 2));
  written.push(`${f}  (${Object.keys(users).length} users, ${resources.length} resources)`);
}
if (errors.length) { console.error('authz_gen: ' + [...new Set(errors)].join('\n authz_gen: ')); process.exit(1); }
console.log(written.join('\n'));
