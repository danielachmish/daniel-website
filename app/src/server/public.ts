// צד הלקוח: דף העסק, זמינות, הזמנה (אחרי אימות טלפון בקוד), "התורים שלי", קישור ניהול תור, הצעות מקום, תשלום מדומה
import { z } from 'zod';
import type { NextRequest } from 'next/server';
import { withSystem, withBusiness } from '@/lib/db';
import { getCustomerPhone } from './auth';
import { bad, forbidden, notFound, unauthorized, body, rateLimit, clientIp } from './http';
import { getBusiness, availability, slotDto, createAppointment, createDepositPayment, findOrCreateCustomer, cancelAppointment, rescheduleAppointment, depositPaid, whenText, setStatus } from './booking';
import { cancellationPolicyText, maxLegalCancelFee } from './settings';
import { brandVars, ensureIcons } from './branding';
import { manageLink, checkManage } from './links';
import { respondOffer } from './fill';
import { verifyPaymentCallback } from './providers/payments';
import { encrypt } from '@/lib/crypto';
import { shekel } from '@/lib/money';
import { minToHHMM, todayIn } from '@/lib/time';

export async function bizBySlug(slug: string) {
  const b = await withSystem((q) => q.one("SELECT id FROM businesses WHERE slug=$1 AND status='active'", [slug]));
  if (!b) throw notFound('העסק לא נמצא');
  return b.id as string;
}
const asset = (id?: string | null) => (id ? `/api/a/${id}` : null);

export async function pageData(slug: string) {
  const id = await bizBySlug(slug);
  return withBusiness(id, async (q) => {
    const b = await getBusiness(q, id);
    await ensureIcons(q, id);
    const br = await q.one('SELECT * FROM branding WHERE business_id=$1', [id]);
    const services = await q(`SELECT s.id, s.name, s.category, s.description, s.duration_min, s.price_agorot, s.price_type, s.price_max_agorot, s.deposit_agorot, s.form_id,
      coalesce((SELECT array_agg(p.resource_id) FROM service_performers p JOIN resources r ON r.id=p.resource_id AND r.active WHERE p.service_id=s.id), '{}') AS performers
      FROM services s WHERE s.active AND s.visible ORDER BY s.sort, s.name`);
    const staff = await q("SELECT id, name, color FROM resources WHERE kind='staff' AND active ORDER BY sort, name");
    const hours = await q('SELECT weekday, start_min, end_min FROM schedule_rules WHERE resource_id IS NULL ORDER BY weekday, start_min');
    const forms = await q('SELECT id, name, is_health, fields FROM forms WHERE id = ANY($1::uuid[])', [services.map((s: any) => s.form_id).filter(Boolean)]);
    const s = b.s;
    return {
      business: { id, slug: b.slug, name: b.name, about: b.about, pinnedNote: b.pinned_note, address: b.address, city: b.city, phone: b.phone, instagram: b.instagram, wazeUrl: b.waze_url, photos: (b.photos || []).map(asset), type: b.business_type, closedShabbat: s.closedShabbat },
      brand: { shortName: br?.short_name || b.name.slice(0, 12), logo: asset(br?.logo_path), theme: br?.theme || 'dark', ...brandVars({ primary_color: br?.primary_color || '#5EC8B8', theme: br?.theme || 'dark' }), iconVersion: br?.icon_version || 1 },
      services: services.map((x: any) => ({ id: x.id, name: x.name, category: x.category, description: x.description, durationMin: x.duration_min, price: x.price_agorot, priceType: x.price_type, priceMax: x.price_max_agorot, deposit: x.deposit_agorot, formId: x.form_id, performers: x.performers })),
      staff: staff.length > 1 ? staff : [],
      hours: hours.map((h: any) => ({ weekday: h.weekday, from: minToHHMM(h.start_min), to: minToHHMM(h.end_min) })),
      forms: forms.map((f: any) => ({ id: f.id, name: f.name, isHealth: f.is_health, fields: f.fields })),
      policy: cancellationPolicyText(s),
      booking: { selfBooking: s.booking.selfBooking, existingOnly: s.booking.existingOnly, approval: s.booking.approval, maxAdvanceDays: s.booking.maxAdvanceDays },
    };
  });
}

