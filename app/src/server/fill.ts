// מילוי חכם: מקום שהתפנה מוצע ללקוח אחד בכל פעם, עם זמן קצוב, עד שמתמלא.
// סדר: (א) רשימת המתנה (ב) מי שיש לו תור מאוחר יותר השבוע (ג) לקוחות קבועים שהסכימו לשיווק.
import { audit, type Q } from '@/lib/db';
import { randomToken } from '@/lib/crypto';
import { localParts, addDays, zonedTime } from '@/lib/time';
import { enqueue } from './messages';
import { TPL, BTN, render, type Lang } from './i18n';
import { createAppointment, rescheduleAppointment, whenText, type Biz, getBusiness } from './booking';
import { offerLink } from './links';

export async function buildCandidates(q: Q, biz: Biz, slotId: string) {
  const fs = await q.one('SELECT * FROM freed_slots WHERE id=$1', [slotId]);
  if (!fs || fs.status !== 'open') return [];
  const loc = localParts(new Date(fs.starts_at), biz.timezone);
  const durMin = (new Date(fs.ends_at).getTime() - new Date(fs.starts_at).getTime()) / 60000;
  const cands: { customerId: string; reason: 'waitlist' | 'earlier' | 'regular'; ref?: string }[] = [];
  const seen = new Set<string>();
  const add = (customerId: string, reason: any, ref?: string) => { if (!seen.has(customerId)) { seen.add(customerId); cands.push({ customerId, reason, ref }); } };

  // (א) רשימת המתנה: אותו יום, חלון שעות מתאים, שירות שנכנס בזמן שהתפנה
  const wl = await q(`SELECT w.id, w.customer_id FROM waitlist_entries w JOIN services s ON s.id=w.service_id JOIN customers c ON c.id=w.customer_id
    WHERE w.status='waiting' AND w.day=$1 AND w.from_min <= $2 AND w.to_min >= $2 + s.duration_min AND s.duration_min <= $3
    AND (w.staff_resource_id IS NULL OR w.staff_resource_id = $4) AND c.deleted_at IS NULL AND coalesce(c.flag,'') <> 'blocked' ORDER BY w.created_at`,
    [loc.date, loc.minutes, durMin, fs.staff_resource_id]);
  for (const w of wl) add(w.customer_id, 'waitlist', w.id);

  // (ב) מי שיש לו תור מאוחר יותר השבוע, לאותו שירות: "רוצה להקדים?"
  if (biz.s.fill.includeEarlier && fs.service_id) {
    const weekEnd = zonedTime(addDays(loc.date, 7), 0, biz.timezone);
    const later = await q(`SELECT a.id, a.customer_id FROM appointments a JOIN appointment_items i ON i.appointment_id=a.id
      WHERE a.status IN ('booked','confirmed') AND a.starts_at > $1 AND a.starts_at < $2 AND i.service_id=$3 AND a.id <> coalesce($4, '00000000-0000-0000-0000-000000000000'::uuid)
      AND (SELECT count(*) FROM appointment_items x WHERE x.appointment_id=a.id) = 1 ORDER BY a.starts_at`, [fs.ends_at, weekEnd, fs.service_id, fs.source_appointment_id]);
    for (const a of later) add(a.customer_id, 'earlier', a.id);
  }

  // (ג) לקוחות קבועים שהגיע זמנם, רק אם הסכימו לשיווק
  if (biz.s.fill.includeRegulars && fs.service_id) {
    const regs = await q(`WITH v AS (SELECT a.customer_id, max(a.starts_at) last, count(*) n,
        extract(epoch FROM (max(a.starts_at) - min(a.starts_at))) / nullif(count(*)-1,0) / 86400 AS avg_days
      FROM appointments a JOIN appointment_items i ON i.appointment_id=a.id WHERE a.status='completed' AND i.service_id=$1 GROUP BY a.customer_id)
      SELECT v.customer_id FROM v JOIN customers c ON c.id=v.customer_id
      WHERE c.marketing_consent AND c.deleted_at IS NULL AND coalesce(c.flag,'') <> 'blocked' AND v.n >= 2 AND now() - v.last >= make_interval(days => greatest(7, (v.avg_days * 0.8)::int))
      AND NOT EXISTS (SELECT 1 FROM appointments f WHERE f.customer_id=v.customer_id AND f.starts_at > now() AND f.status NOT IN ('cancelled','no_show'))
      ORDER BY v.last LIMIT 10`, [fs.service_id]);
    for (const r of regs) add(r.customer_id, 'regular');
  }
  return cands;
}

