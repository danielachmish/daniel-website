// בדיקות API מקצה לקצה דרך ה-route handlers האמיתיים: הרשאות, הזמנה ציבורית, ניהול תור, ייבוא/ייצוא, דוחות, רקע, webhooks
import { describe, it, expect, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';
import { withBusiness, withSystem } from '@/lib/db';
import { createSession } from '@/server/auth';
import { resetDb, makeBusiness, tomorrowAt } from './helpers';
import { zonedTime, addDays, todayIn } from '@/lib/time';
import { getBusiness, createAppointment } from '@/server/booking';
import * as B from '@/app/api/b/[bid]/[...path]/route';
import * as PUB from '@/app/api/public/[slug]/[action]/route';
import * as PAGE from '@/app/api/public/[slug]/route';
import * as MANAGE from '@/app/api/manage/[id]/route';
import * as PAY from '@/app/api/pay/[id]/route';
import * as WA from '@/app/api/webhooks/whatsapp/route';
import * as CALLS from '@/app/api/webhooks/calls/[bid]/route';
import * as CRON from '@/app/api/cron/tick/route';
import * as MANIFEST from '@/app/b/[slug]/manifest.webmanifest/route';
import { callsKey } from '@/server/webhooks';
import { tick, sendOutbox } from '@/server/cron';

process.env.BOT_ENGINE = 'rules';
process.env.CRON_SECRET = 'test-cron-secret-123';
const TZ = 'Asia/Jerusalem';
const H = 'http://localhost:3000';
let A: any, Bz: any, tok: Record<string, string> = {}, staffRes2: any;

function req(method: string, url: string, o: { cookie?: string; body?: unknown; origin?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(o.headers || {}) };
  if (o.cookie) headers.cookie = o.cookie;
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  if (o.origin) headers.origin = o.origin; else if (method !== 'GET') headers.origin = H;
  return new NextRequest(H + url, { method, headers, body: o.body === undefined ? undefined : typeof o.body === 'string' ? o.body : JSON.stringify(o.body) });
}
async function api(who: string, method: string, bid: string, path: string, body?: unknown, extra: any = {}) {
  const r = req(method, `/api/b/${bid}/${path}`, { cookie: tok[who] ? `bym_s=${tok[who]}` : undefined, body, ...extra });
  const res: Response = await (B as any)[method](r, { params: Promise.resolve({ bid, path: path.split('?')[0].split('/') }) });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, data: ct.includes('json') ? await res.json() : await res.text(), headers: res.headers };
}
async function member(bizId: string, phone: string, role: string, resourceId?: string) {
  const t = await createSession('user', phone);
  const u = await withSystem((q) => q.one('SELECT id FROM users WHERE phone=$1', [phone]));
  await withBusiness(bizId, async (q) => {
    const m = await q.one('INSERT INTO memberships (business_id, user_id, role, display_name) VALUES ($1,$2,$3,$4) RETURNING id', [bizId, u.id, role, role]);
    if (resourceId) await q('UPDATE resources SET membership_id=$2 WHERE id=$1', [resourceId, m.id]);
  });
  return t;
}
const at = (dayOffset: number, hh: number) => zonedTime(addDays(todayIn(TZ), dayOffset), hh * 60, TZ);

