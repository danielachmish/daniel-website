import { z } from 'zod';
import type { RouteDef } from './router';
import { ALL, ADMINS, FRONT, isStaffOnly } from '../tenant';
import { body, forbidden, bad, notFound, conflict } from '../http';
import { audit } from '@/lib/db';
import { normalizePhone } from '@/lib/phone';
import { decrypt } from '@/lib/crypto';

const ownCustomerSql = (m: any) => isStaffOnly(m) ? ` AND EXISTS (SELECT 1 FROM appointments a JOIN appointment_items i ON i.appointment_id=a.id WHERE a.customer_id=cu.id AND i.staff_resource_id='${m.staffResourceId}')` : '';

async function assertOwnCustomer(c: any, id: string) {
  if (!isStaffOnly(c.m)) return;
  const ok = await c.q.one('SELECT 1 FROM appointments a JOIN appointment_items i ON i.appointment_id=a.id WHERE a.customer_id=$1 AND i.staff_resource_id=$2 LIMIT 1', [id, c.m.staffResourceId]);
  if (!ok) throw forbidden();
}

const Patch = z.object({
  name: z.string().min(1).max(80).optional(), phone: z.string().optional(), email: z.string().email().nullable().optional(),
  lang: z.enum(['he', 'ar', 'en', 'ru']).optional(), notes: z.string().max(5000).nullable().optional(), tags: z.array(z.string().max(30)).max(20).optional(),
  flag: z.enum(['require_deposit', 'blocked']).nullable().optional(), marketingConsent: z.boolean().optional(),
});

