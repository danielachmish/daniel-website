// לוגיקת התורים: זמינות, קביעה, הזזה, ביטול, מצבים. כל פעולה בטרנזקציה אחת,
// והמסד עצמו חוסם הזמנה כפולה (אילוץ no_double_booking).
import { audit, type Q } from '@/lib/db';
import { computeAvailability, pickSuggestions, type AvailabilityInput, type ServiceIn, type Slot } from '@/lib/availability';
import { closures } from '@/lib/jewish-calendar';
import { addDays, localParts, todayIn, fmtTime, fmtDayHe } from '@/lib/time';
import { shekel } from '@/lib/money';
import { settingsOf, maxLegalCancelFee, type BizSettings } from './settings';
import { enqueue } from './messages';
import { TPL, BTN, render, type Lang } from './i18n';
import { manageLink, bookLink } from './links';
import { createPaymentLink } from './providers/payments';
import { bad, conflict, notFound, forbidden } from './http';

export type Actor = { kind: 'user' | 'customer' | 'bot' | 'system'; id?: string | null };

export async function getBusiness(q: Q, businessId: string) {
  const b = await q.one('SELECT * FROM businesses WHERE id=$1', [businessId]);
  if (!b) throw notFound('העסק לא נמצא');
  return { ...b, s: settingsOf(b.settings) as BizSettings };
}
export type Biz = Awaited<ReturnType<typeof getBusiness>>;

export async function loadServices(q: Q, serviceIds: string[]): Promise<(ServiceIn & { name: string; price: number; deposit: number; visible: boolean })[]> {
  if (!serviceIds.length) throw bad('no_service', 'צריך לבחור שירות');
  const rows = await q('SELECT * FROM services WHERE id = ANY($1) AND active', [serviceIds]);
  const perf = await q('SELECT service_id, resource_id, duration_min, price_agorot FROM service_performers sp JOIN resources r ON r.id=sp.resource_id AND r.active WHERE service_id = ANY($1)', [serviceIds]);
  const reqs = await q('SELECT service_id, resource_id FROM service_requirements WHERE service_id = ANY($1)', [serviceIds]);
  return serviceIds.map((id) => {
    const s = rows.find((r: any) => r.id === id);
    if (!s) throw bad('service_not_found', 'השירות לא נמצא');
    return {
      id, name: s.name, price: s.price_agorot, deposit: s.deposit_agorot, visible: s.visible,
      durationMin: s.duration_min, bufferBeforeMin: s.buffer_before_min, bufferAfterMin: s.buffer_after_min,
      performers: perf.filter((p: any) => p.service_id === id).map((p: any) => ({ resourceId: p.resource_id, durationMin: p.duration_min, priceAgorot: p.price_agorot })),
      requirements: reqs.filter((r: any) => r.service_id === id).map((r: any) => r.resource_id),
    };
  });
}

