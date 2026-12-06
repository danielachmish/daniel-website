// תיבת הודעות, רשימת המתנה ומקומות שהתפנו, שיחות שלא נענו, הגדרות בוט, יומן פעולות ודופק (polling)
import { z } from 'zod';
import type { RouteDef } from './router';
import { ALL, ADMINS, FRONT, isStaffOnly } from '../tenant';
import { body, bad, notFound, conflict } from '../http';
import { audit } from '@/lib/db';
import { enqueue } from '../messages';
import { startFill } from '../fill';
import { createFreedSlot, loadServices } from '../booking';

export const opsRoutes: RouteDef[] = [
  // ---------- תיבת הודעות ----------
  { method: 'GET', path: 'inbox', roles: FRONT, fn: async (c) => {
    const f = c.url.searchParams.get('filter');
    const where = f === 'attention' ? 'WHERE cv.needs_attention' : f === 'human' ? "WHERE cv.mode='human'" : '';
    const rows = await c.q(`SELECT cv.id, cv.peer_phone, cv.mode, cv.needs_attention, cv.attention_reason, cv.last_message_at, cv.channel,
      cu.id AS customer_id, cu.name AS customer_name,
      (SELECT body FROM messages m WHERE m.conversation_id=cv.id ORDER BY created_at DESC LIMIT 1) AS last_body,
      (SELECT direction FROM messages m WHERE m.conversation_id=cv.id ORDER BY created_at DESC LIMIT 1) AS last_dir
      FROM conversations cv LEFT JOIN customers cu ON cu.id=cv.customer_id OR (cv.customer_id IS NULL AND cu.phone=cv.peer_phone AND cu.deleted_at IS NULL AND cu.merged_into IS NULL)
      ${where} ORDER BY cv.needs_attention DESC, cv.last_message_at DESC LIMIT 200`);
    return { conversations: rows };
  } },
  { method: 'GET', path: 'inbox/:id', roles: FRONT, fn: async (c) => {
    const cv = await c.q.one(`SELECT cv.*, cu.name AS customer_name FROM conversations cv LEFT JOIN customers cu ON cu.id=cv.customer_id WHERE cv.id=$1`, [c.p.id]);
    if (!cv) throw notFound();
    const msgs = await c.q('SELECT id, direction, author, body, buttons, status, channel, created_at FROM messages WHERE conversation_id=$1 ORDER BY created_at, id LIMIT 500', [c.p.id]);
    return { conversation: cv, messages: msgs };
  } },
  { method: 'POST', path: 'inbox/:id/reply', roles: FRONT, fn: async (c) => {
    const d = await body(c.req, z.object({ text: z.string().min(1).max(2000) }));
    const cv = await c.q.one('SELECT * FROM conversations WHERE id=$1', [c.p.id]);
    if (!cv) throw notFound();
    // בעל העסק ענה: הבוט נכנס להמתנה בשיחה הזו
    await c.q("UPDATE conversations SET mode='human', needs_attention=false, attention_reason=NULL WHERE id=$1", [cv.id]);
    const id = await enqueue(c.q, { businessId: c.biz.id, customerId: cv.customer_id, to: cv.peer_phone, body: d.text, kind: 'staff_reply', author: 'staff', channel: cv.channel, conversationId: cv.id, urgent: true });
    return { ok: true, messageId: id };
  } },
  { method: 'PATCH', path: 'inbox/:id', roles: FRONT, fn: async (c) => {
    const d = await body(c.req, z.object({ mode: z.enum(['bot', 'human']).optional(), resolved: z.boolean().optional() }));
    const cv = await c.q.one('SELECT id FROM conversations WHERE id=$1', [c.p.id]);
    if (!cv) throw notFound();
    if (d.mode) await c.q("UPDATE conversations SET mode=$2, state=CASE WHEN $2='bot' THEN '{}'::jsonb ELSE state END WHERE id=$1", [cv.id, d.mode]);
    if (d.resolved) await c.q('UPDATE conversations SET needs_attention=false, attention_reason=NULL WHERE id=$1', [cv.id]);
    return { ok: true };
  } },

  // ---------- רשימת המתנה ----------
  { method: 'GET', path: 'waitlist', roles: FRONT, fn: async (c) => {
    const rows = await c.q(`SELECT w.*, cu.name AS customer_name, cu.phone AS customer_phone, s.name AS service_name, r.name AS staff_name
      FROM waitlist_entries w JOIN customers cu ON cu.id=w.customer_id JOIN services s ON s.id=w.service_id LEFT JOIN resources r ON r.id=w.staff_resource_id
      WHERE w.status IN ('waiting','offered') AND w.day >= (now() AT TIME ZONE $1)::date ORDER BY w.day, w.from_min, w.created_at`, [c.biz.timezone]);
    return { entries: rows };
  } },
  { method: 'POST', path: 'waitlist', roles: FRONT, fn: async (c) => {
    const d = await body(c.req, z.object({ customerId: z.string().uuid(), serviceId: z.string().uuid(), staffId: z.string().uuid().nullable().optional(), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), fromMin: z.number().int().min(0).max(1440).default(0), toMin: z.number().int().min(0).max(1440).default(1440) }));
    if (d.toMin <= d.fromMin) throw bad('range', 'טווח שעות לא תקין');
    const w = await c.q.one('INSERT INTO waitlist_entries (business_id, customer_id, service_id, staff_resource_id, day, from_min, to_min) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [c.biz.id, d.customerId, d.serviceId, d.staffId || null, d.day, d.fromMin, d.toMin]);
    return { entry: w };
  } },
  { method: 'DELETE', path: 'waitlist/:id', roles: FRONT, fn: async (c) => {
    await c.q("UPDATE waitlist_entries SET status='removed' WHERE id=$1", [c.p.id]);
    return { ok: true };
  } },

  // ---------- מקומות שהתפנו ----------
  { method: 'GET', path: 'freed', roles: FRONT, fn: async (c) => {
    const rows = await c.q(`SELECT f.*, s.name AS service_name, r.name AS staff_name,
      (SELECT json_agg(json_build_object('customer', cu.name, 'reason', o.reason, 'status', o.status, 'rank', o.rank) ORDER BY o.rank) FROM slot_offers o JOIN customers cu ON cu.id=o.customer_id WHERE o.freed_slot_id=f.id) AS offers
      FROM freed_slots f LEFT JOIN services s ON s.id=f.service_id LEFT JOIN resources r ON r.id=f.staff_resource_id
      WHERE f.starts_at > now() - interval '1 day' ORDER BY f.starts_at LIMIT 100`);
    return { slots: rows };
  } },
  { method: 'POST', path: 'freed', roles: FRONT, fn: async (c) => {
    // "יש לי חור ב-16:00" — פתיחה ידנית של מקום פנוי והצעתו
    const d = await body(c.req, z.object({ serviceId: z.string().uuid(), staffId: z.string().uuid().nullable().optional(), start: z.string() }));
    const [svc] = await loadServices(c.q, [d.serviceId]);
    const start = new Date(d.start);
    if (isNaN(+start) || start < new Date()) throw bad('past', 'המועד כבר עבר');
    const id = await createFreedSlot(c.q, c.biz, { id: null, price_agorot: svc.price }, d.staffId || null, d.serviceId, start, new Date(+start + svc.durationMin * 60000));
    await startFill(c.q, c.biz, id);
    return { id };
  } },
  { method: 'POST', path: 'freed/:id/offer', roles: FRONT, fn: async (c) => {
    const f = await c.q.one("SELECT * FROM freed_slots WHERE id=$1", [c.p.id]);
    if (!f) throw notFound();
    if (f.status !== 'open') throw conflict('closed', 'המקום כבר לא פתוח');
    if (await c.q.one("SELECT 1 FROM slot_offers WHERE freed_slot_id=$1 AND status IN ('sent','queued')", [f.id])) return { ok: true, already: true };
    await startFill(c.q, c.biz, f.id);
    return { ok: true };
  } },
  { method: 'DELETE', path: 'freed/:id', roles: FRONT, fn: async (c) => {
    await c.q("UPDATE freed_slots SET status='cancelled' WHERE id=$1 AND status='open'", [c.p.id]);
    await c.q("UPDATE slot_offers SET status='cancelled' WHERE freed_slot_id=$1 AND status IN ('queued','sent')", [c.p.id]);
    return { ok: true };
  } },

  // ---------- שיחות שלא נענו ----------
  { method: 'GET', path: 'missed-calls', roles: FRONT, fn: async (c) => {
    const rows = await c.q(`SELECT mc.*, cu.name AS customer_name, a.starts_at AS converted_at, a.price_agorot AS converted_value
      FROM missed_calls mc LEFT JOIN customers cu ON cu.phone=mc.caller_phone AND cu.deleted_at IS NULL AND cu.merged_into IS NULL
      LEFT JOIN appointments a ON a.id=mc.converted_appointment_id ORDER BY mc.called_at DESC LIMIT 200`);
    return { calls: rows };
  } },

  // ---------- הגדרות בוט ומאגר ידע ----------
  { method: 'GET', path: 'bot', roles: ADMINS, fn: async (c) => {
    const s = await c.q.one('SELECT * FROM bot_settings WHERE business_id=$1', [c.biz.id]);
    const kb = await c.q('SELECT id, question, answer FROM knowledge_items ORDER BY question');
    return { settings: s, knowledge: kb, llm: !!process.env.ANTHROPIC_API_KEY && process.env.BOT_ENGINE !== 'rules' };
  } },
  { method: 'PATCH', path: 'bot', roles: ADMINS, fn: async (c) => {
    const d = await body(c.req, z.object({ enabled: z.boolean(), canBook: z.boolean(), canReschedule: z.boolean(), canCancel: z.boolean(), missedCallMessage: z.boolean(), monthlyCapUsd: z.number().min(0).max(200) }).partial());
    const map: Record<string, [string, unknown]> = { enabled: ['enabled', d.enabled], canBook: ['can_book', d.canBook], canReschedule: ['can_reschedule', d.canReschedule], canCancel: ['can_cancel', d.canCancel], missedCallMessage: ['missed_call_message', d.missedCallMessage], monthlyCapUsd: ['monthly_cap_micro_usd', d.monthlyCapUsd == null ? undefined : Math.round(d.monthlyCapUsd * 1e6)] };
    const sets: string[] = []; const vals: unknown[] = [c.biz.id];
    for (const [, [col, v]] of Object.entries(map)) if (v !== undefined) { vals.push(v); sets.push(`${col}=$${vals.length}`); }
    if (sets.length) await c.q(`UPDATE bot_settings SET ${sets.join(',')} WHERE business_id=$1`, vals);
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'bot.settings', entity: 'bot_settings', entityId: c.biz.id, data: d });
    return { ok: true };
  } },
  { method: 'POST', path: 'knowledge', roles: ADMINS, fn: async (c) => {
    const d = await body(c.req, z.object({ question: z.string().min(2).max(200), answer: z.string().min(1).max(2000) }));
    return { item: await c.q.one('INSERT INTO knowledge_items (business_id, question, answer) VALUES ($1,$2,$3) RETURNING *', [c.biz.id, d.question, d.answer]) };
  } },
  { method: 'PUT', path: 'knowledge/:id', roles: ADMINS, fn: async (c) => {
    const d = await body(c.req, z.object({ question: z.string().min(2).max(200), answer: z.string().min(1).max(2000) }));
    const r = await c.q.one('UPDATE knowledge_items SET question=$2, answer=$3 WHERE id=$1 RETURNING *', [c.p.id, d.question, d.answer]);
    if (!r) throw notFound();
    return { item: r };
  } },
  { method: 'DELETE', path: 'knowledge/:id', roles: ADMINS, fn: async (c) => { await c.q('DELETE FROM knowledge_items WHERE id=$1', [c.p.id]); return { ok: true }; } },

  // ---------- גישת תמיכה זמנית (רק באישור הבעלים) ----------
  { method: 'GET', path: 'support-access', roles: ['owner'], fn: async (c) => ({ grant: await c.q.one('SELECT id, expires_at FROM support_access_grants WHERE expires_at > now() AND revoked_at IS NULL ORDER BY expires_at DESC LIMIT 1') }) },
  { method: 'POST', path: 'support-access', roles: ['owner'], fn: async (c) => {
    const d = await body(c.req, z.object({ hours: z.number().int().min(1).max(72).default(24) }));
    const g = await c.q.one("INSERT INTO support_access_grants (business_id, granted_by, expires_at) VALUES ($1,$2, now() + make_interval(hours => $3)) RETURNING id, expires_at", [c.biz.id, c.m.userId, d.hours]);
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'support.grant', entity: 'business', entityId: c.biz.id, data: { hours: d.hours } });
    return { grant: g };
  } },
  { method: 'DELETE', path: 'support-access', roles: ['owner'], fn: async (c) => {
    await c.q('UPDATE support_access_grants SET revoked_at=now() WHERE revoked_at IS NULL AND expires_at > now()');
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'support.revoke', entity: 'business', entityId: c.biz.id });
    return { ok: true };
  } },

  // ---------- יומן פעולות ----------
  { method: 'GET', path: 'audit', roles: ['owner'], fn: async (c) => {
    const before = c.url.searchParams.get('before');
    const rows = await c.q(`SELECT id, actor_kind, actor_id, action, entity, entity_id, data, created_at,
      (SELECT name FROM users u WHERE u.id::text=al.actor_id) AS actor_name
      FROM audit_log al ${before ? 'WHERE id < $1' : ''} ORDER BY id DESC LIMIT 100`, before ? [before] : []);
    return { entries: rows };
  } },

  // ---------- דופק: הלקוח שואל כל כמה שניות אם משהו השתנה ----------
  { method: 'GET', path: 'pulse', roles: ALL, fn: async (c) => {
    const staffCond = isStaffOnly(c.m) ? ` AND EXISTS (SELECT 1 FROM appointment_items i WHERE i.appointment_id=a.id AND i.staff_resource_id='${c.m.staffResourceId}')` : '';
    const r = await c.q.one(`SELECT
      (SELECT max(updated_at) FROM appointments a WHERE true ${staffCond}) AS appts,
      (SELECT max(last_message_at) FROM conversations) AS inbox,
      (SELECT count(*)::int FROM conversations WHERE needs_attention) AS attention,
      (SELECT count(*)::int FROM appointments a WHERE status IN ('pending_approval') ${staffCond}) AS approvals,
      (SELECT count(*)::int FROM freed_slots WHERE status='open' AND starts_at > now()) AS open_slots`);
    const fp = [r.appts?.toISOString?.() || '', r.inbox?.toISOString?.() || '', r.attention, r.approvals, r.open_slots].join('|');
    return { v: fp, attention: isStaffOnly(c.m) ? 0 : r.attention, approvals: r.approvals, openSlots: r.open_slots };
  } },
];