export async function startFill(q: Q, biz: Biz, slotId: string) {
  const existing = await q.one('SELECT count(*)::int n FROM slot_offers WHERE freed_slot_id=$1', [slotId]);
  if (existing.n > 0) return;
  const cands = await buildCandidates(q, biz, slotId);
  let rank = 0;
  for (const c of cands) await q('INSERT INTO slot_offers (business_id, freed_slot_id, customer_id, reason, rank, token) VALUES ($1,$2,$3,$4,$5,$6)', [biz.id, slotId, c.customerId, c.reason, rank++, randomToken(16)]);
  if (!cands.length) { await q("UPDATE freed_slots SET status='expired' WHERE id=$1 AND status='open'", [slotId]); return; }
  await advance(q, biz, slotId);
}

/** שולח את ההצעה הבאה (או לכולם במצב "מי שראשון") */
export async function advance(q: Q, biz: Biz, slotId: string) {
  const fs = await q.one('SELECT * FROM freed_slots WHERE id=$1 FOR UPDATE', [slotId]);
  if (!fs || fs.status !== 'open') return;
  if (new Date(fs.starts_at).getTime() - Date.now() < 10 * 60000) { await q("UPDATE freed_slots SET status='expired' WHERE id=$1", [slotId]); await q("UPDATE slot_offers SET status='cancelled' WHERE freed_slot_id=$1 AND status IN ('queued','sent')", [slotId]); return; }
  const live = await q.one("SELECT count(*)::int n FROM slot_offers WHERE freed_slot_id=$1 AND status='sent'", [slotId]);
  if (live.n > 0 && fs.mode === 'sequential') return;
  const next = await q(`SELECT o.*, c.name, c.phone, c.lang FROM slot_offers o JOIN customers c ON c.id=o.customer_id WHERE o.freed_slot_id=$1 AND o.status='queued' ORDER BY rank ${fs.mode === 'sequential' ? 'LIMIT 1' : ''}`, [slotId]);
  if (!next.length) {
    if (live.n === 0) await q("UPDATE freed_slots SET status='expired' WHERE id=$1", [slotId]);
    return;
  }
  // זמן קצוב: 15 דקות כברירת מחדל, קצר יותר כשהתור קרוב (רבע מהזמן שנשאר, מינימום 5)
  const left = (new Date(fs.starts_at).getTime() - Date.now()) / 60000;
  const minutes = Math.max(5, Math.min(biz.s.fill.offerMinutes, Math.floor(left / 4)));
  const svc = fs.service_id ? await q.one('SELECT name FROM services WHERE id=$1', [fs.service_id]) : null;
  for (const o of next) {
    await q("UPDATE slot_offers SET status='sent', sent_at=now(), expires_at=now() + make_interval(mins => $2) WHERE id=$1", [o.id, minutes]);
    const lang = (o.lang || 'he') as Lang;
    const tpl = o.reason === 'earlier' ? TPL.offer_earlier : TPL.offer;
    await enqueue(q, {
      businessId: biz.id, customerId: o.customer_id, to: o.phone, lang, kind: 'offer', urgent: true,
      body: render(tpl, lang, { name: o.name, biz: biz.name, when: whenText(biz, fs.starts_at), service: svc?.name || '', minutes }) + `\n${offerLink(o.token)}`,
      buttons: [{ id: `offer_yes:${o.token}`, title: BTN.yes[lang] }, { id: `offer_no:${o.token}`, title: BTN.no[lang] }],
    });
  }
}

export type OfferResult = { ok: boolean; status: 'filled' | 'taken' | 'expired' | 'declined' | 'invalid'; appointmentId?: string; when?: string };