export async function buildInput(q: Q, biz: Biz, services: ServiceIn[], opts: { fromDate: string; days: number; staffId?: string | null; ignoreAppointmentId?: string; staffOverride?: boolean; now?: Date }): Promise<AvailabilityInput> {
  const resources = await q("SELECT id, kind, quantity, name FROM resources WHERE active");
  const rules = await q('SELECT resource_id, weekday, start_min, end_min FROM schedule_rules');
  const from = new Date(new Date(opts.fromDate + 'T00:00:00Z').getTime() - 86400000);
  const to = new Date(new Date(addDays(opts.fromDate, opts.days) + 'T00:00:00Z').getTime() + 86400000);
  const blocks = await q('SELECT resource_id, starts_at, ends_at FROM time_off WHERE ends_at > $1 AND starts_at < $2', [from, to]);
  const bookings = await q('SELECT resource_id, unit_no, lower(during) s, upper(during) e, appointment_id FROM resource_bookings WHERE active AND during && tstzrange($1,$2)', [from, to]);
  const b = biz.s.booking;
  return {
    tz: biz.timezone,
    now: opts.now || new Date(),
    settings: opts.staffOverride
      ? { slotStepMin: 5, minNoticeMin: -24 * 60 * 365, maxAdvanceDays: 3650, closedShabbat: biz.s.closedShabbat, avoidGaps: b.avoidGaps }
      : { slotStepMin: b.slotStepMin, minNoticeMin: b.minNoticeMin, maxAdvanceDays: b.maxAdvanceDays, closedShabbat: biz.s.closedShabbat, avoidGaps: b.avoidGaps },
    resources: resources.map((r: any) => ({ id: r.id, kind: r.kind, quantity: r.quantity, name: r.name })),
    rules: rules.map((r: any) => ({ resourceId: r.resource_id, weekday: r.weekday, startMin: r.start_min, endMin: r.end_min })),
    blocks: blocks.map((r: any) => ({ resourceId: r.resource_id, start: new Date(r.starts_at), end: new Date(r.ends_at) })),
    bookings: bookings.map((r: any) => ({ resourceId: r.resource_id, unitNo: r.unit_no, start: new Date(r.s), end: new Date(r.e), appointmentId: r.appointment_id })),
    closures: biz.s.closedShabbat ? closures(from, to, biz.city) : [],
    services,
    staffId: opts.staffId || null,
    fromDate: opts.fromDate,
    days: opts.days,
    ignoreAppointmentId: opts.ignoreAppointmentId,
  };
}

export async function availability(q: Q, biz: Biz, a: { serviceIds: string[]; staffId?: string | null; fromDate?: string; days?: number; staffOverride?: boolean; ignoreAppointmentId?: string }) {
  const services = await loadServices(q, a.serviceIds);
  const fromDate = a.fromDate || todayIn(biz.timezone);
  const inp = await buildInput(q, biz, services, { fromDate, days: Math.min(a.days || 14, 62), staffId: a.staffId, staffOverride: a.staffOverride, ignoreAppointmentId: a.ignoreAppointmentId });
  return { days: computeAvailability(inp), services };
}

function nearestAlternatives(days: ReturnType<typeof computeAvailability>, target: Date, n = 3): Slot[] {
  return days.flatMap((d) => d.slots).sort((a, b) => Math.abs(a.start.getTime() - target.getTime()) - Math.abs(b.start.getTime() - target.getTime()) || a.deadMin - b.deadMin).slice(0, n).sort((a, b) => a.start.getTime() - b.start.getTime());
}

export const slotDto = (s: Slot) => ({ start: s.start.toISOString(), end: s.end.toISOString(), best: s.best, staffId: s.items[0]?.staffId ?? null });

export function whenText(biz: { timezone: string }, at: Date | string) {
  return `${fmtDayHe(at, biz.timezone)} ב-${fmtTime(at, biz.timezone)}`;
}

export type CreateReq = {
  customerId: string;
  serviceIds: string[];
  staffId?: string | null;
  start: string | Date;
  source: 'page' | 'bot' | 'staff' | 'import' | 'fill';
  notes?: string | null;
  priceOverrideAgorot?: number | null;
  durationOverrideMin?: number | null;
  staffOverride?: boolean; // צוות יכול לקבוע מחוץ לכללי ההזמנה (אבל לא על תור קיים)
  notify?: boolean;
  skipDeposit?: boolean;
};

