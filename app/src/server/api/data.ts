// ייבוא (לקוחות ותורים מקובץ CSV / אקסל ששמור כ-CSV / ייצוא של מערכת אחרת) וייצוא מלא של כל הנתונים
import { z } from 'zod';
import type { RouteDef } from './router';
import { ADMINS } from '../tenant';
import { body, bad } from '../http';
import { audit } from '@/lib/db';
import { parseCsv, toCsv } from '@/lib/csv';
import { normalizePhone } from '@/lib/phone';
import { decrypt } from '@/lib/crypto';
import { createAppointment, findOrCreateCustomer } from '../booking';
import { zonedTime } from '@/lib/time';

// זיהוי עמודות לפי שמות נפוצים בעברית, אנגלית ובמערכות תורים מוכרות
const COLS: Record<string, RegExp> = {
  name: /^(שם( מלא)?|שם לקוח|לקוח|name|full ?name|customer|client)$/i,
  first: /^(שם פרטי|first ?name)$/i,
  last: /^(שם משפחה|last ?name|surname)$/i,
  phone: /^(טלפון|נייד|טלפון נייד|מספר טלפון|פלאפון|phone|mobile|cell|phone number|tel)$/i,
  email: /^(אימייל|מייל|דוא"?ל|email|e-mail)$/i,
  notes: /^(הערות|הערה|notes?|comments?)$/i,
  tags: /^(תגיות|tags?|קבוצה|group)$/i,
  date: /^(תאריך|date|יום)$/i,
  time: /^(שעה|time|start|התחלה)$/i,
  service: /^(שירות|טיפול|service|treatment)$/i,
  staff: /^(עובד|עובדת|איש צוות|staff|employee|provider)$/i,
  price: /^(מחיר|price|amount|סכום)$/i,
};

function mapHeader(h: string[]) {
  const m: Record<string, number> = {};
  h.forEach((col, i) => { for (const [k, re] of Object.entries(COLS)) if (m[k] === undefined && re.test(col.replace(/[*:]/g, '').trim())) m[k] = i; });
  return m;
}

function parseDate(s: string): string | null {
  s = s.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/); // בישראל: יום/חודש/שנה
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  return null;
}
function parseTime(s: string): number | null {
  const m = s.trim().match(/(\d{1,2})[:.](\d{2})/);
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return +m[1] * 60 + +m[2];
}

const ImportReq = z.object({
  kind: z.enum(['customers', 'appointments']),
  csv: z.string().min(1).max(5_000_000),
  mapping: z.record(z.string(), z.number().int().min(0)).optional(),
  commit: z.boolean().default(false), // false = תצוגה מקדימה בלבד
});

