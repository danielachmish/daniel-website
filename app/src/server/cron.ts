// משימות רקע. ב-Vercel רץ מ-/api/cron/tick (כל דקה), ומקומית מ-scripts/worker.ts.
import { withSystem, withBusiness } from '@/lib/db';
import { sendOne, enqueue } from './messages';
import { fillTick } from './fill';
import { getBusiness, cancelAppointment, whenText } from './booking';
import { TPL, BTN, render, type Lang } from './i18n';
import { bookLink } from './links';

export async function sendOutbox(limit = 100, budgetMs = 40000) {
  // שלב 1: תופסים קבוצה בעסקה קצרה ודוחים אותה ב-5 דקות (חכירה). SKIP LOCKED מונע שני תהליכים על אותה הודעה.
  const msgs = await withSystem((q) => q(`UPDATE messages SET send_after = now() + interval '5 minutes' WHERE id IN (
      SELECT id FROM messages WHERE status='queued' AND direction='out' AND send_after <= now() AND attempts < 5
      ORDER BY send_after LIMIT $1 FOR UPDATE SKIP LOCKED) RETURNING *`, [limit]));
  // שלב 2: כל הודעה בעסקה משלה, כך שכשל באחת לא מחזיר את מה שכבר נשלח
  const t0 = Date.now();
  let sent = 0;
  const left: string[] = [];
  for (const m of msgs) {
    if (Date.now() - t0 > budgetMs) { left.push(m.id); continue; }
    try { if (await withSystem((q) => sendOne(q, m))) sent++; }
    catch (e) { await withSystem((q) => q("UPDATE messages SET attempts=attempts+1, error=$2 WHERE id=$1", [m.id, String((e as Error)?.message || e).slice(0, 300)])); }
  }
  // מה שלא הספקנו חוזר לתור מיד
  if (left.length) await withSystem((q) => q("UPDATE messages SET send_after=now() WHERE id = ANY($1::uuid[]) AND status='queued'", [left]));
  return { picked: msgs.length, sent };
}

export async function reminders() {
  // תורים ב-26 השעות הקרובות שעוד לא קיבלו את התזכורת המתאימה
  const due = await withSystem((q) => q(`SELECT a.id, a.business_id, a.starts_at, a.created_at, a.reminders_sent, b.settings
    FROM appointments a JOIN businesses b ON b.id=a.business_id
    WHERE a.status IN ('booked','confirmed') AND a.starts_at > now() AND a.starts_at < now() + interval '26 hours' AND b.status='active'`));
  let n = 0;
  for (const a of due) {
    const hours: number[] = a.settings?.reminders?.hoursBefore || [24, 3];
    const left = (+new Date(a.starts_at) - Date.now()) / 3600000;
    const atCreate = (+new Date(a.starts_at) - +new Date(a.created_at)) / 3600000;
    // התזכורת הקרובה ביותר שהגיע זמנה, ושלא הייתה מיותרת (תור שנקבע לפני שעה לא מקבל "תזכורת 24 שעות")
    const h = hours.filter((x) => left <= x && atCreate > x + 0.5 && !(a.reminders_sent || []).includes(x)).sort((x, y) => x - y)[0];
    if (h === undefined) continue;
    await withBusiness(a.business_id, async (q) => {
      const lock = await q.one(`UPDATE appointments SET reminders_sent = array_append(reminders_sent, $2::int) WHERE id=$1 AND NOT ($2 = ANY(reminders_sent)) AND status IN ('booked','confirmed') RETURNING *`, [a.id, h]);
      if (!lock) return;
      const biz = await getBusiness(q, a.business_id);
      const c = await q.one('SELECT * FROM customers WHERE id=$1', [lock.customer_id]);
      const lang = (c.lang || 'he') as Lang;
      const confirmed = lock.status === 'confirmed';
      await enqueue(q, { businessId: biz.id, customerId: c.id, appointmentId: lock.id, to: c.phone, lang, kind: 'reminder', body: render(TPL.reminder, lang, { biz: biz.name, when: whenText(biz, lock.starts_at) }),
        buttons: confirmed ? [{ id: `change:${lock.id}`, title: BTN.change[lang] }, { id: `cancel:${lock.id}`, title: BTN.cancel[lang] }]
          : [{ id: `coming:${lock.id}`, title: BTN.coming[lang] }, { id: `change:${lock.id}`, title: BTN.change[lang] }, { id: `cancel:${lock.id}`, title: BTN.cancel[lang] }] });
      n++;
    });
  }
  return { reminders: n };
}