export async function createAppointment(q: Q, biz: Biz, actor: Actor, r: CreateReq) {
  const start = new Date(r.start);
  if (isNaN(start.getTime())) throw bad('invalid_start', 'שעה לא תקינה');
  const cust = await q.one('SELECT * FROM customers WHERE id=$1 AND deleted_at IS NULL', [r.customerId]);
  if (!cust) throw notFound('הלקוח לא נמצא');
  const selfService = r.source === 'page' || r.source === 'bot';
  if (selfService) {
    if (!biz.s.booking.selfBooking) throw forbidden('העסק לא מקבל כרגע הזמנות עצמיות');
    if (cust.flag === 'blocked') throw forbidden('לא ניתן לקבוע תור אונליין. צרו קשר עם העסק');
  }
  const services = await loadServices(q, r.serviceIds);
  if (selfService && services.some((s) => !s.visible)) throw bad('service_hidden', 'השירות לא זמין להזמנה');
  if (r.durationOverrideMin && services.length === 1) services[0].durationMin = r.durationOverrideMin;
  const date = localParts(start, biz.timezone).date;
  const inp = await buildInput(q, biz, services, { fromDate: date, days: 1, staffId: r.staffId, staffOverride: r.staffOverride });
  const days = computeAvailability(inp);
  const slot = days[0].slots.find((s) => s.start.getTime() === start.getTime());
  if (!slot) {
    const wider = computeAvailability(await buildInput(q, biz, services, { fromDate: date, days: 7, staffId: r.staffId, staffOverride: r.staffOverride }));
    throw conflict('slot_taken', 'השעה הזו כבר לא פנויה', { alternatives: nearestAlternatives(wider, start).map(slotDto) });
  }
  // מחיר: לפי עובד אם הוגדר, אחרת לפי השירות
  const itemPrices = slot.items.map((it, i) => {
    const pf = (services[i].performers as any[]).find((p) => p.resourceId === it.staffId);
    return pf?.priceAgorot ?? services[i].price;
  });
  const price = r.priceOverrideAgorot ?? itemPrices.reduce((a, b) => a + b, 0);
  let deposit = selfService && !r.skipDeposit ? services.reduce((a, s) => a + s.deposit, 0) : 0;
  const prevVisits = await q.one<{ n: number }>("SELECT count(*)::int n FROM appointments WHERE customer_id=$1 AND status IN ('completed','arrived')", [cust.id]);
  const isNew = (prevVisits?.n || 0) === 0;
  if (selfService && !r.skipDeposit && deposit === 0 && (cust.flag === 'require_deposit' || (biz.s.deposit.requireForNew && isNew))) {
    deposit = Math.min(price, Math.max(5000, Math.round(price * 0.3)));
  }
  let status = 'booked';
  let holdUntil: Date | null = null;
  if (deposit > 0) { status = 'pending_deposit'; holdUntil = new Date(Date.now() + biz.s.deposit.holdMinutes * 60000); }
  else if (selfService && (biz.s.booking.approval === 'all' || (biz.s.booking.approval === 'new' && isNew))) status = 'pending_approval';
  if (selfService && biz.s.booking.existingOnly && isNew) throw forbidden('העסק מקבל הזמנות אונליין רק מלקוחות קיימים');

  const appt = await q.one(`INSERT INTO appointments (business_id, customer_id, status, starts_at, ends_at, price_agorot, deposit_agorot, hold_expires_at, source, notes)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`, [biz.id, cust.id, status, slot.start, slot.end, price, deposit, holdUntil, r.source, r.notes || null]);
  await reserve(q, biz.id, appt.id, slot, itemPrices);
  await audit(q, { businessId: biz.id, actorKind: actor.kind, actorId: actor.id, action: 'appointment.create', entity: 'appointment', entityId: appt.id, data: { start: slot.start, services: r.serviceIds, status, source: r.source } });

  if (r.notify !== false) await notifyCreated(q, biz, appt, cust, services.map((s) => s.name).join(' + '));
  return appt;
}

async function reserve(q: Q, businessId: string, appointmentId: string, slot: Slot, prices: number[]) {
  for (let i = 0; i < slot.items.length; i++) {
    const it = slot.items[i];
    await q('INSERT INTO appointment_items (business_id, appointment_id, service_id, staff_resource_id, starts_at, ends_at, price_agorot) VALUES ($1,$2,$3,$4,$5,$6,$7)', [businessId, appointmentId, it.serviceId, it.staffId, it.start, it.end, prices[i] ?? 0]);
    for (const rv of it.reservations) {
      await q("INSERT INTO resource_bookings (business_id, appointment_id, resource_id, unit_no, during) VALUES ($1,$2,$3,$4,tstzrange($5,$6,'[)'))", [businessId, appointmentId, rv.resourceId, rv.unitNo, rv.start, rv.end]);
    }
  }
}