export async function publicAvailability(slug: string, url: URL) {
  const id = await bizBySlug(slug);
  const serviceIds = (url.searchParams.get('services') || '').split(',').filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 5);
  if (!serviceIds.length) throw bad('no_service', 'צריך לבחור שירות');
  const staffId = url.searchParams.get('staff');
  const from = url.searchParams.get('from') || undefined;
  if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) throw bad('date', 'תאריך לא תקין');
  const days = Math.min(+(url.searchParams.get('days') || 14) || 14, 31);
  return withBusiness(id, async (q) => {
    const b = await getBusiness(q, id);
    const hidden = await q.one('SELECT 1 FROM services WHERE id = ANY($1::uuid[]) AND (NOT visible OR NOT active)', [serviceIds]);
    if (hidden) throw notFound('השירות לא זמין להזמנה אונליין');
    const r = await availability(q, b, { serviceIds, staffId: staffId && /^[0-9a-f-]{36}$/i.test(staffId) ? staffId : null, fromDate: from, days });
    return { days: r.days.map((d: any) => ({ date: d.date, closed: d.closed || null, slots: d.slots.map(slotDto) })) };
  });
}

const BookReq = z.object({
  serviceIds: z.array(z.string().uuid()).min(1).max(5),
  staffId: z.string().uuid().nullable().optional(),
  start: z.string(),
  name: z.string().min(1).max(80),
  policyAccepted: z.literal(true, { errorMap: () => ({ message: 'צריך לאשר את מדיניות הביטול' }) } as any),
  marketingConsent: z.boolean().default(false), // תיבה נפרדת, לא מסומנת מראש
  lang: z.enum(['he', 'ar', 'en', 'ru']).optional(),
  notes: z.string().max(500).optional(),
  forms: z.record(z.string().uuid(), z.record(z.string(), z.unknown())).optional(),
});

async function customerOrThrow(req: NextRequest) {
  const phone = await getCustomerPhone(req);
  if (!phone) throw unauthorized();
  return phone;
}

export async function publicBook(slug: string, req: NextRequest) {
  const phone = await customerOrThrow(req);
  rateLimit('book:' + phone, 10, 60 * 60000);
  const d = await body(req, BookReq);
  const id = await bizBySlug(slug);
  return withBusiness(id, async (q) => {
    const b = await getBusiness(q, id);
    if (!b.s.booking.selfBooking) throw forbidden('העסק לא מקבל הזמנות אונליין כרגע');
    const hidden = await q.one('SELECT 1 FROM services WHERE id = ANY($1::uuid[]) AND (NOT visible OR NOT active)', [d.serviceIds]);
    if (hidden) throw notFound('השירות לא זמין להזמנה אונליין');
    // טפסים חובה
    const needForms = await q('SELECT DISTINCT f.id, f.name, f.fields FROM services s JOIN forms f ON f.id=s.form_id WHERE s.id = ANY($1::uuid[])', [d.serviceIds]);
    for (const f of needForms) {
      const ans = d.forms?.[f.id];
      if (!ans) throw bad('form_required', `צריך למלא את הטופס "${f.name}"`, { formId: f.id });
      for (const fld of f.fields || []) if (fld.required && (ans[fld.id] === undefined || ans[fld.id] === '' || ans[fld.id] === false)) throw bad('form_required', `חסר: ${fld.label}`, { formId: f.id, field: fld.id });
    }
    const cust = await findOrCreateCustomer(q, id, phone, d.name, d.lang);
    const appt = await createAppointment(q, b, { kind: 'customer', id: cust.id }, { customerId: cust.id, serviceIds: d.serviceIds, staffId: d.staffId || null, start: d.start, source: 'page', notes: d.notes || null });
    await q("INSERT INTO consents (business_id, customer_id, kind, granted, channel, text_shown) VALUES ($1,$2,'cancellation_policy',true,'page',$3)", [id, cust.id, cancellationPolicyText(b.s)]);
    if (d.marketingConsent !== cust.marketing_consent && (d.marketingConsent || cust.created)) {
      await q("INSERT INTO consents (business_id, customer_id, kind, granted, channel, text_shown) VALUES ($1,$2,'marketing',$3,'page',$4)", [id, cust.id, d.marketingConsent, `אשמח לקבל עדכונים ומבצעים מ${b.name}`]);
      if (d.marketingConsent) await q('UPDATE customers SET marketing_consent=true WHERE id=$1', [cust.id]);
    }
    for (const f of needForms) await q('INSERT INTO form_submissions (business_id, customer_id, form_id, appointment_id, answers_enc) VALUES ($1,$2,$3,$4,$5)', [id, cust.id, f.id, appt.id, encrypt(JSON.stringify(d.forms![f.id]))]);
    const pay = appt.status === 'pending_deposit' ? await createDepositPayment(q, b, appt, cust) : null;
    return { id: appt.id, status: appt.status, when: whenText(b, appt.starts_at), start: appt.starts_at, manage: manageLink(appt.id), payUrl: pay?.url || null, deposit: appt.deposit_agorot, holdMinutes: b.s.deposit.holdMinutes };
  });
}

