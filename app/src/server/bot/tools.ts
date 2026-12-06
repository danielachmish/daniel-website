// הכלים של הבוט. הבוט לעולם לא כותב למסד ישירות ולא מנחש זמינות: הכול עובר כאן.
import { audit, type Q } from '@/lib/db';
import { suggestSlots, createAppointment, createDepositPayment, cancelAppointment, rescheduleAppointment, findOrCreateCustomer, whenText, type Biz } from '../booking';
import { localParts, minToHHMM, heWeekday, todayIn, addDays } from '@/lib/time';
import { shekel } from '@/lib/money';
import { cancellationPolicyText } from '../settings';
import { manageLink, bookLink } from '../links';

export type BotCtx = { q: Q; biz: Biz; phone: string; conversationId: string; customerId: string | null; settings: any };

export async function listServices(c: BotCtx) {
  return c.q('SELECT id, name, duration_min, price_agorot, price_type, deposit_agorot, description FROM services WHERE active AND visible ORDER BY sort, name');
}

export async function businessInfo(c: BotCtx) {
  const rules = await c.q('SELECT weekday, start_min, end_min FROM schedule_rules WHERE resource_id IS NULL ORDER BY weekday, start_min');
  const byDay: Record<number, string[]> = {};
  for (const r of rules) (byDay[r.weekday] ||= []).push(`${minToHHMM(r.start_min)}–${minToHHMM(r.end_min)}`);
  const hours = [0, 1, 2, 3, 4, 5, 6].map((d) => `${heWeekday(d)}: ${byDay[d]?.join(', ') || 'סגור'}`).join('\n');
  const kb = await c.q('SELECT question, answer FROM knowledge_items ORDER BY question');
  return { name: c.biz.name, address: c.biz.address, city: c.biz.city, waze: c.biz.waze_url, phone: c.biz.phone, about: c.biz.about, pinned: c.biz.pinned_note, hours, knowledge: kb, policy: cancellationPolicyText(c.biz.s), bookLink: bookLink(c.biz.slug) };
}

export async function checkAvailability(c: BotCtx, a: { serviceId: string; date?: string | null; dayPart?: 'morning' | 'afternoon' | 'evening' | null; timeMin?: number | null; staffId?: string | null }) {
  const today = todayIn(c.biz.timezone);
  const from = a.date && a.date >= today ? a.date : today;
  // קודם היום המבוקש; אם אין, השבועיים הקרובים
  let slots = await suggestSlots(c.q, c.biz, { serviceIds: [a.serviceId], staffId: a.staffId, fromDate: from, days: a.date ? 1 : 14, dayPart: a.dayPart, n: 3 });
  if (a.timeMin != null && a.date) {
    const exact = (await suggestSlots(c.q, c.biz, { serviceIds: [a.serviceId], staffId: a.staffId, fromDate: from, days: 1, n: 50 }))
      .sort((x, y) => Math.abs(localParts(x.start, c.biz.timezone).minutes - a.timeMin!) - Math.abs(localParts(y.start, c.biz.timezone).minutes - a.timeMin!)).slice(0, 3);
    if (exact.length) slots = exact.sort((x, y) => x.start.getTime() - y.start.getTime());
  }
  let movedDay = false;
  if (!slots.length && a.date) {
    slots = await suggestSlots(c.q, c.biz, { serviceIds: [a.serviceId], staffId: a.staffId, fromDate: addDays(from, 1), days: 14, dayPart: a.dayPart, n: 3 });
    movedDay = true;
  }
  return { slots: slots.map((s) => ({ start: s.start.toISOString(), label: whenText(c.biz, s.start), time: minToHHMM(localParts(s.start, c.biz.timezone).minutes) })), movedDay };
}

