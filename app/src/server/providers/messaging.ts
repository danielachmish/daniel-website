// שליחת הודעות: וואטסאפ (Meta Cloud API ישיר) ו-SMS. במצב mock ההודעות נרשמות בלבד.
import { appendFileSync } from 'node:fs';

export type OutMsg = {
  channel: 'whatsapp' | 'sms';
  to: string; // E.164
  body: string;
  buttons?: { id: string; title: string }[];
  template?: { name: string; lang: string; params: string[] } | null;
  fromPhoneNumberId?: string | null; // מספר הוואטסאפ של העסק, אם מחובר
};
export type SendResult = { ok: boolean; providerId?: string; error?: string; costMicroUsd: number };

// עלויות להערכה בלבד (מיקרו-דולר). מתעדכן בבדיקת המחירים בשלב 0.
const COST = { wa_utility: 5300, wa_marketing: 35300, wa_service: 0, sms: 30000 };

export const devOutbox: OutMsg[] = [];

async function sendMock(m: OutMsg, fail = false): Promise<SendResult> {
  devOutbox.push(m);
  if (devOutbox.length > 500) devOutbox.shift();
  try { appendFileSync('.dev-outbox.jsonl', JSON.stringify({ at: new Date().toISOString(), ...m }) + '\n'); } catch {}
  if (fail || m.to.endsWith('0000000')) return { ok: false, error: 'mock failure', costMicroUsd: 0 };
  return { ok: true, providerId: 'mock_' + Math.random().toString(36).slice(2), costMicroUsd: m.channel === 'sms' ? COST.sms : m.template ? COST.wa_utility : 0 };
}

async function sendWhatsAppMeta(m: OutMsg): Promise<SendResult> {
  const token = process.env.META_WA_TOKEN;
  const phoneId = m.fromPhoneNumberId || process.env.META_WA_PHONE_NUMBER_ID;
  if (!token || !phoneId) return { ok: false, error: 'whatsapp not configured', costMicroUsd: 0 };
  const to = m.to.replace('+', '');
  let payload: any;
  if (m.template) {
    payload = { messaging_product: 'whatsapp', to, type: 'template', template: { name: m.template.name, language: { code: m.template.lang }, components: [{ type: 'body', parameters: m.template.params.map((t) => ({ type: 'text', text: t })) }] } };
  } else if (m.buttons?.length) {
    payload = { messaging_product: 'whatsapp', to, type: 'interactive', interactive: { type: 'button', body: { text: m.body.slice(0, 1024) }, action: { buttons: m.buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) } })) } } };
  } else {
    payload = { messaging_product: 'whatsapp', to, type: 'text', text: { body: m.body.slice(0, 4096), preview_url: true } };
  }
  const r = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(10000) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: false, error: j?.error?.message || `http ${r.status}`, costMicroUsd: 0 };
  return { ok: true, providerId: j?.messages?.[0]?.id, costMicroUsd: m.template ? COST.wa_utility : COST.wa_service };
}

async function sendSms(m: OutMsg): Promise<SendResult> {
  // ספק ה-SMS ייבחר בשלב 0 (019 / InforU). עד אז: mock.
  if ((process.env.SMS_PROVIDER || 'mock') === 'mock') return sendMock({ ...m, channel: 'sms' });
  return { ok: false, error: 'sms provider not implemented: ' + process.env.SMS_PROVIDER, costMicroUsd: 0 };
}

export async function deliver(m: OutMsg): Promise<SendResult> {
  if (m.channel === 'sms') return sendSms(m);
  if ((process.env.MESSAGING_PROVIDER || 'mock') === 'mock') return sendMock(m);
  return sendWhatsAppMeta(m);
}

/** אימות חתימה של webhook מ-Meta (X-Hub-Signature-256) */
export async function verifyMetaSignature(raw: string, header: string | null): Promise<boolean> {
  const secret = process.env.META_APP_SECRET;
  if (!secret) return (process.env.MESSAGING_PROVIDER || 'mock') === 'mock';
  if (!header?.startsWith('sha256=')) return false;
  const { createHmac, timingSafeEqual } = await import('node:crypto');
  const expected = createHmac('sha256', secret).update(raw).digest('hex');
  const got = header.slice(7);
  return expected.length === got.length && timingSafeEqual(Buffer.from(expected), Buffer.from(got));
}