export async function publicWaitlist(slug: string, req: NextRequest) {
  const phone = await customerOrThrow(req);
  const d = await body(req, z.object({ serviceId: z.string().uuid(), staffId: z.string().uuid().nullable().optional(), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), fromMin: z.number().int().min(0).max(1440).default(0), toMin: z.number().int().min(0).max(1440).default(1440), name: z.string().min(1).max(80) }));
  const id = await bizBySlug(slug);
  return withBusiness(id, async (q) => {
    const b = await getBusiness(q, id);
    if (d.day < todayIn(b.timezone)) throw bad('past', 'התאריך עבר');
    const cust = await findOrCreateCustomer(q, id, phone, d.name);
    if (cust.flag === 'blocked') throw forbidden('לא ניתן להירשם. אפשר לפנות לעסק ישירות');
    const n = await q.one("SELECT count(*)::int n FROM waitlist_entries WHERE customer_id=$1 AND status='waiting'", [cust.id]);
    if (n.n >= 5) throw bad('limit', 'אפשר להיות בעד 5 רשימות המתנה בו-זמנית');
    await q('INSERT INTO waitlist_entries (business_id, customer_id, service_id, staff_resource_id, day, from_min, to_min) VALUES ($1,$2,$3,$4,$5,$6,$7)', [id, cust.id, d.serviceId, d.staffId || null, d.day, d.fromMin, d.toMin]);
    return { ok: true };
  });
}

export async function publicMe(slug: string, req: NextRequest) {
  const phone = await getCustomerPhone(req);
  if (!phone) return { loggedIn: false };
  const id = await bizBySlug(slug);
  return withBusiness(id, async (q) => {
    const b = await getBusiness(q, id);
    const c = await q.one('SELECT id, name, marketing_consent FROM customers WHERE phone=$1 AND deleted_at IS NULL AND merged_into IS NULL', [phone]);
    if (!c) return { loggedIn: true, phone, customer: null, upcoming: [], past: [] };
    const rows = await q(`SELECT a.id, a.starts_at, a.status, a.price_agorot, string_agg(s.name, ' + ' ORDER BY i.starts_at) AS services, array_agg(i.service_id) AS service_ids
      FROM appointments a JOIN appointment_items i ON i.appointment_id=a.id JOIN services s ON s.id=i.service_id
      WHERE a.customer_id=$1 GROUP BY a.id ORDER BY a.starts_at DESC LIMIT 50`, [c.id]);
    const map = (a: any) => ({ id: a.id, start: a.starts_at, when: whenText(b, a.starts_at), status: a.status, services: a.services, serviceIds: a.service_ids, manage: manageLink(a.id) });
    const now = Date.now();
    return { loggedIn: true, phone, customer: { name: c.name, marketingConsent: c.marketing_consent },
      upcoming: rows.filter((a: any) => +new Date(a.starts_at) > now && !['cancelled', 'no_show', 'completed'].includes(a.status)).reverse().map(map),
      past: rows.filter((a: any) => +new Date(a.starts_at) <= now && a.status === 'completed').slice(0, 10).map(map) };
  });
}

