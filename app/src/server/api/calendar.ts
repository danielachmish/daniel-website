import { z } from 'zod';
import type { RouteDef } from './router';
import { ALL, ADMINS, isStaffOnly } from '../tenant';
import { body, forbidden, bad, notFound } from '../http';
import { audit } from '@/lib/db';
import { createAppointment, rescheduleAppointment, cancelAppointment, setStatus, updatePrice, availability, slotDto, findOrCreateCustomer, recomputePaymentStatus, whenText } from '../booking';
import { normalizePhone } from '@/lib/phone';
import { todayIn, addDays, zonedTime, fmtTime } from '@/lib/time';
import { enqueue } from '../messages';
import { TPL, render } from '../i18n';
import { issueInvoice } from '../providers/invoices';

const apptSelect = `SELECT a.*, c.name AS customer_name, c.phone AS customer_phone, c.no_show_count, c.flag,
  coalesce(json_agg(json_build_object('id', i.id, 'serviceId', i.service_id, 'service', s.name, 'color', s.color, 'staffId', i.staff_resource_id, 'start', i.starts_at, 'end', i.ends_at, 'price', i.price_agorot) ORDER BY i.starts_at) FILTER (WHERE i.id IS NOT NULL), '[]') AS items,
  (SELECT coalesce(sum(CASE WHEN p.kind='refund' THEN -p.amount_agorot ELSE p.amount_agorot END),0)::int FROM payments p WHERE p.appointment_id=a.id AND p.status='succeeded') AS paid_agorot
  FROM appointments a JOIN customers c ON c.id=a.customer_id LEFT JOIN appointment_items i ON i.appointment_id=a.id LEFT JOIN services s ON s.id=i.service_id`;

async function assertOwnAppt(c: any, id: string) {
  if (!isStaffOnly(c.m)) return;
  const own = await c.q.one('SELECT 1 FROM appointment_items WHERE appointment_id=$1 AND staff_resource_id=$2', [id, c.m.staffResourceId]);
  if (!own) throw forbidden();
}

const NewAppt = z.object({
  customerId: z.string().uuid().optional(),
  newCustomer: z.object({ name: z.string().min(1).max(80), phone: z.string() }).optional(),
  serviceIds: z.array(z.string().uuid()).min(1).max(5),
  staffId: z.string().uuid().nullable().optional(),
  start: z.string(),
  notes: z.string().max(1000).optional(),
  priceOverride: z.number().int().min(0).optional(),
  durationOverride: z.number().int().min(5).max(720).optional(),
});