/** הלקוח ענה להצעה. הראשון שמאשר מקבל, והמקום ננעל מיד. */
export async function respondOffer(q: Q, token: string, accept: boolean): Promise<OfferResult> {
  const o = await q.one('SELECT * FROM slot_offers WHERE token=$1 FOR UPDATE', [token]);
  if (!o) return { ok: false, status: 'invalid' };
  const biz = await getBusiness(q, o.business_id);
  const fs = await q.one('SELECT * FROM freed_slots WHERE id=$1 FOR UPDATE', [o.freed_slot_id]);
  const when = whenText(biz, fs.starts_at);
  if (!accept) {
    if (o.status === 'sent' || o.status === 'queued') await q("UPDATE slot_offers SET status='declined', responded_at=now() WHERE id=$1", [o.id]);
    await advance(q, biz, fs.id);
    return { ok: true, status: 'declined', when };
  }
  if (fs.status !== 'open') return { ok: false, status: 'taken', when };
  if (o.status !== 'sent' && !(fs.mode === 'broadcast' && o.status === 'sent')) return { ok: false, status: o.status === 'expired' ? 'expired' : 'taken', when };
  if (o.expires_at && new Date(o.expires_at) < new Date()) { await q("UPDATE slot_offers SET status='expired' WHERE id=$1", [o.id]); await advance(q, biz, fs.id); return { ok: false, status: 'expired', when }; }

  let apptId: string;
  try {
    await q('SAVEPOINT fill_try');
    if (o.reason === 'earlier') {
      const later = await q.one(`SELECT a.id, a.version FROM appointments a JOIN appointment_items i ON i.appointment_id=a.id WHERE a.customer_id=$1 AND a.starts_at > $2 AND a.status IN ('booked','confirmed') AND i.service_id=$3 ORDER BY a.starts_at LIMIT 1`, [o.customer_id, fs.ends_at, fs.service_id]);
      if (!later) throw new Error('no later appt');
      const r = await rescheduleAppointment(q, biz, { kind: 'customer', id: o.customer_id }, later.id, { start: fs.starts_at, staffId: fs.staff_resource_id, staffOverride: true });
      apptId = r.id;
    } else {
      const a = await createAppointment(q, biz, { kind: 'customer', id: o.customer_id }, { customerId: o.customer_id, serviceIds: [fs.service_id], staffId: fs.staff_resource_id, start: fs.starts_at, source: 'fill', staffOverride: true, skipDeposit: true });
      apptId = a.id;
    }
    await q('RELEASE SAVEPOINT fill_try');
  } catch (e: any) {
    await q('ROLLBACK TO SAVEPOINT fill_try');
    await q("UPDATE freed_slots SET status='cancelled' WHERE id=$1", [fs.id]);
    await q("UPDATE slot_offers SET status='cancelled' WHERE freed_slot_id=$1 AND status IN ('queued','sent')", [fs.id]);
    return { ok: false, status: 'taken', when };
  }
  await q("UPDATE slot_offers SET status='accepted', responded_at=now() WHERE id=$1", [o.id]);
  await q("UPDATE slot_offers SET status='cancelled' WHERE freed_slot_id=$1 AND id<>$2 AND status IN ('queued','sent')", [fs.id, o.id]);
  await q("UPDATE freed_slots SET status='filled', filled_appointment_id=$2 WHERE id=$1", [fs.id, apptId]);
  if (o.reason === 'waitlist') await q("UPDATE waitlist_entries SET status='booked' WHERE customer_id=$1 AND status='waiting' AND day=$2", [o.customer_id, localParts(new Date(fs.starts_at), biz.timezone).date]);
  await audit(q, { businessId: biz.id, actorKind: 'customer', actorId: o.customer_id, action: 'fill.accepted', entity: 'freed_slot', entityId: fs.id, data: { reason: o.reason, appointmentId: apptId } });
  // עדכון לבעל העסק: "התמלא ✓"
  const cust = await q.one('SELECT name FROM customers WHERE id=$1', [o.customer_id]);
  const owner = await q.one("SELECT u.phone FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.role='owner' AND m.active LIMIT 1");
  if (owner) await enqueue(q, { businessId: biz.id, to: owner.phone, kind: 'owner_filled', author: 'system', urgent: false, body: `התמלא ✓ (${cust.name}, ${when})` });
  return { ok: true, status: 'filled', appointmentId: apptId, when };
}

/** תהליך רקע: הצעות שפג תוקפן עוברות לבא בתור */
export async function fillTick(q: Q) {
  const expired = await q("UPDATE slot_offers SET status='expired' WHERE status='sent' AND expires_at < now() RETURNING freed_slot_id, business_id");
  const open = await q("SELECT id, business_id FROM freed_slots WHERE status='open'");
  const slots = new Map<string, string>();
  for (const r of [...expired.map((e: any) => ({ id: e.freed_slot_id, business_id: e.business_id })), ...open]) slots.set(r.id, r.business_id);
  for (const [id, bid] of slots) {
    await q("SELECT set_config('app.business_id', $1, true)", [bid]);
    const biz = await getBusiness(q, bid);
    const offers = await q.one('SELECT count(*)::int n FROM slot_offers WHERE freed_slot_id=$1', [id]);
    if (offers.n === 0) await startFill(q, biz, id);
    else await advance(q, biz, id);
  }
  return slots.size;
}