async function notifyCreated(q: Q, biz: Biz, appt: any, cust: any, serviceName: string) {
  const lang = (cust.lang || 'he') as Lang;
  const when = whenText(biz, appt.starts_at);
  const base = { businessId: biz.id, customerId: cust.id, appointmentId: appt.id, to: cust.phone, lang };
  if (appt.status === 'pending_deposit') {
    const pay = await createDepositPayment(q, biz, appt, cust);
    await enqueue(q, { ...base, kind: 'deposit', urgent: true, body: render(TPL.deposit, lang, { name: cust.name, biz: biz.name, when, amount: shekel(appt.deposit_agorot), minutes: biz.s.deposit.holdMinutes, link: pay.url }) });
  } else if (appt.status === 'pending_approval') {
    await enqueue(q, { ...base, kind: 'pending_approval', body: render(TPL.pending_approval, lang, { name: cust.name, biz: biz.name, when }) });
  } else {
    await enqueue(q, {
      ...base, kind: 'booked',
      body: render(TPL.booked, lang, { name: cust.name, biz: biz.name, service: serviceName, when, address: [biz.address, manageLink(appt.id)].filter(Boolean).join('\n') }),
      buttons: [{ id: `cal:${appt.id}`, title: BTN.calendar[lang] }, { id: `change:${appt.id}`, title: BTN.change[lang] }, { id: `cancel:${appt.id}`, title: BTN.cancel[lang] }],
    });
  }
}

export async function createDepositPayment(q: Q, biz: Biz, appt: any, cust: any) {
  // קישור אחד לכל תור: אם כבר נוצר (למשל נשלח בוואטסאפ), מחזירים אותו, כדי שלא ישלמו פעמיים
  const existing = await q.one("SELECT id, pay_url FROM payments WHERE appointment_id=$1 AND kind='deposit' AND status IN ('pending','succeeded') ORDER BY created_at LIMIT 1", [appt.id]);
  if (existing?.pay_url) return { id: existing.id, url: existing.pay_url };
  const p = await q.one(`INSERT INTO payments (business_id, appointment_id, customer_id, amount_agorot, method, kind, status, created_by)
    VALUES ($1,$2,$3,$4,'card_link','deposit','pending','system') RETURNING id`, [biz.id, appt.id, cust.id, appt.deposit_agorot]);
  const link = await createPaymentLink({ paymentId: p.id, amountAgorot: appt.deposit_agorot, description: `מקדמה: ${biz.name}`, customerName: cust.name, customerPhone: cust.phone, successUrl: manageLink(appt.id) });
  await q('UPDATE payments SET pay_url=$2, provider_ref=$3 WHERE id=$1', [p.id, link.url, link.providerRef]);
  return { id: p.id, url: link.url };
}

async function lockAppt(q: Q, id: string, version?: number) {
  const a = await q.one('SELECT * FROM appointments WHERE id=$1 FOR UPDATE', [id]);
  if (!a) throw notFound('התור לא נמצא');
  if (version !== undefined && a.version !== version) throw conflict('stale', 'התור שונה במכשיר אחר. רעננו ונסו שוב');
  return a;
}

const ACTIVE = ['pending_approval', 'pending_deposit', 'booked', 'confirmed', 'arrived'];

