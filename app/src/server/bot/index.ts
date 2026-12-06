// נקודת הכניסה להודעות נכנסות (וואטסאפ/SMS): כפתורים, הגבלות, בוט, ותיבת ההודעות של העסק.
import { audit, withBusiness, type Q } from '@/lib/db';
import { getBusiness, setStatus, whenText } from '../booking';
import { enqueue } from '../messages';
import { respondOffer } from '../fill';
import { rulesTurn, type State } from './rules';
import { llmTurn, llmAvailable } from './llm';
import { detectLang } from './nlu';
import { TPL, BTN, render } from '../i18n';
import { manageLink } from '../links';
import type { BotCtx } from './tools';

export type Inbound = { businessId: string; from: string; text?: string | null; buttonId?: string | null; channel?: 'whatsapp' | 'sms'; providerId?: string };

const OK = { he: 'מעולה, נתראה ✓', ar: 'ممتاز، نراك ✓', en: 'Great, see you ✓', ru: 'Отлично, до встречи ✓' } as const;
const FILLED = { he: 'מעולה! התור שלך נקבע ל{when} ✓', ar: 'ممتاز! تم حجز موعدك {when} ✓', en: 'Great! You are booked for {when} ✓', ru: 'Отлично! Вы записаны на {when} ✓' } as const;

export async function handleInbound(m: Inbound) {
  return withBusiness(m.businessId, (q) => handle(q, m));
}