// ---------- קישור ניהול תור (/m/{id}?s=) — חתום, בלי צורך בהתחברות ----------
async function apptBiz(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const r = await withSystem((q) => q.one('SELECT business_id FROM appointments WHERE id=$1', [id]));
  if (!r) throw notFound('התור לא נמצא');
  return r.business_id as string;
}

export async function manageGet(id: string, s: string | null) {
  if (!checkManage(id, s)) throw forbidden('הקישור לא תקין');
  const bid = await apptBiz(id);
  return withBusiness(bid, async (q) => {
    const b = await getBusiness(q, bid);
    const a = await q.one(`SELECT a.*, c.name AS customer_name FROM appointments a JOIN customers c ON c.id=a.customer_id WHERE a.id=$1`, [id]);
    const items = await q('SELECT i.service_id, i.staff_resource_id, s.name, r.name AS staff FROM appointment_items i JOIN services s ON s.id=i.service_id LEFT JOIN resources r ON r.id=i.staff_resource_id WHERE i.appointment_id=$1 ORDER BY i.starts_at', [id]);
    const br = await q.one('SELECT primary_color, theme, logo_path FROM branding WHERE business_id=$1', [bid]);
    const pay = a.status === 'pending_deposit' ? await q.one("SELECT pay_url FROM payments WHERE appointment_id=$1 AND kind='deposit' AND status='pending' ORDER BY created_at DESC LIMIT 1", [id]) : null;
    const hoursBefore = (+new Date(a.starts_at) - Date.now()) / 3600000;
    const late = hoursBefore < b.s.cancel.windowHours;
    const fee = late ? Math.min(b.s.cancel.lateFeeAgorot, maxLegalCancelFee(a.price_agorot) || b.s.cancel.lateFeeAgorot) : 0;
    return {
      business: { name: b.name, slug: b.slug, address: b.address, city: b.city, phone: b.phone, wazeUrl: b.waze_url, logo: asset(br?.logo_path), ...brandVars({ primary_color: br?.primary_color || '#5EC8B8', theme: br?.theme || 'dark' }), theme: br?.theme || 'dark' },
      appointment: { id, start: a.starts_at, end: a.ends_at, when: whenText(b, a.starts_at), status: a.status, customer: a.customer_name, services: items.map((i: any) => i.name).join(' + '), staff: items[0]?.staff, serviceIds: items.map((i: any) => i.service_id), staffId: items[0]?.staff_resource_id, price: a.price_agorot, deposit: a.deposit_agorot, payUrl: pay?.pay_url || null, holdExpiresAt: a.hold_expires_at },
      policy: cancellationPolicyText(b.s), lateFee: fee ? shekel(fee) : null,
      canChange: ['booked', 'confirmed', 'pending_approval', 'pending_deposit'].includes(a.status) && hoursBefore > 0,
    };
  });
}

export async function manageAction(id: string, s: string | null, req: NextRequest) {
  if (!checkManage(id, s)) throw forbidden('הקישור לא תקין');
  rateLimit('manage:' + id, 20, 60 * 60000);
  const d = await body(req, z.discriminatedUnion('action', [
    z.object({ action: z.literal('cancel'), reason: z.string().max(300).optional() }),
    z.object({ action: z.literal('reschedule'), start: z.string(), staffId: z.string().uuid().nullable().optional() }),
    z.object({ action: z.literal('confirm') }),
  ]));
  const bid = await apptBiz(id);
  return withBusiness(bid, async (q) => {
    const b = await getBusiness(q, bid);
    const a = await q.one('SELECT customer_id, starts_at, status FROM appointments WHERE id=$1', [id]);
    const actor = { kind: 'customer' as const, id: a.customer_id };
    if (+new Date(a.starts_at) < Date.now()) throw bad('past', 'התור כבר עבר');
    if (d.action === 'cancel') { const r = await cancelAppointment(q, b, actor, id, { by: 'customer', reason: d.reason }); return { ok: true, status: r.status, fee: r.fee ? shekel(r.fee) : null }; }
    if (d.action === 'confirm') { if (a.status === 'booked') await setStatus(q, b, actor, id, 'confirmed'); return { ok: true }; }
    const r = await rescheduleAppointment(q, b, actor, id, { start: d.start, staffId: d.staffId });
    return { ok: true, when: whenText(b, r.starts_at) };
  });
}