export const customerRoutes: RouteDef[] = [
  { method: 'GET', path: 'customers', roles: ALL, fn: async (c) => {
    const s = (c.url.searchParams.get('q') || '').trim();
    const params: any[] = [];
    let where = 'cu.deleted_at IS NULL AND cu.merged_into IS NULL' + ownCustomerSql(c.m);
    if (c.url.searchParams.get('debt') === '1') where += " AND EXISTS (SELECT 1 FROM appointments a WHERE a.customer_id=cu.id AND a.status='completed' AND a.payment_status IN ('unpaid','partial'))";
    if (s) { params.push(`%${s}%`, `%${s.replace(/\D/g, '').replace(/^0/, '')}%`); where += ` AND (cu.name ILIKE $1 OR ($2 <> '%%' AND cu.phone LIKE $2))`; }
    const rows = await c.q(`SELECT cu.id, cu.name, cu.phone, cu.tags, cu.flag, cu.no_show_count,
      (SELECT max(starts_at) FROM appointments a WHERE a.customer_id=cu.id AND a.status='completed') AS last_visit,
      (SELECT min(starts_at) FROM appointments a WHERE a.customer_id=cu.id AND a.starts_at > now() AND a.status NOT IN ('cancelled','no_show')) AS next_visit
      FROM customers cu WHERE ${where} ORDER BY cu.name LIMIT 200`, params);
    return { customers: rows };
  } },
  { method: 'POST', path: 'customers', roles: FRONT, fn: async (c) => {
    const d = await body(c.req, z.object({ name: z.string().min(1).max(80), phone: z.string(), email: z.string().email().optional(), notes: z.string().max(5000).optional(), marketingConsent: z.boolean().optional() }));
    const phone = normalizePhone(d.phone);
    if (!phone) throw bad('invalid_phone', 'מספר טלפון לא תקין');
    if (await c.q.one('SELECT id FROM customers WHERE phone=$1 AND deleted_at IS NULL AND merged_into IS NULL', [phone])) throw conflict('exists', 'כבר יש לקוח עם המספר הזה');
    const cu = await c.q.one('INSERT INTO customers (business_id, name, phone, email, notes_internal, marketing_consent) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [c.biz.id, d.name, phone, d.email || null, d.notes || null, !!d.marketingConsent]);
    if (d.marketingConsent) await c.q("INSERT INTO consents (business_id, customer_id, kind, granted, channel, text_shown) VALUES ($1,$2,'marketing',true,'staff','הוזן על ידי העסק')", [c.biz.id, cu.id]);
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'customer.create', entity: 'customer', entityId: cu.id });
    return { customer: cu };
  } },
  { method: 'GET', path: 'customers/:id', roles: ALL, fn: async (c) => {
    await assertOwnCustomer(c, c.p.id);
    const cu = await c.q.one('SELECT * FROM customers WHERE id=$1 AND deleted_at IS NULL', [c.p.id]);
    if (!cu) throw notFound('הלקוח לא נמצא');
    const appts = await c.q(`SELECT a.id, a.starts_at, a.status, a.payment_status, a.price_agorot, a.notes, string_agg(s.name, ' + ') AS services,
      (SELECT coalesce(sum(CASE WHEN p.kind='refund' THEN -p.amount_agorot ELSE p.amount_agorot END),0)::int FROM payments p WHERE p.appointment_id=a.id AND p.status='succeeded') AS paid
      FROM appointments a LEFT JOIN appointment_items i ON i.appointment_id=a.id LEFT JOIN services s ON s.id=i.service_id
      WHERE a.customer_id=$1 GROUP BY a.id ORDER BY a.starts_at DESC LIMIT 200`, [c.p.id]);
    const debt = appts.filter((a: any) => a.status === 'completed').reduce((s: number, a: any) => s + Math.max(0, a.price_agorot - a.paid), 0);
    const consents = await c.q('SELECT kind, granted, channel, text_shown, created_at FROM consents WHERE customer_id=$1 ORDER BY created_at DESC', [c.p.id]);
    const files = await c.q('SELECT id, name, created_at FROM customer_files WHERE customer_id=$1 ORDER BY created_at DESC', [c.p.id]);
    // הצהרות בריאות: רק לבעלים, או למי שקיבל הרשאה
    let forms: any[] = [];
    const granted = c.m.role === 'owner' || (c.m.membershipId && (await c.q.one('SELECT 1 FROM data_access_grants WHERE membership_id=$1', [c.m.membershipId])));
    const subs = await c.q('SELECT fs.id, fs.accepted_at, f.name, f.is_health, fs.answers_enc FROM form_submissions fs JOIN forms f ON f.id=fs.form_id WHERE fs.customer_id=$1 ORDER BY fs.accepted_at DESC', [c.p.id]);
    forms = subs.map((s: any) => ({ id: s.id, name: s.name, acceptedAt: s.accepted_at, isHealth: s.is_health, answers: !s.is_health || granted ? JSON.parse(decrypt(s.answers_enc)) : null, locked: s.is_health && !granted }));
    if (forms.some((f) => f.isHealth && f.answers)) await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'health.view', entity: 'customer', entityId: c.p.id });
    return { customer: cu, appointments: appts, debt, consents, files, forms };
  } },
  { method: 'PATCH', path: 'customers/:id', roles: ALL, fn: async (c) => {
    await assertOwnCustomer(c, c.p.id);
    const d = await body(c.req, Patch);
    if (isStaffOnly(c.m) && (d.flag !== undefined || d.phone !== undefined)) throw forbidden();
    const sets: string[] = []; const vals: any[] = [c.p.id];
    const put = (col: string, v: any) => { vals.push(v); sets.push(`${col}=$${vals.length}`); };
    if (d.name !== undefined) put('name', d.name);
    if (d.phone !== undefined) { const p = normalizePhone(d.phone); if (!p) throw bad('invalid_phone', 'מספר טלפון לא תקין'); put('phone', p); }
    if (d.email !== undefined) put('email', d.email);
    if (d.lang !== undefined) put('lang', d.lang);
    if (d.notes !== undefined) put('notes_internal', d.notes);
    if (d.tags !== undefined) put('tags', d.tags);
    if (d.flag !== undefined) put('flag', d.flag);
    if (d.marketingConsent !== undefined) {
      put('marketing_consent', d.marketingConsent);
      await c.q("INSERT INTO consents (business_id, customer_id, kind, granted, channel, text_shown) VALUES ($1,$2,'marketing',$3,'staff','עודכן על ידי העסק')", [c.biz.id, c.p.id, d.marketingConsent]);
    }
    if (!sets.length) return { ok: true };
    const cu = await c.q.one(`UPDATE customers SET ${sets.join(',')} WHERE id=$1 RETURNING *`, vals);
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'customer.update', entity: 'customer', entityId: c.p.id, data: Object.keys(d) });
    return { customer: cu };
  } },
  { method: 'DELETE', path: 'customers/:id', roles: ADMINS, fn: async (c) => {
    await c.q("UPDATE customers SET deleted_at=now(), name='לקוח שנמחק', email=NULL, notes_internal=NULL, phone='deleted:'||id::text WHERE id=$1", [c.p.id]);
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'customer.delete', entity: 'customer', entityId: c.p.id });
    return { ok: true };
  } },
  { method: 'POST', path: 'customers/merge', roles: ADMINS, fn: async (c) => {
    const d = await body(c.req, z.object({ keepId: z.string().uuid(), mergeId: z.string().uuid() }));
    if (d.keepId === d.mergeId) throw bad('same', 'זה אותו לקוח');
    for (const t of ['appointments', 'payments', 'consents', 'form_submissions', 'waitlist_entries', 'customer_files', 'conversations', 'messages', 'slot_offers']) {
      await c.q(`UPDATE ${t} SET customer_id=$1 WHERE customer_id=$2`, [d.keepId, d.mergeId]);
    }
    const m = await c.q.one('SELECT * FROM customers WHERE id=$1', [d.mergeId]);
    await c.q(`UPDATE customers SET notes_internal=concat_ws(E'\n', notes_internal, $2::text), tags=(SELECT array(SELECT DISTINCT unnest(tags || $3::text[]))), no_show_count=no_show_count+$4,
      marketing_consent = marketing_consent OR $5 WHERE id=$1`, [d.keepId, m.notes_internal, m.tags, m.no_show_count, m.marketing_consent]);
    await c.q('UPDATE customers SET merged_into=$1 WHERE id=$2', [d.keepId, d.mergeId]);
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'customer.merge', entity: 'customer', entityId: d.keepId, data: { merged: d.mergeId } });
    return { ok: true };
  } },
  { method: 'GET', path: 'customers-duplicates', roles: ADMINS, fn: async (c) => {
    const rows = await c.q(`SELECT a.id a_id, a.name a_name, a.phone a_phone, b.id b_id, b.name b_name, b.phone b_phone FROM customers a JOIN customers b ON a.id < b.id
      AND a.deleted_at IS NULL AND b.deleted_at IS NULL AND a.merged_into IS NULL AND b.merged_into IS NULL
      AND (lower(trim(a.name)) = lower(trim(b.name)) OR right(a.phone, 9) = right(b.phone, 9) OR (a.email IS NOT NULL AND a.email = b.email)) LIMIT 100`);
    return { pairs: rows };
  } },
];

export const _ownSql = ownCustomerSql;