export async function expireHolds() {
  const due = await withSystem((q) => q("SELECT id, business_id FROM appointments WHERE status='pending_deposit' AND hold_expires_at < now() LIMIT 200"));
  for (const a of due) {
    await withBusiness(a.business_id, async (q) => {
      const biz = await getBusiness(q, a.business_id);
      // נעילה: אם המקדמה שולמה בדיוק עכשיו, הסטטוס כבר לא pending_deposit ולא נבטל תור ששולם
      const cur = await q.one("SELECT * FROM appointments WHERE id=$1 AND status='pending_deposit' AND hold_expires_at < now() FOR UPDATE", [a.id]);
      if (!cur) return;
      await cancelAppointment(q, biz, { kind: 'system' }, a.id, { by: 'system', reason: 'deposit_not_paid', notify: false, fill: false });
      await q("UPDATE payments SET status='failed' WHERE appointment_id=$1 AND kind='deposit' AND status='pending'", [a.id]);
      const c = await q.one('SELECT * FROM customers WHERE id=$1', [cur.customer_id]);
      await enqueue(q, { businessId: biz.id, customerId: c.id, appointmentId: a.id, to: c.phone, lang: c.lang, kind: 'hold_expired', urgent: true, body: render(TPL.hold_expired, c.lang, { biz: biz.name, when: whenText(biz, cur.starts_at), link: bookLink(biz.slug) }) });
    });
  }
  return { expired: due.length };
}

export async function attention() {
  // לא אישר הגעה עד X שעות לפני: מסומן לבעל העסק (לא מבוטל אוטומטית)
  const r = await withSystem((q) => q(`UPDATE appointments a SET attention='unconfirmed', updated_at=now() FROM businesses b
    WHERE b.id=a.business_id AND a.status='booked' AND a.attention IS NULL AND cardinality(a.reminders_sent) > 0
      AND a.starts_at > now() AND a.starts_at < now() + make_interval(hours => coalesce((b.settings->'reminders'->>'confirmDeadlineHours')::int, 4)) RETURNING a.id`));
  // בקשת תור שלא אושרה והגיע זמנה
  const p = await withSystem((q) => q("UPDATE appointments SET attention='approval_overdue', updated_at=now() WHERE status='pending_approval' AND attention IS NULL AND starts_at < now() + interval '2 hours' RETURNING id"));
  return { unconfirmed: r.length, approvalOverdue: p.length };
}

export async function fill() {
  await withSystem(async (q) => {
    const gone = await q("UPDATE freed_slots SET status='expired' WHERE status='open' AND starts_at < now() RETURNING id");
    if (gone.length) await q("UPDATE slot_offers SET status='expired' WHERE freed_slot_id = ANY($1::uuid[]) AND status IN ('queued','sent')", [gone.map((g: any) => g.id)]);
  });
  const bids = await withSystem((q) => q("SELECT DISTINCT business_id FROM freed_slots WHERE status='open'"));
  for (const b of bids) await withBusiness(b.business_id, (q) => fillTick(q));
  return { fillBusinesses: bids.length };
}

export async function tick() {
  const out: Record<string, unknown> = {};
  for (const [k, fn] of Object.entries({ holds: expireHolds, fill, reminders, attention, outbox: () => sendOutbox() })) {
    try { out[k] = await fn(); } catch (e: any) { out[k] = { error: e.message }; console.error('[cron]', k, e); }
  }
  return out;
}
