#!/usr/bin/env node
// side_by_side.mjs <out.png> <url-or-image> [<url-or-image> ...] [--labels "שלנו,Fresha,Booksy"] [--desktop] [--full]
// "זה לצד זה" מול המובילים בקטגוריה (רף הסוכנות, סעיף העיצוב): מצלם את המסך הראשון של כל כתובת בגודל טלפון
// (390x844; --desktop = 1440x900; --full = כל הדף) ומחבר הכל לתמונה אחת עם כותרת לכל עמודה, למבקר.
// קלט יכול להיות גם צילום מסך (png/jpg/webp) של אפליקציה שאי אפשר לפתוח בדפדפן (אפליקציה בחנות, מסך אחרי התחברות).
// אתר של מתחרה: רק עמוד ציבורי, צילום לשימוש פנימי בביקורת, לא לפרסום.
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
const tryRequire = (m) => { for (const base of [import.meta.url, path.join(process.env.NODE_PATH || '', 'x'), '/usr/local/lib/node_modules/x', '/usr/lib/node_modules/x']) {
  try { return createRequire(base)(m); } catch {} } return null; };
const pw = tryRequire('playwright');
if (!pw) { console.error('playwright not found (try NODE_PATH=$(npm root -g))'); process.exit(2); }
const argv = process.argv.slice(2), items = [];
let labels = [], desktop = false, full = false;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--labels') labels = argv[++i].split(',');
  else if (argv[i] === '--desktop') desktop = true;
  else if (argv[i] === '--full') full = true;
  else items.push(argv[i]);
}
const out = items.shift();
if (!out || items.length < 2) { console.error('Usage: node side_by_side.mjs <out.png> <url-or-image> <url-or-image> [...] [--labels a,b,c] [--desktop] [--full]'); process.exit(2); }
const vp = desktop ? { width: 1440, height: 900 } : { width: 390, height: 844 };
const browser = await pw.chromium.launch();
const shots = [];
let bad = 0;
for (const [i, it] of items.entries()) {
  const label = labels[i] || (/^https?:/.test(it) ? new URL(it).hostname : path.basename(it));
  if (!/^https?:/.test(it)) {
    if (!fs.existsSync(it)) { console.error(`FAIL  ${it}: no such file`); bad++; continue; }
    const ext = path.extname(it).slice(1).toLowerCase().replace('jpg', 'jpeg');
    shots.push({ label, src: `data:image/${ext};base64,${fs.readFileSync(it).toString('base64')}` }); continue;
  }
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, isMobile: !desktop, hasTouch: !desktop, locale: 'he-IL' });
  const page = await ctx.newPage();
  try {
    await page.goto(it, { waitUntil: 'load', timeout: 45000 }); await page.waitForTimeout(2500);
    shots.push({ label, src: 'data:image/png;base64,' + (await page.screenshot({ fullPage: full })).toString('base64') });
  } catch (e) { console.error(`FAIL  ${it}: ${e.message.split('\n')[0]}`); bad++; }
  await ctx.close();
}
const colW = desktop ? 720 : 390;
const page = await browser.newPage({ viewport: { width: shots.length * (colW + 24) + 24, height: 400 } });
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
await page.setContent(`<body style="margin:0;padding:24px;background:#eef0f3;font:600 20px system-ui,sans-serif;display:flex;gap:24px;align-items:flex-start">` +
  shots.map(s => `<figure style="margin:0;width:${colW}px"><figcaption style="margin:0 0 10px;color:#111">${esc(s.label)}</figcaption>` +
    `<img src="${s.src}" style="width:${colW}px;display:block;border-radius:12px;box-shadow:0 2px 12px rgba(0,0,0,.15)"></figure>`).join('') + '</body>');
await page.waitForTimeout(300);
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
await page.screenshot({ path: out, fullPage: true });
await browser.close();
console.log(`${shots.length} screens side by side -> ${out}${bad ? ` (${bad} failed)` : ''}`);
process.exit(bad ? 1 : 0);