export const dataRoutes: RouteDef[] = [
  { method: 'POST', path: 'import', roles: ADMINS, fn: async (c) => {
    const d = await body(c.req, ImportReq);
    const rows = parseCsv(d.csv);
    if (rows.length < 2) throw bad('empty', 'הקובץ ריק או שאין בו שורת כותרות');
    if (rows.length > 20001) throw bad('too_big', 'עד 20,000 שורות בכל ייבוא');
    const header = rows[0];
    const map = { ...mapHeader(header), ...(d.mapping || {}) };
    if (map.phone === undefined) return { needMapping: true, header, detected: map, sample: rows.slice(1, 6) };
    const get = (r: string[], k: string) => (map[k] !== undefined ? (r[map[k]] || '').trim() : '');

    const ok: any[] = [], failed: { row: number; reason: string; data: string[] }[] = [], dups: any[] = [];
    const seen = new Set<string>();
    const services = d.kind === 'appointments' ? await c.q('SELECT id, name, duration_min, price_agorot FROM services WHERE active') : [];
    const staff = d.kind === 'appointments' ? await c.q("SELECT id, name FROM resources WHERE kind='staff' AND active") : [];
    rows.slice(1).forEach((r, i) => {
      const rowNo = i + 2;
      const phone = normalizePhone(get(r, 'phone'));
      const name = get(r, 'name') || [get(r, 'first'), get(r, 'last')].filter(Boolean).join(' ');
      if (!phone) return failed.push({ row: rowNo, reason: 'טלפון לא תקין', data: r });
      if (d.kind === 'customers') {
        if (seen.has(phone)) return dups.push({ row: rowNo, phone, name, reason: 'מופיע פעמיים בקובץ' });
        seen.add(phone);
        const email = get(r, 'email');
        ok.push({ row: rowNo, phone, name: name || phone, email: /.+@.+\..+/.test(email) ? email : null, notes: get(r, 'notes') || null, tags: get(r, 'tags') ? get(r, 'tags').split(/[|;,]/).map((t) => t.trim()).filter(Boolean).slice(0, 20) : [] });
      } else {
        const date = parseDate(get(r, 'date')); const tm = parseTime(get(r, 'time'));
        if (!date || tm === null) return failed.push({ row: rowNo, reason: 'תאריך או שעה לא תקינים', data: r });
        const sname = get(r, 'service');
        const svc = services.find((s: any) => s.name === sname) || services.find((s: any) => sname && (s.name.includes(sname) || sname.includes(s.name)));
        if (!svc) return failed.push({ row: rowNo, reason: `שירות לא מוכר: "${sname}" (צריך להוסיף אותו קודם בהגדרות)`, data: r });
        const st = get(r, 'staff') ? staff.find((s: any) => s.name === get(r, 'staff')) : null;
        const price = get(r, 'price') ? Math.round(parseFloat(get(r, 'price').replace(/[^\d.]/g, '')) * 100) : null;
        ok.push({ row: rowNo, phone, name: name || phone, date, timeMin: tm, serviceId: svc.id, serviceName: svc.name, staffId: st?.id || null, price: Number.isFinite(price) ? price : null });
      }
    });
    // כפילויות מול לקוחות קיימים
    const existing = new Set((await c.q('SELECT phone FROM customers WHERE deleted_at IS NULL AND merged_into IS NULL')).map((x: any) => x.phone));
    if (d.kind === 'customers') for (const x of ok) if (existing.has(x.phone)) dups.push({ row: x.row, phone: x.phone, name: x.name, reason: 'כבר קיים — יעודכנו רק פרטים חסרים' });

    if (!d.commit) return { preview: true, header, mapping: map, total: rows.length - 1, valid: ok.length, duplicates: dups, failed: failed.slice(0, 500), sample: ok.slice(0, 10) };

    let created = 0, updated = 0;
    const commitFailed = [...failed];
    for (const x of ok) {
      await c.q('SAVEPOINT imp');
      try {
        if (d.kind === 'customers') {
          if (existing.has(x.phone)) {
            await c.q(`UPDATE customers SET name=CASE WHEN name=phone THEN $2 ELSE name END, email=coalesce(email,$3), notes_internal=coalesce(notes_internal,$4),
              tags=(SELECT array(SELECT DISTINCT unnest(tags || $5::text[]))) WHERE phone=$1 AND deleted_at IS NULL AND merged_into IS NULL`, [x.phone, x.name, x.email, x.notes, x.tags]);
            updated++;
          } else {
            await c.q('INSERT INTO customers (business_id, name, phone, email, notes_internal, tags) VALUES ($1,$2,$3,$4,$5,$6)', [c.biz.id, x.name, x.phone, x.email, x.notes, x.tags]);
            created++;
          }
        } else {
          const cu = await findOrCreateCustomer(c.q, c.biz.id, x.phone, x.name);
          await createAppointment(c.q, c.biz, c.actor, { customerId: cu.id, serviceIds: [x.serviceId], staffId: x.staffId, start: zonedTime(x.date, x.timeMin, c.biz.timezone), source: 'import', staffOverride: true, notify: false, skipDeposit: true, priceOverrideAgorot: x.price });
          created++;
        }
        await c.q('RELEASE SAVEPOINT imp');
      } catch (e: any) {
        await c.q('ROLLBACK TO SAVEPOINT imp');
        commitFailed.push({ row: x.row, reason: e.code === '23P01' || e.code === 'slot_taken' ? 'חופף לתור אחר' : (e.message || 'שגיאה'), data: [] });
      }
    }
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'import.' + d.kind, entity: 'business', entityId: c.biz.id, data: { created, updated, failed: commitFailed.length } });
    return { ok: true, created, updated, failed: commitFailed.slice(0, 500) };
  } },

  // ייצוא: הנתונים שלך שייכים לך. JSON מלא, או CSV לטבלה אחת
  { method: 'GET', path: 'export', roles: ['owner'], raw: true, fn: async (c) => {
    const fmt = c.url.searchParams.get('format') || 'json';
    const table = c.url.searchParams.get('table') || 'customers';
    const stamp = new Date().toISOString().slice(0, 10);
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'export', entity: 'business', entityId: c.biz.id, data: { fmt, table } });
    const Q: Record<string, string> = {
      customers: 'SELECT id, name, phone, email, lang, tags, notes_internal AS notes, no_show_count, flag, marketing_consent, created_at FROM customers WHERE deleted_at IS NULL AND merged_into IS NULL ORDER BY name',
      appointments: `SELECT a.id, a.starts_at, a.ends_at, a.status, a.payment_status, a.price_agorot/100.0 AS price, a.source, a.notes, cu.name AS customer, cu.phone,
        (SELECT string_agg(s.name, ' + ') FROM appointment_items i JOIN services s ON s.id=i.service_id WHERE i.appointment_id=a.id) AS services,
        (SELECT string_agg(DISTINCT r.name, ', ') FROM appointment_items i JOIN resources r ON r.id=i.staff_resource_id WHERE i.appointment_id=a.id) AS staff
        FROM appointments a JOIN customers cu ON cu.id=a.customer_id ORDER BY a.starts_at`,
      payments: 'SELECT p.id, p.created_at, p.amount_agorot/100.0 AS amount, p.method, p.kind, p.status, p.invoice_url, cu.name AS customer, p.appointment_id FROM payments p JOIN customers cu ON cu.id=p.customer_id ORDER BY p.created_at',
      services: 'SELECT id, name, duration_min, price_agorot/100.0 AS price, deposit_agorot/100.0 AS deposit, visible FROM services WHERE active ORDER BY sort',
    };
    if (fmt === 'csv') {
      if (!Q[table]) throw bad('table', 'טבלה לא מוכרת');
      return new Response(toCsv(await c.q(Q[table])), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${table}-${stamp}.csv"` } });
    }
    const all: Record<string, unknown> = { exportedAt: new Date().toISOString(), business: { name: c.biz.name, slug: c.biz.slug, address: c.biz.address, city: c.biz.city, settings: c.biz.settings } };
    for (const [k, sql] of Object.entries(Q)) all[k] = await c.q(sql);
    for (const t of ['resources', 'schedule_rules', 'time_off', 'service_performers', 'waitlist_entries', 'consents', 'knowledge_items', 'forms']) all[t] = await c.q(`SELECT * FROM ${t}`);
    // טפסים מפוענחים (רק בעל העסק מורשה לייצוא, והפעולה נרשמת ביומן)
    const subs = await c.q('SELECT fs.id, fs.customer_id, fs.form_id, fs.accepted_at, fs.answers_enc FROM form_submissions fs');
    all.form_submissions = subs.map((s: any) => { let answers = null; try { answers = JSON.parse(decrypt(s.answers_enc)); } catch { /* מפתח ישן */ } return { id: s.id, customerId: s.customer_id, formId: s.form_id, acceptedAt: s.accepted_at, answers }; });
    all.messages = await c.q('SELECT conversation_id, direction, author, channel, to_phone, body, status, created_at FROM messages ORDER BY created_at');
    return new Response(JSON.stringify(all, null, 1), { headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="beyoman-${c.biz.slug}-${stamp}.json"` } });
  } },
];