beforeAll(async () => {
  await resetDb();
  A = await makeBusiness({ name: 'סטודיו א', staff: ['דנה', 'רוני'] });
  Bz = await makeBusiness({ name: 'סטודיו ב' });
  staffRes2 = A.staff[1];
  tok.owner = await member(A.biz.id, '+972541000001', 'owner');
  tok.manager = await member(A.biz.id, '+972541000002', 'manager');
  tok.reception = await member(A.biz.id, '+972541000003', 'reception');
  tok.staff = await member(A.biz.id, '+972541000004', 'staff', A.staff[0].id);
  tok.ownerB = await member(Bz.biz.id, '+972541000005', 'owner');
  await withBusiness(A.biz.id, (q) => q('INSERT INTO bot_settings (business_id) VALUES ($1)', [A.biz.id]));
  await withBusiness(A.biz.id, (q) => q("INSERT INTO branding (business_id, short_name) VALUES ($1, 'סטודיו')", [A.biz.id]));
  // תורים: אחד של דנה ואחד של רוני
  await withBusiness(A.biz.id, async (q) => {
    const b = await getBusiness(q, A.biz.id);
    await createAppointment(q, b, { kind: 'system' }, { customerId: A.cust.id, serviceIds: [A.svc.id], staffId: A.staff[0].id, start: at(2, 10), source: 'staff', notify: false });
    const c2 = await q.one("INSERT INTO customers (business_id, name, phone) VALUES ($1,'לקוחה של רוני','+972529999001') RETURNING id", [A.biz.id]);
    await createAppointment(q, b, { kind: 'system' }, { customerId: c2.id, serviceIds: [A.svc.id], staffId: staffRes2.id, start: at(2, 11), source: 'staff', notify: false });
  });
});

describe('הרשאות', () => {
  it('בלי התחברות: 401', async () => { expect((await api('none', 'GET', A.biz.id, 'today')).status).toBe(401); });
  it('בעל עסק ב׳ לא נכנס לעסק א׳ (403) בשום נתיב', async () => {
    for (const p of ['today', 'customers', 'appointments', 'reports', 'inbox', 'settings', 'export', 'audit', 'catalog']) expect((await api('ownerB', 'GET', A.biz.id, p)).status, p).toBe(403);
  });
  it('איש צוות רואה רק את התורים והלקוחות שלו', async () => {
    const r = await api('staff', 'GET', A.biz.id, `appointments?from=${addDays(todayIn(TZ), 0)}&to=${addDays(todayIn(TZ), 7)}`);
    expect(r.status).toBe(200);
    const all = JSON.stringify(r.data);
    expect(all).not.toContain('לקוחה של רוני');
    const cs = await api('staff', 'GET', A.biz.id, 'customers');
    expect(JSON.stringify(cs.data)).not.toContain('לקוחה של רוני');
  });
  it('איש צוות: אין דוחות, ייצוא, יומן פעולות, תיבת הודעות, הגדרות בוט', async () => {
    for (const p of ['reports', 'export', 'audit', 'inbox', 'bot', 'team', 'waitlist']) expect((await api('staff', 'GET', A.biz.id, p)).status, p).toBe(403);
  });
  it('קבלה: תיבת הודעות כן, דוחות/ייצוא לא', async () => {
    expect((await api('reception', 'GET', A.biz.id, 'inbox')).status).toBe(200);
    expect((await api('reception', 'GET', A.biz.id, 'reports')).status).toBe(403);
    expect((await api('reception', 'GET', A.biz.id, 'export')).status).toBe(403);
  });
  it('מנהל: דוחות כן, ייצוא ויומן פעולות רק לבעלים', async () => {
    expect((await api('manager', 'GET', A.biz.id, 'reports')).status).toBe(200);
    expect((await api('manager', 'GET', A.biz.id, 'export')).status).toBe(403);
    expect((await api('owner', 'GET', A.biz.id, 'audit')).status).toBe(200);
  });
  it('CSRF: בקשה משנה ממקור זר נחסמת', async () => {
    const r = await api('owner', 'POST', A.biz.id, 'customers', { name: 'x', phone: '0521234567' }, { origin: 'https://evil.example' });
    expect(r.status).toBe(403);
  });
  it('נתיב לא קיים: 404', async () => { expect((await api('owner', 'GET', A.biz.id, 'nope')).status).toBe(404); });
  it('דופק (pulse) לכל תפקיד', async () => {
    const r = await api('staff', 'GET', A.biz.id, 'pulse');
    expect(r.status).toBe(200); expect(r.data.v).toBeTruthy();
  });
});