export const calendarRoutes: RouteDef[] = [
  { method: 'GET', path: 'today', roles: ALL, fn: async (c) => {
    const tz = c.biz.timezone;
    const today = todayIn(tz);
    const from = zonedTime(today, 0, tz), to = zonedTime(addDays(today, 1), 0, tz), to2 = zonedTime(addDays(today, 2), 0, tz);
    const own = isStaffOnly(c.m) ? ` AND EXISTS (SELECT 1 FROM appointment_items x WHERE x.appointment_id=a.id AND x.staff_resource_id='${c.m.staffResourceId}')` : '';
    const appts = await c.q(`${apptSelect} WHERE a.starts_at >= $1 AND a.starts_at < $2 ${own} GROUP BY a.id, c.id ORDER BY a.starts_at`, [from, to]);
    const active = appts.filter((a: any) => !['cancelled', 'no_show'].includes(a.status));
    const tomorrow = await c.q.one(`SELECT count(*)::int n FROM appointments a WHERE starts_at >= $1 AND starts_at < $2 AND status NOT IN ('cancelled','no_show') ${own}`, [to, to2]);
    const attention: any[] = [];
    const deadline = new Date(Date.now() + c.biz.s.reminders.confirmDeadlineHours * 3600000);
    for (const a of active) {
      if (a.status === 'booked' && new Date(a.starts_at) <= deadline && new Date(a.starts_at) > new Date()) attention.push({ kind: 'unconfirmed', appointmentId: a.id, title: `${a.customer_name} לא אישר/ה הגעה`, sub: fmtTime(a.starts_at, tz), action: 'call', phone: a.customer_phone });
    }
    if (!isStaffOnly(c.m)) {
      for (const a of await c.q(`${apptSelect} WHERE a.status='pending_approval' AND a.starts_at > now() GROUP BY a.id, c.id ORDER BY a.starts_at LIMIT 20`)) attention.push({ kind: 'approval', appointmentId: a.id, title: `בקשת תור: ${a.customer_name}`, sub: whenText(c.biz, a.starts_at), action: 'approve' });
      for (const cv of await c.q("SELECT cv.id, cv.attention_reason, coalesce(cu.name, cv.peer_phone) AS name FROM conversations cv LEFT JOIN customers cu ON cu.id=cv.customer_id WHERE cv.needs_attention ORDER BY cv.last_message_at DESC LIMIT 20")) attention.push({ kind: 'handoff', conversationId: cv.id, title: `${cv.name} צריך/ה מענה אישי`, sub: cv.attention_reason || 'הבוט העביר אליך', action: 'reply' });
      for (const a of await c.q(`${apptSelect} WHERE a.attention IS NOT NULL AND a.starts_at > now() - interval '7 days' GROUP BY a.id, c.id LIMIT 20`)) attention.push({ kind: 'appt_attention', appointmentId: a.id, title: a.attention.startsWith('late_cancel_fee') ? `ביטול מאוחר: ${a.customer_name}` : a.attention === 'deposit_after_release' ? `מקדמה הגיעה אחרי שחרור: ${a.customer_name}` : `${a.customer_name}: דורש טיפול`, sub: whenText(c.biz, a.starts_at), action: 'open' });
      const debts = await c.q.one("SELECT count(*)::int n, coalesce(sum(a.price_agorot - coalesce((SELECT sum(amount_agorot) FROM payments p WHERE p.appointment_id=a.id AND p.status='succeeded' AND p.kind<>'refund'),0)),0)::int amt FROM appointments a WHERE a.status='completed' AND a.payment_status IN ('unpaid','partial')");
      if (debts.n) attention.push({ kind: 'debts', title: `${debts.n} תורים עם חוב`, sub: `סה״כ ₪${debts.amt / 100}`, action: 'debts' });
    }
    const revenueExpected = active.reduce((s: number, a: any) => s + a.price_agorot, 0);
    const revenueToday = await c.q.one(`SELECT coalesce(sum(CASE WHEN kind='refund' THEN -amount_agorot ELSE amount_agorot END),0)::int v FROM payments WHERE status='succeeded' AND created_at >= $1 AND created_at < $2`, [from, to]);
    const filled = await c.q.one("SELECT count(*)::int n, coalesce(sum(value_agorot),0)::int v FROM freed_slots WHERE status='filled' AND starts_at >= $1 AND starts_at < $2", [from, to]);
    return {
      date: today, appointments: appts, attention,
      stats: {
        count: active.length,
        confirmed: active.filter((a: any) => ['confirmed', 'arrived', 'completed'].includes(a.status)).length,
        revenueExpected, revenueToday: isStaffOnly(c.m) ? null : revenueToday.v,
        noShows: appts.filter((a: any) => a.status === 'no_show').length,
        filled: filled.n, filledValue: filled.v, tomorrow: tomorrow.n,
      },
      next: active.find((a: any) => new Date(a.ends_at) > new Date()) || null,
    };
  } },

  { method: 'GET', path: 'appointments', roles: ALL, fn: async (c) => {
    const from = new Date(c.url.searchParams.get('from') || Date.now());
    const to = new Date(c.url.searchParams.get('to') || Date.now() + 7 * 86400000);
    if (to.getTime() - from.getTime() > 62 * 86400000) throw bad('range', 'טווח ארוך מדי');
    const params: any[] = [from, to];
    let where = 'a.starts_at < $2 AND a.ends_at > $1';
    if (isStaffOnly(c.m)) { params.push(c.m.staffResourceId); where += ` AND EXISTS (SELECT 1 FROM appointment_items x WHERE x.appointment_id=a.id AND x.staff_resource_id=$${params.length})`; }
    if (c.url.searchParams.get('cancelled') !== '1') where += " AND a.status NOT IN ('cancelled')";
    const appts = await c.q(`${apptSelect} WHERE ${where} GROUP BY a.id, c.id ORDER BY a.starts_at`, params);
    const blocks = await c.q('SELECT id, resource_id, starts_at, ends_at, reason, source FROM time_off WHERE starts_at < $2 AND ends_at > $1', [from, to]);
    return { appointments: appts, blocks };
  } },

  { method: 'GET', path: 'appointments/:id', roles: ALL, fn: async (c) => {
    await assertOwnAppt(c, c.p.id);
    const a = await c.q.one(`${apptSelect} WHERE a.id=$1 GROUP BY a.id, c.id`, [c.p.id]);
    if (!a) throw notFound('התור לא נמצא');
    const payments = await c.q('SELECT id, amount_agorot, method, kind, status, invoice_url, pay_url, created_at FROM payments WHERE appointment_id=$1 ORDER BY created_at', [c.p.id]);
    const history = await c.q("SELECT action, actor_kind, data, created_at FROM audit_log WHERE entity='appointment' AND entity_id=$1 ORDER BY created_at", [c.p.id]);
    const messages = await c.q('SELECT kind, channel, status, created_at FROM messages WHERE appointment_id=$1 ORDER BY created_at', [c.p.id]);
    return { appointment: a, payments, history, messages };
  } },

  { method: 'POST', path: 'appointments', roles: ALL, fn: async (c) => {
    const d = await body(c.req, NewAppt);
    if (isStaffOnly(c.m)) {
      if (!c.m.canSelfBook) throw forbidden('אין לך הרשאה לקבוע תורים');
      d.staffId = c.m.staffResourceId;
    }
    let customerId = d.customerId;
    if (!customerId) {
      if (!d.newCustomer) throw bad('customer', 'צריך לבחור לקוח');
      const phone = normalizePhone(d.newCustomer.phone);
      if (!phone) throw bad('invalid_phone', 'מספר טלפון לא תקין');
      customerId = (await findOrCreateCustomer(c.q, c.biz.id, phone, d.newCustomer.name)).id;
    }
    const a = await createAppointment(c.q, c.biz, c.actor, { customerId: customerId!, serviceIds: d.serviceIds, staffId: d.staffId, start: d.start, source: 'staff', notes: d.notes, priceOverrideAgorot: d.priceOverride, durationOverrideMin: d.durationOverride, staffOverride: true });
    return { appointment: a };
  } },

  { method: 'PATCH', path: 'appointments/:id', roles: ALL, fn: async (c) => {
    const d = await body(c.req, z.object({
      action: z.enum(['reschedule', 'status', 'price', 'notes', 'cancel']),
      version: z.number().int().optional(),
      start: z.string().optional(), staffId: z.string().uuid().nullable().optional(),
      status: z.enum(['confirmed', 'arrived', 'completed', 'no_show', 'booked']).optional(),
      price: z.number().int().min(0).optional(), notes: z.string().max(2000).optional(),
      reason: z.string().max(300).optional(), waiveFee: z.boolean().optional(), notify: z.boolean().optional(),
    }));
    await assertOwnAppt(c, c.p.id);
    if (isStaffOnly(c.m) && ['reschedule', 'cancel', 'price'].includes(d.action) && !c.m.canSelfBook) throw forbidden();
    if (isStaffOnly(c.m) && d.staffId && d.staffId !== c.m.staffResourceId) throw forbidden();
    let r: any;
    if (d.action === 'reschedule') r = await rescheduleAppointment(c.q, c.biz, c.actor, c.p.id, { start: d.start!, staffId: d.staffId, version: d.version, staffOverride: true, notify: d.notify });
    else if (d.action === 'status') r = await setStatus(c.q, c.biz, c.actor, c.p.id, d.status!, d.version);
    else if (d.action === 'price') { if (c.m.role === 'staff' && !c.m.canSelfBook) throw forbidden(); r = await updatePrice(c.q, c.biz, c.actor, c.p.id, d.price!, d.version); }
    else if (d.action === 'notes') { r = await c.q.one('UPDATE appointments SET notes=$2, updated_at=now() WHERE id=$1 RETURNING *', [c.p.id, d.notes ?? '']); }
    else r = await cancelAppointment(c.q, c.biz, c.actor, c.p.id, { by: 'business', reason: d.reason, version: d.version, notify: d.notify, waiveFee: true });
    return { appointment: r };
  } },

  { method: 'POST', path: 'appointments/:id/pay', roles: ALL, fn: async (c) => {
    const d = await body(c.req, z.object({ amount: z.number().int().min(0), method: z.enum(['cash', 'card_link', 'bit', 'transfer', 'other', 'unpaid']), complete: z.boolean().default(true), refund: z.boolean().optional() }));
    await assertOwnAppt(c, c.p.id);
    if (d.refund && !['owner', 'manager'].includes(c.m.role)) throw forbidden('רק בעלים או מנהל יכולים לזכות');
    const a = await c.q.one('SELECT * FROM appointments WHERE id=$1', [c.p.id]);
    if (!a) throw notFound();
    let invoice: any = null;
    if (d.method !== 'unpaid' && d.amount > 0) {
      const pay = await c.q.one(`INSERT INTO payments (business_id, appointment_id, customer_id, amount_agorot, method, kind, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,'succeeded',$7) RETURNING id`, [c.biz.id, a.id, a.customer_id, d.amount, d.method, d.refund ? 'refund' : 'payment', c.m.userId]);
      const cust = await c.q.one('SELECT name, phone FROM customers WHERE id=$1', [a.customer_id]);
      invoice = await issueInvoice(c.biz.s, { businessName: c.biz.name, customerName: cust.name, customerPhone: cust.phone, amountAgorot: d.amount, description: 'שירות', method: d.method });
      if (invoice.url) await c.q('UPDATE payments SET invoice_url=$2 WHERE id=$1', [pay.id, invoice.url]);
      await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: d.refund ? 'payment.refund' : 'payment.create', entity: 'payment', entityId: pay.id, data: { amount: d.amount, method: d.method } });
    }
    if (d.complete && ['booked', 'confirmed', 'arrived'].includes(a.status)) await setStatus(c.q, c.biz, c.actor, a.id, 'completed');
    const ps = await recomputePaymentStatus(c.q, a.id);
    return { payment: ps, invoice };
  } },

  { method: 'GET', path: 'availability', roles: ALL, fn: async (c) => {
    const sp = c.url.searchParams;
    const serviceIds = (sp.get('services') || '').split(',').filter(Boolean);
    let staffId = sp.get('staff') || null;
    if (isStaffOnly(c.m)) staffId = c.m.staffResourceId;
    const { days } = await availability(c.q, c.biz, { serviceIds, staffId, fromDate: sp.get('from') || undefined, days: Number(sp.get('days') || 7), staffOverride: sp.get('override') === '1', ignoreAppointmentId: sp.get('ignore') || undefined });
    return { days: days.map((d) => ({ date: d.date, slots: d.slots.map(slotDto) })) };
  } },

  { method: 'POST', path: 'blocks', roles: ALL, fn: async (c) => {
    const d = await body(c.req, z.object({ resourceId: z.string().uuid().nullable(), start: z.string(), end: z.string(), reason: z.string().max(200).optional() }));
    if (isStaffOnly(c.m)) { if (!c.m.canSelfBook || d.resourceId !== c.m.staffResourceId) throw forbidden(); }
    if (new Date(d.end) <= new Date(d.start)) throw bad('range', 'שעת הסיום לפני ההתחלה');
    const b = await c.q.one('INSERT INTO time_off (business_id, resource_id, starts_at, ends_at, reason) VALUES ($1,$2,$3,$4,$5) RETURNING *', [c.biz.id, d.resourceId, d.start, d.end, d.reason || null]);
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'block.create', entity: 'time_off', entityId: b.id });
    return { block: b };
  } },
  { method: 'DELETE', path: 'blocks/:id', roles: ALL, fn: async (c) => {
    const b = await c.q.one('SELECT * FROM time_off WHERE id=$1', [c.p.id]);
    if (!b) throw notFound();
    if (isStaffOnly(c.m) && (!c.m.canSelfBook || b.resource_id !== c.m.staffResourceId)) throw forbidden();
    await c.q('DELETE FROM time_off WHERE id=$1', [c.p.id]);
    return { ok: true };
  } },

  // ביטול חירום: כל התורים בטווח, עם הודעה ללקוחות
  { method: 'POST', path: 'emergency-cancel', roles: ADMINS, fn: async (c) => {
    const d = await body(c.req, z.object({ from: z.string(), to: z.string(), message: z.string().max(500).optional(), dryRun: z.boolean().optional() }));
    const list = await c.q("SELECT id FROM appointments WHERE starts_at >= $1 AND starts_at < $2 AND status IN ('pending_approval','pending_deposit','booked','confirmed') ORDER BY starts_at", [d.from, d.to]);
    if (d.dryRun) return { count: list.length };
    for (const a of list) {
      const r = await cancelAppointment(c.q, c.biz, c.actor, a.id, { by: 'business', reason: 'emergency', notify: !d.message, fill: false });
      if (d.message) {
        const cust = await c.q.one('SELECT id, phone, lang FROM customers WHERE id=$1', [r.customer_id]);
        await enqueue(c.q, { businessId: c.biz.id, customerId: cust.id, appointmentId: a.id, to: cust.phone, kind: 'emergency', urgent: true, body: `${c.biz.name}: ${d.message}\nהתור שלך ${whenText(c.biz, r.starts_at)} בוטל.` });
      }
    }
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'emergency.cancel', entity: 'business', entityId: c.biz.id, data: { from: d.from, to: d.to, count: list.length } });
    return { cancelled: list.length };
  } },

  // "אני מאחר/ת": הודעה ללקוחות הבאים של היום
  { method: 'POST', path: 'running-late', roles: ALL, fn: async (c) => {
    const d = await body(c.req, z.object({ minutes: z.number().int().min(5).max(180), staffId: z.string().uuid().nullable().optional() }));
    const staffId = isStaffOnly(c.m) ? c.m.staffResourceId : d.staffId || null;
    const tz = c.biz.timezone;
    const end = zonedTime(addDays(todayIn(tz), 1), 0, tz);
    const params: any[] = [end];
    let extra = '';
    if (staffId) { params.push(staffId); extra = ' AND EXISTS (SELECT 1 FROM appointment_items x WHERE x.appointment_id=a.id AND x.staff_resource_id=$2)'; }
    const list = await c.q(`SELECT a.id, a.starts_at, cu.id cid, cu.phone, cu.lang FROM appointments a JOIN customers cu ON cu.id=a.customer_id WHERE a.starts_at > now() AND a.starts_at < $1 AND a.status IN ('booked','confirmed') ${extra} ORDER BY a.starts_at`, params);
    for (const a of list) await enqueue(c.q, { businessId: c.biz.id, customerId: a.cid, appointmentId: a.id, to: a.phone, kind: 'running_late', urgent: true, lang: a.lang, body: render(TPL.running_late, a.lang, { biz: c.biz.name, minutes: d.minutes, time: fmtTime(a.starts_at, tz) }) });
    return { notified: list.length };
  } },
];