async function handle(q: Q, m: Inbound) {
  const biz = await getBusiness(q, m.businessId);
  const channel = m.channel || 'whatsapp';
  if (m.providerId && (await q.one('SELECT 1 FROM messages WHERE provider_id=$1', [m.providerId]))) return { duplicate: true };
  const cust = await q.one('SELECT * FROM customers WHERE phone=$1 AND deleted_at IS NULL AND merged_into IS NULL', [m.from]);
  const conv = await q.one(`INSERT INTO conversations (business_id, customer_id, peer_phone, channel, last_inbound_at) VALUES ($1,$2,$3,$4,now())
    ON CONFLICT (business_id, peer_phone, channel) DO UPDATE SET last_inbound_at=now(), last_message_at=now(), customer_id=coalesce(conversations.customer_id, EXCLUDED.customer_id) RETURNING *`, [biz.id, cust?.id || null, m.from, channel]);
  const body = m.text || (m.buttonId ? `[${m.buttonId}]` : '');
  await q(`INSERT INTO messages (business_id, conversation_id, customer_id, direction, author, channel, to_phone, body, status, provider_id) VALUES ($1,$2,$3,'in','customer',$4,$5,$6,'received',$7)`,
    [biz.id, conv.id, cust?.id || null, channel, m.from, body, m.providerId || null]);
  const lang = (cust?.lang || (m.text ? detectLang(m.text) : 'he')) as 'he' | 'ar' | 'en' | 'ru';
  const reply = (text: string, buttons?: { id: string; title: string }[], author: 'bot' | 'system' = 'bot') =>
    enqueue(q, { businessId: biz.id, customerId: cust?.id, to: m.from, body: text, buttons, kind: 'bot_reply', author, conversationId: conv.id, channel, urgent: true, lang });

  // הגבלת קצב: יותר מ-20 הודעות ב-10 דקות -> הבוט עוצר ומעביר לאדם
  const recent = await q.one("SELECT count(*)::int n FROM messages WHERE conversation_id=$1 AND direction='in' AND created_at > now() - interval '10 minutes'", [conv.id]);
  if (recent.n > 20) {
    if (!conv.needs_attention) await q("UPDATE conversations SET needs_attention=true, mode='human', attention_reason='הצפת הודעות' WHERE id=$1", [conv.id]);
    return { throttled: true };
  }

  // כפתורים מהודעות המערכת (תזכורת, הצעת מקום, אישור תור)
  if (m.buttonId) {
    const [kind, arg] = m.buttonId.split(':');
    if ((kind === 'confirm' || kind === 'coming') && arg) {
      const a = await q.one('SELECT a.* FROM appointments a JOIN customers c ON c.id=a.customer_id WHERE a.id=$1 AND c.phone=$2', [arg, m.from]);
      if (a && a.status === 'booked') await setStatus(q, biz, { kind: 'customer', id: a.customer_id }, a.id, 'confirmed');
      await reply(OK[lang], undefined, 'system');
      return { handled: 'confirm' };
    }
    if (kind === 'offer_yes' || kind === 'offer_no') {
      const r = await respondOffer(q, arg, kind === 'offer_yes');
      if (kind === 'offer_no') await reply(OK[lang].replace('נתראה', 'תודה על העדכון'), undefined, 'system');
      else if (r.ok) await reply(FILLED[lang].replace('{when}', r.when || ''), undefined, 'system');
      else await reply(render(TPL.offer_taken, lang, {}), undefined, 'system');
      return { handled: 'offer', result: r.status };
    }
    if (kind === 'cal' && arg) { await reply(manageLink(arg), undefined, 'system'); return { handled: 'cal' }; }
    if ((kind === 'cancel' || kind === 'change') && arg) {
      // ממשיכים בבוט עם הקשר מתאים
      const a = await q.one('SELECT a.id, a.starts_at FROM appointments a JOIN customers c ON c.id=a.customer_id WHERE a.id=$1 AND c.phone=$2', [arg, m.from]);
      if (!a) return { handled: 'none' };
      if (kind === 'cancel') {
        await q('UPDATE conversations SET state=$2 WHERE id=$1', [conv.id, JSON.stringify({ intent: 'cancel', stage: 'confirm_cancel', apptId: a.id })]);
        const yes = { he: 'כן, לבטל', ar: 'نعم، إلغاء', en: 'Yes, cancel', ru: 'Да, отменить' }[lang];
        const no = { he: 'לא, להשאיר', ar: 'لا، إبقاء', en: 'No, keep it', ru: 'Нет, оставить' }[lang];
        await reply(`${{ he: 'לבטל את התור', ar: 'إلغاء الموعد', en: 'Cancel your appointment', ru: 'Отменить запись' }[lang]} ${whenText(biz, a.starts_at)}?`, [{ id: 'yes', title: yes }, { id: 'no', title: no }]);
        return { handled: 'cancel_ask' };
      }
      const svc = await q.one('SELECT service_id FROM appointment_items WHERE appointment_id=$1 LIMIT 1', [a.id]);
      await q('UPDATE conversations SET state=$2 WHERE id=$1', [conv.id, JSON.stringify({ intent: 'reschedule', stage: 'reschedule_slot', apptId: a.id, serviceId: svc?.service_id, offered: [] })]);
      await reply({ he: 'לאיזה יום ושעה להזיז? למשל "מחר בערב"', ar: 'إلى أي يوم ووقت؟', en: 'Move to when?', ru: 'На когда перенести?' }[lang]);
      return { handled: 'change_ask' };
    }
  }

  // שיחה בטיפול אדם: הבוט שותק
  if (conv.mode === 'human') {
    await q('UPDATE conversations SET needs_attention=true WHERE id=$1', [conv.id]);
    return { human: true };
  }
  const bs = await q.one('SELECT * FROM bot_settings WHERE business_id=$1', [biz.id]);
  if (!bs?.enabled) {
    await q("UPDATE conversations SET needs_attention=true, attention_reason='הבוט כבוי' WHERE id=$1", [conv.id]);
    return { botOff: true };
  }
  const ctx: BotCtx = { q, biz, phone: m.from, conversationId: conv.id, customerId: cust?.id || null, settings: bs };
  const month = new Date().toISOString().slice(0, 7);
  if (bs.usage_month !== month) await q('UPDATE bot_settings SET used_micro_usd=0, usage_month=$2 WHERE business_id=$1', [biz.id, month]);
  const underCap = bs.usage_month !== month || bs.used_micro_usd < bs.monthly_cap_micro_usd;

  // כפתורי הבוט עצמו (slot:/svc:/appt:/yes/no) ושיחה בלי מודל -> מנהל הכללים
  const st: State = conv.state || {};
  const useLlm = llmAvailable() && underCap && !m.buttonId && process.env.BOT_ENGINE !== 'rules';
  if (useLlm) {
    const hist = (await q("SELECT direction, body FROM messages WHERE conversation_id=$1 AND created_at > now() - interval '1 day' ORDER BY created_at DESC LIMIT 13", [conv.id])).reverse().slice(0, -1);
    try {
      const r = await llmTurn(ctx, hist.map((h: any) => ({ role: h.direction === 'in' ? 'user' : 'assistant', text: h.body })), m.text || '');
      await q('UPDATE bot_settings SET used_micro_usd=used_micro_usd+$2 WHERE business_id=$1', [biz.id, r.cost]);
      await q(`INSERT INTO usage_costs (business_id, month, kind, units, cost_micro_usd) VALUES ($1,$2,'ai',1,$3) ON CONFLICT (business_id, month, kind) DO UPDATE SET units=usage_costs.units+1, cost_micro_usd=usage_costs.cost_micro_usd+$3`, [biz.id, month, r.cost]);
      if (r.text) await reply(r.text);
      else if (r.handoff) await reply({ he: `אני מעביר/ה את השיחה ל${biz.name}, יחזרו אליך כאן בהקדם 🙏`, ar: `سأحوّل المحادثة إلى ${biz.name} 🙏`, en: `Passing this to ${biz.name} 🙏`, ru: `Передаю в ${biz.name} 🙏` }[lang]);
      await q("UPDATE conversations SET state='{}' WHERE id=$1", [conv.id]);
      return { engine: 'llm', handoff: r.handoff };
    } catch (e) {
      console.error('[bot] llm failed, falling back to rules', e);
    }
  }
  const { reply: out, state } = await rulesTurn(ctx, m.text || '', m.buttonId || null, st, lang);
  await q('UPDATE conversations SET state=$2 WHERE id=$1', [conv.id, JSON.stringify(state || {})]);
  await reply(out.text, out.buttons);
  await audit(q, { businessId: biz.id, actorKind: 'bot', actorId: conv.id, action: 'bot.reply', entity: 'conversation', entityId: conv.id, data: { engine: 'rules', handoff: !!out.handoff } });
  return { engine: 'rules', reply: out, state };
}