describe('הזמנה ציבורית', () => {
  const slug = () => A.biz.slug;
  const pub = (method: 'GET' | 'POST', action: string, o: any = {}) => (PUB as any)[method](req(method, `/api/public/${slug()}/${action}${o.qs || ''}`, o), { params: Promise.resolve({ slug: slug(), action }) });
  let custTok = '';
  let manage = '';
  it('דף העסק: שירותים, צוות, מדיניות, מותג', async () => {
    const r = await PAGE.GET(req('GET', `/api/public/${slug()}`), { params: Promise.resolve({ slug: slug() }) } as any);
    const d = await r.json();
    expect(d.business.name).toBe('סטודיו א');
    expect(d.services).toHaveLength(1);
    expect(d.staff).toHaveLength(2);
    expect(d.policy).toContain('24');
    expect(d.brand.accent).toMatch(/^#/);
  });
  it('זמינות', async () => {
    const r = await pub('GET', 'availability', { qs: `?services=${A.svc.id}&from=${addDays(todayIn(TZ), 2)}&days=2` });
    const d = await r.json();
    expect(d.days[0].slots.length).toBeGreaterThan(5);
  });
  it('הזמנה בלי אימות טלפון: 401', async () => {
    const r = await pub('POST', 'book', { body: { serviceIds: [A.svc.id], start: at(3, 12).toISOString(), name: 'נטע', policyAccepted: true } });
    expect(r.status).toBe(401);
  });
  it('בלי אישור מדיניות: נדחה', async () => {
    custTok = await createSession('customer', '+972547777777');
    const r = await pub('POST', 'book', { cookie: `bym_c=${custTok}`, body: { serviceIds: [A.svc.id], start: at(3, 12).toISOString(), name: 'נטע', policyAccepted: false } });
    expect(r.status).toBe(400);
  });
  it('הזמנה מלאה: נקבע, נשמרה הסכמה למדיניות, דיוור לא מסומן', async () => {
    const r = await pub('POST', 'book', { cookie: `bym_c=${custTok}`, body: { serviceIds: [A.svc.id], start: at(3, 12).toISOString(), name: 'נטע', policyAccepted: true } });
    const d = await r.json();
    expect(r.status).toBe(200);
    expect(d.status).toBe('booked');
    manage = d.manage;
    const cons = await withBusiness(A.biz.id, (q) => q("SELECT kind, granted FROM consents c JOIN customers cu ON cu.id=c.customer_id WHERE cu.phone='+972547777777'"));
    expect(cons.map((x: any) => x.kind)).toContain('cancellation_policy');
    expect(cons.find((x: any) => x.kind === 'marketing')).toBeUndefined();
  });
  it('אותה שעה שוב: 409 עם חלופות', async () => {
    const t2 = await createSession('customer', '+972547777778');
    const r = await pub('POST', 'book', { cookie: `bym_c=${t2}`, body: { serviceIds: [A.svc.id], staffId: A.staff[0].id, start: at(2, 10).toISOString(), name: 'אחר', policyAccepted: true } });
    expect(r.status).toBe(409);
    expect((await r.json()).alternatives.length).toBeGreaterThan(0);
  });
  it('"התורים שלי"', async () => {
    const r = await pub('GET', 'me', { cookie: `bym_c=${custTok}` });
    const d = await r.json();
    expect(d.upcoming).toHaveLength(1);
  });
  it('קישור ניהול: חתימה שגויה נדחית, תקינה מציגה ומבטלת', async () => {
    const u = new URL(manage);
    const id = u.pathname.split('/').pop()!;
    const bad = await MANAGE.GET(req('GET', `/api/manage/${id}?s=xxx`), { params: Promise.resolve({ id }) } as any);
    expect(bad.status).toBe(403);
    const ok = await MANAGE.GET(req('GET', `/api/manage/${id}${u.search}`), { params: Promise.resolve({ id }) } as any);
    expect((await ok.json()).appointment.status).toBe('booked');
    const c = await MANAGE.POST(req('POST', `/api/manage/${id}${u.search}`, { body: { action: 'cancel' } }), { params: Promise.resolve({ id }) } as any);
    expect((await c.json()).status).toBe('cancelled');
    const fs = await withBusiness(A.biz.id, (q) => q.one('SELECT status FROM freed_slots WHERE source_appointment_id=$1', [id]));
    expect(fs.status).toBe('open');
  });
  it('שירות מוסתר לא ניתן להזמנה', async () => {
    const hid = await withBusiness(A.biz.id, (q) => q.one("INSERT INTO services (business_id, name, duration_min, visible) VALUES ($1,'פנימי',30,false) RETURNING id", [A.biz.id]));
    const r = await pub('POST', 'book', { cookie: `bym_c=${custTok}`, body: { serviceIds: [hid.id], start: at(3, 14).toISOString(), name: 'נטע', policyAccepted: true } });
    expect(r.status).toBe(404);
  });
  it('מקדמה: קישור תשלום, תשלום מדומה מאשר את התור', async () => {
    await withBusiness(A.biz.id, (q) => q('UPDATE services SET deposit_agorot=3000 WHERE id=$1', [A.svc.id]));
    const r = await pub('POST', 'book', { cookie: `bym_c=${custTok}`, body: { serviceIds: [A.svc.id], start: at(4, 12).toISOString(), name: 'נטע', policyAccepted: true } });
    const d = await r.json();
    expect(d.status).toBe('pending_deposit');
    // קישור תשלום אחד בלבד לתור (גם זה שנשלח בהודעה וגם זה שבדפדפן)
    const pays = await withBusiness(A.biz.id, (q) => q("SELECT id FROM payments WHERE appointment_id=$1 AND kind='deposit'", [d.id]));
    expect(pays.length).toBe(1);
    const u = new URL(d.payUrl); const id = u.pathname.split('/').pop()!;
    const g = await (await PAY.GET(req('GET', `/api/pay/${id}${u.search}`), { params: Promise.resolve({ id }) } as any)).json();
    expect(g.amount).toBe('₪30');
    const p = await (await PAY.POST(req('POST', `/api/pay/${id}${u.search}`), { params: Promise.resolve({ id }) } as any)).json();
    expect(p.apptStatus).toBe('booked');
    await withBusiness(A.biz.id, (q) => q('UPDATE services SET deposit_agorot=0 WHERE id=$1', [A.svc.id]));
  });
  it('מניפסט PWA ממותג לעסק', async () => {
    const r = await MANIFEST.GET(req('GET', `/b/${slug()}/manifest.webmanifest`), { params: Promise.resolve({ slug: slug() }) });
    const m = await r.json();
    expect(m.name).toBe('סטודיו א');
    expect(m.scope).toBe(`/b/${slug()}/`);
    expect(m.icons.some((i: any) => i.purpose === 'maskable')).toBe(true);
  });
});

describe('ייבוא וייצוא', () => {
  const csv = 'שם מלא,טלפון,אימייל,הערות\nמיכל לוי,052-1112233,m@x.co,אלרגיה לשמן\nמיכל לוי כפול,0521112233,,\nבלי טלפון,abc,,\n"כהן, יוסי",054 222 3344,,"הערה עם ""מרכאות"""\n';
  it('תצוגה מקדימה: תקינות, כפילויות, שורות שנכשלו', async () => {
    const r = await api('owner', 'POST', A.biz.id, 'import', { kind: 'customers', csv });
    expect(r.data.preview).toBe(true);
    expect(r.data.valid).toBe(2);
    expect(r.data.duplicates).toHaveLength(1);
    expect(r.data.failed).toHaveLength(1);
  });
  it('ייבוא בפועל', async () => {
    const r = await api('owner', 'POST', A.biz.id, 'import', { kind: 'customers', csv, commit: true });
    expect(r.data.created).toBe(2);
    const c = await withBusiness(A.biz.id, (q) => q.one("SELECT name, notes_internal FROM customers WHERE phone='+972542223344'"));
    expect(c.name).toBe('כהן, יוסי');
  });
  it('ייבוא תורים ממערכת אחרת (תאריך ישראלי, שעה, שירות)', async () => {
    const d = addDays(todayIn(TZ), 6); const [y, m, dd] = d.split('-');
    const r = await api('owner', 'POST', A.biz.id, 'import', { kind: 'appointments', csv: `תאריך,שעה,שם,טלפון,שירות\n${dd}/${m}/${y},13:00,מיכל לוי,0521112233,תספורת\n${dd}/${m}/${y},13:00,מישהו,0521112299,פדיקור\n`, commit: true });
    expect(r.data.created).toBe(1);
    expect(r.data.failed).toHaveLength(1);
  });
  it('ייצוא CSV (בטוח לאקסל) ו-JSON מלא', async () => {
    await withBusiness(A.biz.id, (q) => q("INSERT INTO customers (business_id, name, phone) VALUES ($1,'=HYPERLINK(\"x\")','+972501231231')", [A.biz.id]));
    const r = await api('owner', 'GET', A.biz.id, 'export?format=csv&table=customers');
    expect(r.headers.get('content-type')).toContain('text/csv');
    expect(r.data).toContain(`"'=HYPERLINK(""x"")"`);
    const j = await api('owner', 'GET', A.biz.id, 'export');
    const parsed = JSON.parse(typeof j.data === 'string' ? j.data : JSON.stringify(j.data));
    expect(parsed.customers.length).toBeGreaterThan(3);
    expect(parsed.appointments.length).toBeGreaterThan(1);
  });
});

describe('תיבת הודעות, מקומות פנויים, דוחות', () => {
  it('תשובה של בעל העסק מעבירה את השיחה למצב אנושי', async () => {
    await (await import('@/server/bot')).handleInbound({ businessId: A.biz.id, from: '+972523334455', text: 'היי' });
    const list = await api('owner', 'GET', A.biz.id, 'inbox');
    const cv = list.data.conversations.find((x: any) => x.peer_phone === '+972523334455');
    const r = await api('owner', 'POST', A.biz.id, `inbox/${cv.id}/reply`, { text: 'היי, כאן דנה' });
    expect(r.status).toBe(200);
    const one = await api('owner', 'GET', A.biz.id, `inbox/${cv.id}`);
    expect(one.data.conversation.mode).toBe('human');
    expect(one.data.messages.at(-1).author).toBe('staff');
  });
  it('"יש לי חור": פתיחת מקום פנוי ידנית', async () => {
    const r = await api('owner', 'POST', A.biz.id, 'freed', { serviceId: A.svc.id, staffId: A.staff[0].id, start: at(1, 15).toISOString() });
    expect(r.status).toBe(200);
    const l = await api('owner', 'GET', A.biz.id, 'freed');
    expect(l.data.slots.some((s: any) => s.id === r.data.id)).toBe(true);
  });
  it('דוח: מספרים הגיוניים', async () => {
    const r = await api('owner', 'GET', A.biz.id, `reports?from=${todayIn(TZ)}&to=${addDays(todayIn(TZ), 10)}`);
    expect(r.status).toBe(200);
    expect(r.data.appointments.total).toBeGreaterThanOrEqual(3);
    expect(r.data.appointments.cancelled).toBeGreaterThanOrEqual(1);
    expect(r.data.rates.utilization).toBeGreaterThan(0);
  });
  it('הגדרות בוט ומאגר ידע', async () => {
    expect((await api('owner', 'PATCH', A.biz.id, 'bot', { canCancel: false })).status).toBe(200);
    const k = await api('owner', 'POST', A.biz.id, 'knowledge', { question: 'יש חניה?', answer: 'כן' });
    expect(k.data.item.id).toBeTruthy();
    const g = await api('manager', 'GET', A.biz.id, 'bot');
    expect(g.data.settings.can_cancel).toBe(false);
  });
});

describe('רקע ו-webhooks', () => {
  it('cron מוגן בסוד', async () => {
    expect((await CRON.GET(new Request(H + '/api/cron/tick'))).status).toBe(401);
    expect((await CRON.GET(new Request(H + '/api/cron/tick', { headers: { authorization: 'Bearer wrong-secret-xx' } }))).status).toBe(401);
  });
  it('תזכורת נשלחת פעם אחת עם כפתורים, ומקדמה שלא שולמה משחררת את השעה', async () => {
    const appt = await withBusiness(A.biz.id, async (q) => {
      await q('UPDATE schedule_rules SET start_min=0, end_min=1440 WHERE resource_id IS NULL');
      const b = await getBusiness(q, A.biz.id);
      const c = await q.one("INSERT INTO customers (business_id, name, phone) VALUES ($1,'תזכורת','+972525550001') RETURNING id", [A.biz.id]);
      const a = await createAppointment(q, b, { kind: 'system' }, { customerId: c.id, serviceIds: [A.svc.id], staffId: A.staff[1].id, start: new Date(Date.now() + 20 * 3600000 + 15 * 60000 - (Date.now() % (15 * 60000))), source: 'staff', staffOverride: true, notify: false });
      await q("UPDATE appointments SET created_at=now() - interval '3 days' WHERE id=$1", [a.id]);
      const c2 = await q.one("INSERT INTO customers (business_id, name, phone) VALUES ($1,'מקדמה','+972525550002') RETURNING id", [A.biz.id]);
      const d = await createAppointment(q, b, { kind: 'system' }, { customerId: c2.id, serviceIds: [A.svc.id], staffId: A.staff[0].id, start: at(5, 9), source: 'staff', notify: false });
      await q("UPDATE appointments SET status='pending_deposit', hold_expires_at=now() - interval '1 minute' WHERE id=$1", [d.id]);
      await q('UPDATE schedule_rules SET start_min=540, end_min=1020 WHERE resource_id IS NULL');
      return { a, d };
    });
    const res = await CRON.GET(new Request(H + '/api/cron/tick', { headers: { authorization: 'Bearer test-cron-secret-123' } }));
    expect(res.status).toBe(200);
    await tick();
    const rem = await withBusiness(A.biz.id, (q) => q("SELECT buttons, status FROM messages WHERE appointment_id=$1 AND kind='reminder'", [appt.a.id]));
    expect(rem).toHaveLength(1);
    expect(rem[0].buttons.map((b: any) => b.id.split(':')[0])).toEqual(['coming', 'change', 'cancel']);
    expect(rem[0].status).toBe('sent');
    const d = await withBusiness(A.biz.id, (q) => q.one('SELECT status FROM appointments WHERE id=$1', [appt.d.id]));
    expect(d.status).toBe('cancelled');
    const hm = await withBusiness(A.biz.id, (q) => q("SELECT 1 FROM messages WHERE appointment_id=$1 AND kind='hold_expired'", [appt.d.id]));
    expect(hm).toHaveLength(1);
    const left = await sendOutbox();
    expect(left.picked).toBe(0);
  });
  it('וואטסאפ נכנס (פורמט Meta) עם תג #slug -> הבוט עונה', async () => {
    const payload = { entry: [{ changes: [{ value: { metadata: { phone_number_id: 'shared' }, messages: [{ from: '972526660001', id: 'wamid.T1', type: 'text', text: { body: `שלום #${A.biz.slug} כמה עולה תספורת?` } }] } }] }] };
    const r = await WA.POST(new Request(H + '/api/webhooks/whatsapp', { method: 'POST', body: JSON.stringify(payload) }));
    expect(r.status).toBe(200);
    const out = await withBusiness(A.biz.id, (q) => q.one("SELECT body FROM messages WHERE to_phone='+972526660001' AND direction='out' ORDER BY created_at DESC LIMIT 1"));
    expect(out.body).toContain('₪80');
  });
  it('שיחה שלא נענתה: מפתח שגוי נדחה, נכון שולח וואטסאפ', async () => {
    const p = { params: Promise.resolve({ bid: A.biz.id }) };
    expect((await CALLS.POST(new Request(`${H}/api/webhooks/calls/${A.biz.id}?key=nope&caller=0527770001`, { method: 'POST' }), p)).status).toBe(403);
    const ok = await CALLS.POST(new Request(`${H}/api/webhooks/calls/${A.biz.id}?key=${callsKey(A.biz.id)}&caller=0527770001`, { method: 'POST' }), p);
    expect(ok.status).toBe(200);
    const m = await withBusiness(A.biz.id, (q) => q.one("SELECT kind FROM messages WHERE to_phone='+972527770001'"));
    expect(m.kind).toBe('missed_call');
  });
});
