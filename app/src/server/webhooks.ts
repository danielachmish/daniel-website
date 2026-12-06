// נקודות קבלה מספקים חיצוניים: וואטסאפ (Meta), שיחות שלא נענו (מרכזיה/ספק שיחות), תשלומים
import { withSystem, withBusiness } from '@/lib/db';
import { normalizePhone } from '@/lib/phone';
import { handleInbound, handleMissedCall } from './bot';
import { hmac, safeEqual } from '@/lib/crypto';
import { getBusiness, depositPaid } from './booking';
import { verifyPaymentCallback } from './providers/payments';

/** לאיזה עסק שייכת הודעה נכנסת?
 * 1) מספר וואטסאפ של העסק עצמו (מחובר) לפי phone_number_id
 * 2) מספר משותף: תג "#slug" בהודעה (מגיע מקישור wa.me מוכן בדף העסק)
 * 3) מספר משותף: השיחה האחרונה של הלקוח הזה */
export async function resolveBusiness(phoneNumberId: string | null, from: string, text: string | null): Promise<string | null> {
  return withSystem(async (q) => {
    if (phoneNumberId) {
      const b = await q.one("SELECT id FROM businesses WHERE whatsapp_status='connected' AND settings->>'waPhoneNumberId'=$1 AND status='active'", [phoneNumberId]);
      if (b) return b.id;
    }
    const tag = text?.match(/#([a-z0-9-]{3,40})/);
    if (tag) {
      const b = await q.one("SELECT id FROM businesses WHERE slug=$1 AND status='active'", [tag[1]]);
      if (b) return b.id;
    }
    const last = await q.one(`SELECT cv.business_id FROM conversations cv JOIN businesses b ON b.id=cv.business_id
      WHERE cv.peer_phone=$1 AND b.whatsapp_status <> 'connected' AND b.status='active' ORDER BY cv.last_message_at DESC LIMIT 1`, [from]);
    return last?.business_id || null;
  });
}

type MetaMsg = { from: string; id: string; type: string; text?: { body: string }; button?: { payload: string; text: string }; interactive?: { button_reply?: { id: string; title: string }; list_reply?: { id: string } } };

export async function handleMetaPayload(payload: any) {
  const results: unknown[] = [];
  for (const entry of payload?.entry || []) for (const ch of entry.changes || []) {
    const v = ch.value || {};
    const pnid = v.metadata?.phone_number_id || null;
    // עדכוני סטטוס (נמסר/נקרא/נכשל)
    for (const st of v.statuses || []) {
      const map: Record<string, string> = { sent: 'sent', delivered: 'delivered', read: 'read', failed: 'failed' };
      if (map[st.status]) await withSystem((q) => q("UPDATE messages SET status=$2, error=coalesce($3, error) WHERE provider_id=$1 AND direction='out'", [st.id, map[st.status], st.errors?.[0]?.title || null]));
    }
    for (const m of (v.messages || []) as MetaMsg[]) {
      const from = normalizePhone(m.from.startsWith('+') ? m.from : '+' + m.from);
      if (!from) continue;
      const text = m.text?.body || m.button?.text || null;
      const buttonId = m.interactive?.button_reply?.id || m.interactive?.list_reply?.id || m.button?.payload || null;
      const bid = await resolveBusiness(pnid, from, text);
      if (!bid) { results.push({ from, unresolved: true }); continue; }
      if (!['text', 'button', 'interactive'].includes(m.type)) {
        // תמונה/קול/מיקום: נרשם ומועבר לבעל העסק
        results.push(await handleInbound({ businessId: bid, from, text: `[${m.type}]`, providerId: m.id }));
        await withBusiness(bid, (q) => q("UPDATE conversations SET needs_attention=true, attention_reason='הודעה שאינה טקסט' WHERE business_id=$1 AND peer_phone=$2", [bid, from]));
        continue;
      }
      results.push(await handleInbound({ businessId: bid, from, text: text?.replace(/#[a-z0-9-]{3,40}/, '').trim() || (buttonId ? null : text), buttonId, providerId: m.id }));
    }
  }
  return results;
}

/** שיחה שלא נענתה. כל עסק מקבל כתובת חתומה משלו להגדרה אצל ספק השיחות / העברת שיחות */
export const callsKey = (businessId: string) => hmac('calls:' + businessId).slice(0, 32);
export async function handleCallWebhook(businessId: string, key: string | null, caller: string | null) {
  if (!key || !safeEqual(key, callsKey(businessId))) return { ok: false, status: 403 };
  const phone = normalizePhone(caller || '');
  if (!phone) return { ok: false, status: 400 };
  const exists = await withSystem((q) => q.one("SELECT 1 FROM businesses WHERE id=$1 AND status='active'", [businessId]));
  if (!exists) return { ok: false, status: 404 };
  return { ok: true, ...(await handleMissedCall(businessId, phone)) };
}

/** התראת תשלום מספק הסליקה. במצב mock: מזהה תשלום + חתימה פנימית */
export async function handlePaymentWebhook(paymentId: string, sig: string) {
  if (!verifyPaymentCallback(paymentId, sig)) return { ok: false, status: 403 };
  const p = await withSystem((q) => q.one('SELECT business_id FROM payments WHERE id=$1', [paymentId]));
  if (!p) return { ok: false, status: 404 };
  await withBusiness(p.business_id, async (q) => depositPaid(q, await getBusiness(q, p.business_id), paymentId));
  return { ok: true };
}

