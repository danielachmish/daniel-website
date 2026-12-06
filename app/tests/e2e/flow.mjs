// בדיקת קצה-לקצה בדפדפן אמיתי: לקוח קובע תור מהנייד, בעל העסק נכנס ורואה אותו. מצלם כל מסך.
// הרצה: שרת על 3000 + seed, ואז: node tests/e2e/flow.mjs [תיקיית צילומים]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)(process.env.PW || 'playwright');
import { readFileSync, mkdirSync } from 'node:fs';

const BASE = process.env.BASE || 'http://localhost:3000';
const OUT = process.argv[2] || 'e2e-shots';
const SCALE = +(process.env.SCALE || 1);
mkdirSync(OUT, { recursive: true });
const errors = [];
const lastCode = (phone) => {
  const lines = readFileSync('.dev-outbox.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((m) => m.to === phone && /\d{6}/.test(m.body));
  return lines.at(-1).body.match(/(\d{6})/)[1];
};
const watch = (page, tag) => {
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource.*401/.test(m.text())) errors.push(`[${tag}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[${tag}] ${e.message}`));
};
async function otp(page, phone, local) {
  await page.fill('#phone', local);
  await page.getByRole('button', { name: /קוד/ }).click();
  await page.waitForSelector('#code');
  await page.waitForTimeout(300);
  await page.fill('#code', lastCode(phone));
}

const browser = await chromium.launch();
try {
  // ---------- לקוח בנייד ----------
  const phoneCtx = await browser.newContext({ ...devices['iPhone 13'], locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  const p = await phoneCtx.newPage(); watch(p, 'customer');
  await p.goto(`${BASE}/b/demo`);
  await p.getByRole('heading', { name: 'מספרת הדגמה' }).waitFor();
  await p.screenshot({ path: `${OUT}/01-business-page.png`, fullPage: true });
  const manifest = await p.evaluate(() => document.querySelector('link[rel=manifest]')?.getAttribute('href'));
  if (manifest !== '/b/demo/manifest.webmanifest') errors.push('manifest link missing: ' + manifest);
  await p.getByRole('button', { name: 'קביעת תור' }).click();
  await p.getByText('תספורת גבר').first().click();
  await p.screenshot({ path: `${OUT}/02-choose-service.png` });
  await p.getByRole('button', { name: /המשך/ }).click();
  await p.getByRole('tab').first().waitFor();
  // היום הראשון עם שעות
  const firstSlot = p.locator('button.chip.num').first();
  await firstSlot.waitFor({ timeout: 10000 }).catch(async () => { await p.getByRole('tab').nth(1).click(); });
  await p.locator('button.chip.num').first().click();
  await p.screenshot({ path: `${OUT}/03-choose-time.png` });
  await p.getByRole('button', { name: /המשך/ }).click();
  await otp(p, '+972527654321', '0527654321');
  await p.waitForSelector('#nm');
  await p.fill('#nm', 'בדיקה אוטומטית');
  await p.getByLabel(/מדיניות הביטול/).check();
  await p.screenshot({ path: `${OUT}/04-details.png`, fullPage: true });
  await p.getByRole('button', { name: 'קביעת התור' }).click();
  await p.getByRole('heading', { name: 'נקבע ✓' }).waitFor();
  await p.screenshot({ path: `${OUT}/05-booked.png` });
  const manage = await p.getByRole('link', { name: 'שינוי או ביטול' }).getAttribute('href');
  await p.goto(manage);
  await p.getByRole('button', { name: /מגיע/ }).waitFor();
  await p.screenshot({ path: `${OUT}/06-manage.png` });
  await p.getByRole('button', { name: /מגיע/ }).click();
  await p.getByText('תודה! נתראה').waitFor();
  await p.goto(`${BASE}/b/demo/me`);
  await p.getByText('ניהול ←').first().waitFor();
  await p.screenshot({ path: `${OUT}/07-my-appointments.png` });

  // ---------- בעל העסק במחשב ----------
  const desk = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: SCALE, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  const o = await desk.newPage(); watch(o, 'owner');
  await o.goto(`${BASE}/login`);
  await otp(o, '+972500000000', '0500000000');
  await o.waitForURL(/\/app\/[0-9a-f-]{36}$/);
  await o.getByText('תורים היום').waitFor();
  await o.screenshot({ path: `${OUT}/10-today.png`, fullPage: true });
  const bid = o.url().split('/').pop();
  for (const [path, name, wait] of [['calendar', '11-calendar-week', 'יומן'], ['inbox', '12-inbox', 'הודעות'], ['customers', '13-customers', 'לקוחות'], ['more/fill', '14-fill', 'מקומות פנויים'], ['more/reports', '15-reports', 'כמה המערכת החזירה לך'], ['more/settings/branding', '16-branding', 'לוגו, צבעים'], ['more/settings/policies', '17-policies', 'כללי הזמנה'], ['more/settings/services', '18-services', 'שירותים ומחירים']]) {
    await o.goto(`${BASE}/app/${bid}/${path}`);
    await o.getByText(wait).first().waitFor();
    await o.waitForTimeout(400);
    await o.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  }
  // התור שהלקוח קבע מופיע ביומן (רשימה)
  await o.goto(`${BASE}/app/${bid}/calendar`);
  await o.getByRole('tab', { name: 'רשימה' }).click();
  await o.getByText('בדיקה אוטומטית').first().waitFor();
  await o.getByText('בדיקה אוטומטית').first().click();
  await o.getByRole('dialog').getByText('אישר/ה הגעה').first().waitFor();
  await o.screenshot({ path: `${OUT}/19-appointment-sheet.png` });
  // בעל העסק בנייד
  const mob = await browser.newContext({ ...devices['iPhone 13'], locale: 'he-IL', timezoneId: 'Asia/Jerusalem', storageState: await desk.storageState() });
  const m = await mob.newPage(); watch(m, 'owner-mobile');
  await m.goto(`${BASE}/app/${bid}`);
  await m.getByText('תורים היום').waitFor();
  await m.screenshot({ path: `${OUT}/20-today-mobile.png`, fullPage: true });
  await m.goto(`${BASE}/app/${bid}/calendar`);
  await m.getByText('יומן').first().waitFor(); await m.waitForTimeout(400);
  await m.screenshot({ path: `${OUT}/21-calendar-day-mobile.png` });
  console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'OK: no console errors');
} catch (e) {
  console.error('FAILED:', e.message);
  console.log(errors.join('\n'));
  process.exitCode = 1;
} finally { await browser.close(); }