export async function rescheduleAppointment(q: Q, biz: Biz, actor: Actor, id: string, r: { start: string | Date; staffId?: string | null; version?: number; staffOverride?: boolean; notify?: boolean }) {
  const a = await lockAppt(q, id, r.version);
  if (!ACTIVE.includes(a.status) || a.status === 'arrived') throw bad('not_movable', 'אי אפשר להזיז תור במצב הזה');
  const items = await q('SELECT service_id, staff_resource_id FROM appointment_items WHERE appointment_id=$1 ORDER BY starts_at', [id]);
  const services = await loadServices(q, items.map((i: any) => i.service_id));
  const start = new Date(r.start);
  const date = localParts(start, biz.timezone).date;
  const staffId = r.staffId === undefined ? items[0]?.staff_resource_id : r.staffId;
  const inp = await buildInput(q, biz, services, { fromDate: date, days: 1, staffId, staffOverride: r.staffOverride, ignoreAppointmentId: id });
  const slot = computeAvailability(inp)[0].slots.find((s) => s.start.getTime() === start.getTime());
  if (!slot) {
    const wider = computeAvailability(await buildInput(q, biz, services, { fromDate: date, days: 7, staffId, staffOverride: r.staffOverride, ignoreAppointmentId: id }));
    throw conflict('slot_taken', 'השעה הזו לא פנויה', { alternatives: nearestAlternatives(wider, start).map(slotDto) });
  }
  const old = { start: a.starts_at, end: a.ends_at };
  const oldPrices = await q('SELECT price_agorot FROM appointment_items WHERE appointment_id=$1 ORDER BY starts_at', [id]);
  await q('DELETE FROM resource_bookings WHERE appointment_id=$1', [id]);
  await q('DELETE FROM appointment_items WHERE appointment_id=$1', [id]);
  await reserve(q, biz.id, id, slot, oldPrices.map((p: any) => p.price_agorot));
  const upd = await q.one("UPDATE appointments SET starts_at=$2, ends_at=$3, version=version+1, updated_at=now(), reminders_sent='{}', status=CASE WHEN status='confirmed' THEN 'booked' ELSE status END, attention=NULL WHERE id=$1 RETURNING *", [id, slot.start, slot.end]);
  await audit(q, { businessId: biz.id, actorKind: actor.kind, actorId: actor.id, action: 'appointment.reschedule', entity: 'appointment', entityId: id, data: { from: old.start, to: slot.start } });
  if (r.notify !== false) {
    const cust = await q.one('SELECT * FROM customers WHERE id=$1', [a.customer_id]);
    await enqueue(q, { businessId: biz.id, customerId: cust.id, appointmentId: id, to: cust.phone, lang: cust.lang, kind: 'rescheduled', body: render(TPL.rescheduled, cust.lang, { biz: biz.name, when: whenText(biz, slot.start) }) });
  }
  if (new Date(old.start) > new Date()) await createFreedSlot(q, biz, a, items[0]?.staff_resource_id, items[0]?.service_id, old.start, old.end);
  return upd;
}

export async function cancelAppointment(q: Q, biz: Biz, actor: Actor, id: string, r: { by: 'customer' | 'business' | 'system'; reason?: string; version?: number; notify?: boolean; waiveFee?: boolean; fill?: boolean }) {
  const a = await lockAppt(q, id, r.version);
  if (!ACTIVE.includes(a.status)) throw bad('not_cancellable', 'התור כבר לא פעיל');
  const hoursBefore = (new Date(a.starts_at).getTime() - Date.now()) / 3600000;
  let fee = 0;
  if (r.by === 'customer' && hoursBefore < biz.s.cancel.windowHours && !r.waiveFee) {
    fee = Math.min(biz.s.cancel.lateFeeAgorot, maxLegalCancelFee(a.price_agorot) || biz.s.cancel.lateFeeAgorot);
  }
  await q('UPDATE resource_bookings SET active=false WHERE appointment_id=$1', [id]);
  const upd = await q.one("UPDATE appointments SET status='cancelled', cancelled_by=$2, cancel_reason=$3, version=version+1, updated_at=now(), attention=$4 WHERE id=$1 RETURNING *", [id, r.by, r.reason || null, fee > 0 ? `late_cancel_fee:${fee}` : null]);
  await audit(q, { businessId: biz.id, actorKind: actor.kind, actorId: actor.id, action: 'appointment.cancel', entity: 'appointment', entityId: id, data: { by: r.by, reason: r.reason, fee } });
  const cust = await q.one('SELECT * FROM customers WHERE id=$1', [a.customer_id]);
  if (r.notify !== false) {
    const extra = r.by === 'customer' ? (fee > 0 ? `לפי מדיניות הביטול ייתכן חיוב של ${shekel(fee)}.` : '') : `לקביעה מחדש: ${bookLink(biz.slug)}`;
    await enqueue(q, { businessId: biz.id, customerId: cust.id, appointmentId: id, to: cust.phone, lang: cust.lang, kind: 'cancelled', urgent: r.by !== 'customer', body: render(TPL.cancelled, cust.lang, { biz: biz.name, when: whenText(biz, a.starts_at), extra }) });
  }
  const items = await q('SELECT service_id, staff_resource_id FROM appointment_items WHERE appointment_id=$1 ORDER BY starts_at LIMIT 1', [id]);
  if (r.fill !== false && new Date(a.starts_at) > new Date() && a.status !== 'pending_deposit') await createFreedSlot(q, biz, a, items[0]?.staff_resource_id, items[0]?.service_id, a.starts_at, a.ends_at);
  return { ...upd, fee };
}

