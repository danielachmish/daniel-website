// הבוט עם Claude (מהשרת בלבד). המודל לא כותב למסד: כל פעולה עוברת בכלים ב-tools.ts.
import Anthropic from '@anthropic-ai/sdk';
import * as T from './tools';
import { todayIn, heWeekday, weekdayOf } from '@/lib/time';
import { shekel } from '@/lib/money';

const MODEL = process.env.BOT_MODEL || 'claude-opus-5-5';
// עלות להערכה (מיקרו-דולר לטוקן): $4 / $20 למיליון
const COST_IN = 4, COST_OUT = 20;

const TOOLS: Anthropic.Beta.BetaTool[] = [
  { name: 'check_availability', description: 'Find up to 3 free appointment times for a service. Always call this before proposing times; never invent availability.', strict: true,
    input_schema: { type: 'object', additionalProperties: false, required: ['service_id', 'date', 'day_part'], properties: {
      service_id: { type: 'string' }, date: { type: ['string', 'null'], description: 'YYYY-MM-DD in business local time, or null for the nearest days' },
      day_part: { type: ['string', 'null'], enum: ['morning', 'afternoon', 'evening', null] } } } },
  { name: 'book', description: 'Book an appointment at a start time returned by check_availability. Requires the customer name (ask for it if the customer is new).', strict: true,
    input_schema: { type: 'object', additionalProperties: false, required: ['service_id', 'start', 'name'], properties: { service_id: { type: 'string' }, start: { type: 'string', description: 'ISO start from check_availability' }, name: { type: ['string', 'null'] } } } },
  { name: 'my_appointments', description: "List this customer's upcoming appointments.", strict: true, input_schema: { type: 'object', additionalProperties: false, required: [], properties: {} } },
  { name: 'cancel_appointment', description: 'Cancel one of this customer\'s appointments. Confirm with the customer first.', strict: true,
    input_schema: { type: 'object', additionalProperties: false, required: ['appointment_id'], properties: { appointment_id: { type: 'string' } } } },
  { name: 'reschedule_appointment', description: 'Move one of this customer\'s appointments to a new start returned by check_availability.', strict: true,
    input_schema: { type: 'object', additionalProperties: false, required: ['appointment_id', 'start'], properties: { appointment_id: { type: 'string' }, start: { type: 'string' } } } },
  { name: 'handoff', description: 'Pass the conversation to the business owner: anger or complaints, medical questions, special requests, discounts, or whenever you are unsure.', strict: true,
    input_schema: { type: 'object', additionalProperties: false, required: ['reason'], properties: { reason: { type: 'string' } } } },
];

async function systemPrompt(c: T.BotCtx) {
  const info = await T.businessInfo(c);
  const services = await T.listServices(c);
  const svc = services.map((s: any) => `- ${s.name} (id ${s.id}): ${s.duration_min} דק׳, ${s.price_type === 'from' ? 'החל מ-' : ''}${shekel(s.price_agorot)} כולל מע"מ${s.deposit_agorot ? `, מקדמה ${shekel(s.deposit_agorot)}` : ''}${s.description ? ` · ${s.description}` : ''}`).join('\n');
  const kb = info.knowledge.map((k: any) => `ש: ${k.question}\nת: ${k.answer}`).join('\n\n');
  return `You are the WhatsApp booking assistant of "${info.name}", an Israeli small business. You act on its behalf, only within what it allows.

Reply in the customer's language (Hebrew by default; also Arabic, English, Russian). Short WhatsApp-style messages, warm and natural, no markdown headers. Understand slang and typos.

Rules:
- Answer only from the business data below. Never invent prices, discounts, policies or availability.
- To offer times, call check_availability first and offer at most 3 options. Book only a start returned by it.
- New customers: ask for their name before booking, and mention the cancellation policy briefly.
- Confirm before cancelling. You may only act on this customer's own appointments.
- Hand off (tool handoff) on anger, complaints, medical or health questions, requests outside the data, or when unsure. After a handoff, tell the customer the business will reply here.
- If a booking needs a deposit, send the payment link from the tool result and say the time is held for the stated minutes.

Business data
Address: ${[info.address, info.city].filter(Boolean).join(', ') || 'לא צוין'}${info.waze ? `\nWaze: ${info.waze}` : ''}
Hours:\n${info.hours}
Services:\n${svc}
Cancellation policy: ${info.policy}
Online booking page: ${info.bookLink}
${info.pinned ? `Note: ${info.pinned}\n` : ''}${info.about ? `About: ${info.about}\n` : ''}${kb ? `FAQ:\n${kb}` : ''}`;
}

async function runTool(c: T.BotCtx, name: string, input: any): Promise<any> {
  switch (name) {
    case 'check_availability': return T.checkAvailability(c, { serviceId: input.service_id, date: input.date, dayPart: input.day_part });
    case 'book': return T.book(c, { serviceId: input.service_id, start: input.start, name: input.name });
    case 'my_appointments': return T.myAppointments(c);
    case 'cancel_appointment': return T.cancel(c, input.appointment_id);
    case 'reschedule_appointment': return T.reschedule(c, input.appointment_id, input.start);
    case 'handoff': return T.handoff(c, input.reason);
    default: return { error: 'unknown tool' };
  }
}

export const llmAvailable = () => !!process.env.ANTHROPIC_API_KEY;

/** תור אחד של הבוט: היסטוריה קצרה + ההודעה החדשה -> תשובה. מחזיר גם עלות. */
export async function llmTurn(c: T.BotCtx, history: { role: 'user' | 'assistant'; text: string }[], userText: string) {
  const client = new Anthropic();
  const today = todayIn(c.biz.timezone);
  const system = await systemPrompt(c);
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...history.map((h) => ({ role: h.role, content: h.text })),
    { role: 'user', content: `[היום: יום ${heWeekday(weekdayOf(today))} ${today}]\n${userText}` },
  ];
  let cost = 0, handoff = false;
  for (let i = 0; i < 6; i++) {
    const res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 2048,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      tools: TOOLS,
      tool_choice: { type: 'auto' },
      messages,
    } as any);
    cost += Math.round((res.usage.input_tokens + (res.usage.cache_creation_input_tokens || 0) * 1.25 + (res.usage.cache_read_input_tokens || 0) * 0.1) * COST_IN + res.usage.output_tokens * COST_OUT);
    if (res.stop_reason === 'refusal') { await T.handoff(c, 'הבוט לא יכול לענות'); return { text: null, cost, handoff: true }; }
    if (res.stop_reason !== 'tool_use') {
      const text = res.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n').trim();
      return { text, cost, handoff };
    }
    messages.push({ role: 'assistant', content: res.content as any });
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const b of res.content as any[]) {
      if (b.type !== 'tool_use') continue;
      try {
        const out = await runTool(c, b.name, b.input);
        if (b.name === 'handoff') handoff = true;
        results.push({ type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(out) });
      } catch (e: any) {
        results.push({ type: 'tool_result', tool_use_id: b.id, content: JSON.stringify({ error: e?.message || 'error' }), is_error: true });
      }
    }
    messages.push({ role: 'user', content: results });
  }
  await T.handoff(c, 'הבוט לא הצליח לסיים');
  return { text: null, cost, handoff: true };
}