/** שיחה שלא נענתה: וואטסאפ מיידי (אם העסק הפעיל) */
export async function handleMissedCall(businessId: string, caller: string) {
  return withBusiness(businessId, async (q) => {
    const biz = await getBusiness(q, businessId);
    const bs = await q.one('SELECT missed_call_message FROM bot_settings WHERE business_id=$1', [businessId]);
    const mc = await q.one('INSERT INTO missed_calls (business_id, caller_phone) VALUES ($1,$2) RETURNING id', [businessId, caller]);
    const recent = await q.one("SELECT count(*)::int n FROM missed_calls WHERE business_id=$1 AND caller_phone=$2 AND whatsapp_sent AND called_at > now() - interval '12 hours'", [businessId, caller]);
    if (bs?.missed_call_message && recent.n === 0) {
      const cust = await q.one('SELECT id, lang FROM customers WHERE phone=$1 AND deleted_at IS NULL', [caller]);
      await enqueue(q, { businessId, customerId: cust?.id, to: caller, kind: 'missed_call', urgent: true, lang: cust?.lang || 'he', body: render(TPL.missed_call, cust?.lang || 'he', { biz: biz.name, link: `${process.env.APP_URL}/b/${biz.slug}` }) });
      await q('UPDATE missed_calls SET whatsapp_sent=true WHERE id=$1', [mc.id]);
    }
    return { id: mc.id };
  });
}

export const _btn = BTN;