export async function createFreedSlot(q: Q, biz: Biz, a: any, staffId: string | null, serviceId: string | null, start: Date | string, end: Date | string) {
  const fs = await q.one(`INSERT INTO freed_slots (business_id, source_appointment_id, service_id, staff_resource_id, starts_at, ends_at, mode, value_agorot)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [biz.id, a.id, serviceId, staffId, start, end, biz.s.fill.mode, a.price_agorot]);
  return fs.id as string;
}

export async function setStatus(q: Q, biz: Biz, actor: Actor, id: string, status: 'confirmed' | 'arrived' | 'completed' | 'no_show' | 'booked', version?: number) {
  const a = await lockAppt(q, id, version);
  const allowed: Record<string, string[]> = {
    confirmed: ['booked'],
    booked: ['pending_approval', 'pending_deposit', 'arrived', 'no_show', 'confirmed'],
    arrived: ['booked', 'confirmed', 'no_show'],
    completed: ['arrived', 'booked', 'confirmed'],
    no_show: ['booked', 'confirmed', 'arrived'],
  };
  if (!allowed[status].includes(a.status)) throw bad('bad_transition', 'אי אפשר לעבור למצב הזה');
  if (a.status === 'no_show' && status !== 'no_show') await q('UPDATE customers SET no_show_count=greatest(no_show_count-1,0) WHERE id=$1', [a.customer_id]);
  if (status === 'no_show') {
    await q('UPDATE customers SET no_show_count=no_show_count+1 WHERE id=$1', [a.customer_id]);
    await q('UPDATE resource_bookings SET active=false WHERE appointment_id=$1', [id]);
  }
  if (a.status === 'no_show' && status !== 'no_show') {
    await q('UPDATE resource_bookings SET active=true WHERE appointment_id=$1', [id]);
  }
  const upd = await q.one("UPDATE appointments SET status=$2, confirmed_at=CASE WHEN $2='confirmed' THEN now() ELSE confirmed_at END, version=version+1, updated_at=now(), attention=CASE WHEN $2 IN ('confirmed','arrived','completed') THEN NULL ELSE attention END WHERE id=$1 RETURNING *", [id, status]);
  await audit(q, { businessId: biz.id, actorKind: actor.kind, actorId: actor.id, action: 'appointment.status', entity: 'appointment', entityId: id, data: { from: a.status, to: status } });
  if (a.status === 'pending_approval' && status === 'booked') {
    const cust = await q.one('SELECT * FROM customers WHERE id=$1', [a.customer_id]);
    await enqueue(q, { businessId: biz.id, customerId: cust.id, appointmentId: id, to: cust.phone, lang: cust.lang, kind: 'approved', body: render(TPL.approved, cust.lang, { biz: biz.name, when: whenText(biz, a.starts_at) }) + '\n' + manageLink(id) });
  }
  return upd;
}

export async function updatePrice(q: Q, biz: Biz, actor: Actor, id: string, priceAgorot: number, version?: number) {
  await lockAppt(q, id, version);
  const upd = await q.one('UPDATE appointments SET price_agorot=$2, version=version+1, updated_at=now() WHERE id=$1 RETURNING *', [id, priceAgorot]);
  await recomputePaymentStatus(q, id);
  await audit(q, { businessId: biz.id, actorKind: actor.kind, actorId: actor.id, action: 'appointment.price', entity: 'appointment', entityId: id, data: { price: priceAgorot } });
  return upd;
}

export async function recomputePaymentStatus(q: Q, appointmentId: string) {
  const a = await q.one('SELECT price_agorot FROM appointments WHERE id=$1', [appointmentId]);
  const p = await q.one<{ paid: number; refunded: number }>(`SELECT coalesce(sum(amount_agorot) FILTER (WHERE kind IN ('payment','deposit') AND status='succeeded'),0)::int paid,
    coalesce(sum(amount_agorot) FILTER (WHERE kind='refund' AND status='succeeded'),0)::int refunded FROM payments WHERE appointment_id=$1`, [appointmentId]);
  const net = (p?.paid || 0) - (p?.refunded || 0);
  const status = p?.refunded && net <= 0 ? 'refunded' : net <= 0 ? 'unpaid' : net >= a.price_agorot ? 'paid' : 'partial';
  await q('UPDATE appointments SET payment_status=$2 WHERE id=$1', [appointmentId, status]);
  return { paid: net, due: Math.max(0, a.price_agorot - net), status };
}

/** תשלום מקדמה הושלם: התור עובר ל"נקבע" */
export async function depositPaid(q: Q, biz: Biz, paymentId: string) {
  const p = await q.one("SELECT * FROM payments WHERE id=$1 FOR UPDATE", [paymentId]);
  if (!p) throw notFound();
  if (p.status === 'succeeded') return p;
  await q("UPDATE payments SET status='succeeded' WHERE id=$1", [paymentId]);
  const a = await q.one('SELECT * FROM appointments WHERE id=$1 FOR UPDATE', [p.appointment_id]);
  if (a.status === 'pending_deposit') {
    await q("UPDATE appointments SET status='booked', hold_expires_at=NULL, version=version+1 WHERE id=$1", [a.id]);
    const cust = await q.one('SELECT * FROM customers WHERE id=$1', [a.customer_id]);
    const svc = await q('SELECT s.name FROM appointment_items i JOIN services s ON s.id=i.service_id WHERE i.appointment_id=$1', [a.id]);
    await notifyCreated(q, biz, { ...a, status: 'booked' }, cust, svc.map((s: any) => s.name).join(' + '));
  } else if (a.status === 'cancelled') {
    // התשלום הגיע אחרי שהשעה שוחררה: מסמנים לטיפול (החזר)
    await q("UPDATE appointments SET attention='deposit_after_release' WHERE id=$1", [a.id]);
  }
  await recomputePaymentStatus(q, a.id);
  await audit(q, { businessId: biz.id, actorKind: 'system', action: 'payment.deposit_paid', entity: 'payment', entityId: paymentId });
  return p;
}

export async function suggestSlots(q: Q, biz: Biz, a: { serviceIds: string[]; staffId?: string | null; fromDate?: string; days?: number; dayPart?: 'morning' | 'afternoon' | 'evening' | null; n?: number }) {
  const { days } = await availability(q, biz, a);
  const filtered = days.map((d) => ({ ...d, slots: d.slots.filter((s) => {
    if (!a.dayPart) return true;
    const m = localParts(s.start, biz.timezone).minutes;
    return a.dayPart === 'morning' ? m < 12 * 60 : a.dayPart === 'afternoon' ? m >= 12 * 60 && m < 17 * 60 : m >= 17 * 60;
  }) }));
  return pickSuggestions(filtered, a.n || 3);
}

export async function findOrCreateCustomer(q: Q, businessId: string, phone: string, name?: string | null, lang?: string) {
  const c = await q.one('SELECT * FROM customers WHERE phone=$1 AND deleted_at IS NULL AND merged_into IS NULL', [phone]);
  if (c) {
    if (name && (!c.name || c.name === phone)) await q('UPDATE customers SET name=$2 WHERE id=$1', [c.id, name]);
    return { ...c, name: name && (!c.name || c.name === phone) ? name : c.name, created: false };
  }
  const n = await q.one('INSERT INTO customers (business_id, phone, name, lang) VALUES ($1,$2,$3,$4) RETURNING *', [businessId, phone, name || phone, lang && ['he', 'ar', 'en', 'ru'].includes(lang) ? lang : 'he']);
  return { ...n, created: true };
}