export async function book(c: BotCtx, a: { serviceId: string; start: string; name?: string | null; marketingConsent?: boolean }) {
  if (!c.settings.can_book) return { ok: false, error: 'not_allowed', message: 'הבוט לא מורשה לקבוע תורים בעסק הזה' };
  const cust = await findOrCreateCustomer(c.q, c.biz.id, c.phone, a.name || null);
  if (!cust.name || cust.name === c.phone) return { ok: false, error: 'need_name' };
  try {
    const appt = await createAppointment(c.q, c.biz, { kind: 'bot', id: c.conversationId }, { customerId: cust.id, serviceIds: [a.serviceId], start: a.start, source: 'bot', notify: false });
    await c.q('UPDATE conversations SET customer_id=$2 WHERE id=$1', [c.conversationId, cust.id]);
    const hasPolicy = await c.q.one("SELECT 1 FROM consents WHERE customer_id=$1 AND kind='cancellation_policy' AND granted LIMIT 1", [cust.id]);
    if (!hasPolicy) await c.q("INSERT INTO consents (business_id, customer_id, kind, granted, channel, text_shown) VALUES ($1,$2,'cancellation_policy',true,'whatsapp',$3)", [c.biz.id, cust.id, cancellationPolicyText(c.biz.s)]);
    await c.q("UPDATE missed_calls SET converted_appointment_id=$2 WHERE caller_phone=$1 AND converted_appointment_id IS NULL AND called_at > now() - interval '3 days'", [c.phone, appt.id]);
    const payUrl = appt.status === 'pending_deposit' ? (await createDepositPayment(c.q, c.biz, appt, cust)).url : null;
    return { ok: true, appointmentId: appt.id, status: appt.status, when: whenText(c.biz, appt.starts_at), deposit: appt.deposit_agorot ? shekel(appt.deposit_agorot) : null, payUrl, holdMinutes: c.biz.s.deposit.holdMinutes, manage: manageLink(appt.id), isNew: !hasPolicy };
  } catch (e: any) {
    if (e.code === 'slot_taken' || e.code === '23P01') return { ok: false, error: 'slot_taken', alternatives: (e.extra?.alternatives || []).map((s: any) => ({ start: s.start, label: whenText(c.biz, s.start) })) };
    if (e.status === 403) return { ok: false, error: 'blocked', message: e.message };
    throw e;
  }
}

export async function myAppointments(c: BotCtx) {
  const cust = await c.q.one('SELECT id FROM customers WHERE phone=$1 AND deleted_at IS NULL AND merged_into IS NULL', [c.phone]);
  if (!cust) return [];
  const rows = await c.q(`SELECT a.id, a.starts_at, a.status, string_agg(s.name, ' + ') services FROM appointments a JOIN appointment_items i ON i.appointment_id=a.id JOIN services s ON s.id=i.service_id
    WHERE a.customer_id=$1 AND a.starts_at > now() AND a.status IN ('pending_approval','pending_deposit','booked','confirmed') GROUP BY a.id ORDER BY a.starts_at LIMIT 5`, [cust.id]);
  return rows.map((r: any) => ({ id: r.id, start: new Date(r.starts_at).toISOString(), label: whenText(c.biz, r.starts_at), services: r.services, status: r.status }));
}

async function ownAppt(c: BotCtx, id: string) {
  // הבוט פועל רק על תורים של הלקוח שבשיחה
  return c.q.one('SELECT a.* FROM appointments a JOIN customers cu ON cu.id=a.customer_id WHERE a.id=$1 AND cu.phone=$2', [id, c.phone]);
}

export async function cancel(c: BotCtx, id: string) {
  if (!c.settings.can_cancel) return { ok: false, error: 'not_allowed' };
  const a = await ownAppt(c, id);
  if (!a) return { ok: false, error: 'not_found' };
  const r = await cancelAppointment(c.q, c.biz, { kind: 'bot', id: c.conversationId }, id, { by: 'customer', notify: false });
  return { ok: true, when: whenText(c.biz, a.starts_at), fee: r.fee ? shekel(r.fee) : null };
}

export async function reschedule(c: BotCtx, id: string, start: string) {
  if (!c.settings.can_reschedule) return { ok: false, error: 'not_allowed' };
  const a = await ownAppt(c, id);
  if (!a) return { ok: false, error: 'not_found' };
  try {
    const r = await rescheduleAppointment(c.q, c.biz, { kind: 'bot', id: c.conversationId }, id, { start, notify: false });
    return { ok: true, when: whenText(c.biz, r.starts_at) };
  } catch (e: any) {
    if (e.code === 'slot_taken') return { ok: false, error: 'slot_taken', alternatives: (e.extra?.alternatives || []).map((s: any) => ({ start: s.start, label: whenText(c.biz, s.start) })) };
    throw e;
  }
}

export async function handoff(c: BotCtx, reason: string) {
  await c.q("UPDATE conversations SET mode='human', needs_attention=true, attention_reason=$2 WHERE id=$1", [c.conversationId, reason]);
  await audit(c.q, { businessId: c.biz.id, actorKind: 'bot', actorId: c.conversationId, action: 'bot.handoff', entity: 'conversation', entityId: c.conversationId, data: { reason } });
  return { ok: true };
}
