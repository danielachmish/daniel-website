// תור הודעות יוצאות (outbox): כל הודעה נשמרת במסד, ותהליך רקע שולח אותה.
// וואטסאפ קודם; אם נכשל, SMS. בשבת וחג (אם העסק ביקש) ההודעה נדחית למוצאי שבת.
import type { Q } from '@/lib/db';
import { closures } from '@/lib/jewish-calendar';
import { settingsOf } from './settings';
import { deliver } from './providers/messaging';
import { manageLink } from './links';

export type Enqueue = {
  businessId: string;
  customerId?: string | null;
  appointmentId?: string | null;
  to: string;
  body: string;
  buttons?: { id: string; title: string }[];
  kind: string;
  lang?: string;
  author?: 'bot' | 'staff' | 'system';
  channel?: 'whatsapp' | 'sms';
  conversationId?: string | null;
  sendAfter?: Date;
  urgent?: boolean; // ביטול חירום / קוד: לא נדחה בשבת
};

export async function quietUntil(q: Q, businessId: string, at: Date): Promise<Date | null> {
  const b = await q.one('SELECT city, settings FROM businesses WHERE id=$1', [businessId]);
  if (!b) return null;
  const s = settingsOf(b.settings);
  if (!s.reminders.quietShabbat) return null;
  const c = closures(new Date(at.getTime() - 86400000), new Date(at.getTime() + 86400000), b.city).find((c) => c.start <= at && at < c.end);
  return c ? c.end : null;
}

export async function enqueue(q: Q, m: Enqueue) {
  let sendAfter = m.sendAfter || new Date();
  if (!m.urgent) {
    const quiet = await quietUntil(q, m.businessId, sendAfter);
    if (quiet) sendAfter = new Date(quiet.getTime() + 5 * 60000);
  }
  let convId = m.conversationId || null;
  if (!convId && (m.channel || 'whatsapp') === 'whatsapp') {
    const c = await q.one(`INSERT INTO conversations (business_id, customer_id, peer_phone, channel) VALUES ($1,$2,$3,'whatsapp')
      ON CONFLICT (business_id, peer_phone, channel) DO UPDATE SET customer_id=coalesce(conversations.customer_id, EXCLUDED.customer_id) RETURNING id`, [m.businessId, m.customerId || null, m.to]);
    convId = c.id;
  }
  const r = await q.one(`INSERT INTO messages (business_id, conversation_id, customer_id, appointment_id, direction, author, channel, to_phone, body, buttons, kind, lang, send_after)
    VALUES ($1,$2,$3,$4,'out',$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, [
    m.businessId, convId, m.customerId || null, m.appointmentId || null, m.author || 'system', m.channel || 'whatsapp', m.to, m.body,
    m.buttons ? JSON.stringify(m.buttons) : null, m.kind, m.lang || 'he', sendAfter,
  ]);
  if (convId) await q('UPDATE conversations SET last_message_at=now() WHERE id=$1', [convId]);
  return r.id as string;
}

/** שולח הודעה אחת מה-outbox (נקרא מתהליך הרקע, בהקשר מערכת) */
export async function sendOne(q: Q, msg: any) {
  const biz = await q.one('SELECT whatsapp_status, settings FROM businesses WHERE id=$1', [msg.business_id]);
  let res: Awaited<ReturnType<typeof deliver>>;
  try {
    res = await deliver({ channel: msg.channel, to: msg.to_phone, body: msg.body, buttons: msg.buttons || undefined, fromPhoneNumberId: biz?.whatsapp_status === 'connected' ? biz?.settings?.waPhoneNumberId : null });
  } catch (e) {
    // תקלת רשת או timeout: נחשב כשליחה שנכשלה (עם ניסיון חוזר), לא מפיל את כל הקבוצה
    res = { ok: false, error: String((e as Error)?.message || e).slice(0, 300) } as any;
  }
  const month = new Date().toISOString().slice(0, 7);
  if (res.ok) {
    await q("UPDATE messages SET status='sent', provider_id=$2, cost_micro_usd=$3, attempts=attempts+1 WHERE id=$1", [msg.id, res.providerId, res.costMicroUsd]);
    await q(`INSERT INTO usage_costs (business_id, month, kind, units, cost_micro_usd) VALUES ($1,$2,$3,1,$4)
      ON CONFLICT (business_id, month, kind) DO UPDATE SET units=usage_costs.units+1, cost_micro_usd=usage_costs.cost_micro_usd+$4`, [msg.business_id, month, msg.channel, res.costMicroUsd]);
    return true;
  }
  if (msg.channel === 'whatsapp') {
    // גיבוי: SMS (בלי כפתורים)
    await q("UPDATE messages SET status='failed', error=$2, attempts=attempts+1 WHERE id=$1", [msg.id, res.error]);
    const smsBody = msg.buttons?.length && msg.appointment_id ? `${msg.body}\n${manageLink(msg.appointment_id)}` : msg.body;
    await q(`INSERT INTO messages (business_id, conversation_id, customer_id, appointment_id, direction, author, channel, to_phone, body, kind, lang)
      VALUES ($1,NULL,$2,$3,'out',$4,'sms',$5,$6,$7,$8)`, [msg.business_id, msg.customer_id, msg.appointment_id, msg.author, msg.to_phone, smsBody, (msg.kind || '') + ':sms_fallback', msg.lang]);
    return false;
  }
  const attempts = (msg.attempts || 0) + 1;
  if (attempts >= 3) await q("UPDATE messages SET status='failed', error=$2, attempts=$3 WHERE id=$1", [msg.id, res.error, attempts]);
  else await q("UPDATE messages SET attempts=$2, error=$3, send_after=now() + interval '2 minutes' WHERE id=$1", [msg.id, attempts, res.error]);
  return false;
}