// ---------- הצעת מקום שהתפנה (/o/{token}) ----------
async function offerBiz(token: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw notFound();
  const r = await withSystem((q) => q.one('SELECT business_id FROM slot_offers WHERE token=$1', [token]));
  if (!r) throw notFound('ההצעה לא נמצאה');
  return r.business_id as string;
}
export async function offerGet(token: string) {
  const bid = await offerBiz(token);
  return withBusiness(bid, async (q) => {
    const b = await getBusiness(q, bid);
    const o = await q.one(`SELECT o.status, o.expires_at, o.reason, f.starts_at, f.status AS slot_status, s.name AS service, r.name AS staff, c.name AS customer
      FROM slot_offers o JOIN freed_slots f ON f.id=o.freed_slot_id LEFT JOIN services s ON s.id=f.service_id LEFT JOIN resources r ON r.id=f.staff_resource_id JOIN customers c ON c.id=o.customer_id WHERE o.token=$1`, [token]);
    const br = await q.one('SELECT primary_color, theme, logo_path FROM branding WHERE business_id=$1', [bid]);
    const live = o.status === 'sent' && o.slot_status === 'open' && (!o.expires_at || +new Date(o.expires_at) > Date.now());
    return { business: { name: b.name, address: b.address, logo: asset(br?.logo_path), ...brandVars({ primary_color: br?.primary_color || '#5EC8B8', theme: br?.theme || 'dark' }), theme: br?.theme || 'dark' },
      offer: { when: whenText(b, o.starts_at), service: o.service, staff: o.staff, customer: o.customer, reason: o.reason, expiresAt: o.expires_at, live, status: o.slot_status !== 'open' && o.status !== 'accepted' ? 'taken' : o.status } };
  });
}
export async function offerRespond(token: string, req: NextRequest) {
  rateLimit('offer:' + clientIp(req), 30, 10 * 60000);
  const d = await body(req, z.object({ accept: z.boolean() }));
  const bid = await offerBiz(token);
  return withBusiness(bid, async (q) => {
    const r = await respondOffer(q, token, d.accept);
    return { ...r, manage: r.appointmentId ? manageLink(r.appointmentId) : null };
  });
}

// ---------- תשלום מדומה (עד שיחובר ספק סליקה) ----------
async function payBiz(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const r = await withSystem((q) => q.one('SELECT business_id FROM payments WHERE id=$1', [id]));
  if (!r) throw notFound();
  return r.business_id as string;
}
export async function payGet(id: string, s: string | null) {
  if (!s || !verifyPaymentCallback(id, s)) throw forbidden('הקישור לא תקין');
  const bid = await payBiz(id);
  return withBusiness(bid, async (q) => {
    const b = await getBusiness(q, bid);
    const p = await q.one('SELECT p.amount_agorot, p.status, p.appointment_id, a.starts_at, a.status AS appt_status, a.hold_expires_at FROM payments p LEFT JOIN appointments a ON a.id=p.appointment_id WHERE p.id=$1', [id]);
    return { business: b.name, amount: shekel(p.amount_agorot), status: p.status, when: p.starts_at ? whenText(b, p.starts_at) : null, apptStatus: p.appt_status, holdExpiresAt: p.hold_expires_at, manage: p.appointment_id ? manageLink(p.appointment_id) : null, mock: (process.env.PAYMENTS_PROVIDER || 'mock') === 'mock' };
  });
}
export async function payMockComplete(id: string, s: string | null) {
  if ((process.env.PAYMENTS_PROVIDER || 'mock') !== 'mock') throw forbidden();
  if (!s || !verifyPaymentCallback(id, s)) throw forbidden('הקישור לא תקין');
  const bid = await payBiz(id);
  return withBusiness(bid, async (q) => {
    const b = await getBusiness(q, bid);
    await depositPaid(q, b, id);
    const p = await q.one('SELECT appointment_id FROM payments WHERE id=$1', [id]);
    const a = await q.one('SELECT status FROM appointments WHERE id=$1', [p.appointment_id]);
    return { ok: true, apptStatus: a.status, manage: manageLink(p.appointment_id) };
  });
}

