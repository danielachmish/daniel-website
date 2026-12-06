// פאנל ניהול המערכת (לצוות dlx בלבד): רשימת עסקים, מצב, שימוש ועלויות. אין כאן גישה לנתוני לקוחות.
import { z } from 'zod';
import { route, body, forbidden, unauthorized, conflict } from '@/server/http';
import { getUser } from '@/server/auth';
import { withSystem, audit } from '@/lib/db';

async function admin(req: any) { const u = await getUser(req); if (!u) throw unauthorized(); if (!u.isAdmin) throw forbidden(); return u; }

export const GET = route(async (req) => {
  await admin(req);
  const month = new Date().toISOString().slice(0, 7);
  const rows = await withSystem((q) => q(`SELECT b.id, b.name, b.slug, b.business_type, b.city, b.status, b.created_at, b.whatsapp_status, b.whatsapp_phone, b.settings->>'waPhoneNumberIdRequested' AS wa_requested, s.plan, s.status AS sub_status, s.trial_ends_at,
    (SELECT count(*)::int FROM appointments a WHERE a.business_id=b.id AND a.created_at > now() - interval '30 days') AS appts_30d,
    (SELECT count(*)::int FROM customers c WHERE c.business_id=b.id AND c.deleted_at IS NULL) AS customers,
    (SELECT coalesce(sum(cost_micro_usd),0)::bigint FROM usage_costs u WHERE u.business_id=b.id AND u.month=$1) AS cost_month,
    (SELECT max(created_at) FROM audit_log al WHERE al.business_id=b.id) AS last_activity
    FROM businesses b LEFT JOIN subscriptions s ON s.business_id=b.id ORDER BY b.created_at DESC LIMIT 500`, [month]));
  const totals = await withSystem((q) => q.one(`SELECT (SELECT count(*)::int FROM businesses WHERE status='active') AS active, (SELECT coalesce(sum(cost_micro_usd),0)::bigint FROM usage_costs WHERE month=$1) AS cost_month, (SELECT count(*)::int FROM messages WHERE status='failed' AND created_at > now() - interval '1 day') AS failed_24h, (SELECT count(*)::int FROM messages WHERE status='queued' AND send_after < now() - interval '5 minutes') AS stuck`, [month]));
  return { businesses: rows.map((r: any) => ({ ...r, cost_month: Number(r.cost_month) })), totals: { ...totals, cost_month: Number(totals.cost_month) } };
});
export const PATCH = route(async (req) => {
  const u = await admin(req);
  const d = await body(req, z.object({ id: z.string().uuid(), status: z.enum(['active', 'paused']).optional(), whatsapp: z.enum(['approve', 'disconnect']).optional() }));
  await withSystem(async (q) => {
    if (d.status) { await q('UPDATE businesses SET status=$2 WHERE id=$1', [d.id, d.status]); await audit(q, { businessId: d.id, actorKind: 'support', actorId: u.userId, action: 'admin.status', entity: 'business', entityId: d.id, data: { status: d.status } }); }
    if (d.whatsapp === 'approve') {
      // רק אחרי שצוות dlx אימת ב-Meta שהמספר שייך לעסק הזה
      const b = await q.one("SELECT settings->>'waPhoneNumberIdRequested' AS req FROM businesses WHERE id=$1", [d.id]);
      if (!b?.req) throw conflict('no_request', 'אין בקשת חיבור');
      if (b.req === process.env.META_WA_PHONE_NUMBER_ID) throw conflict('shared_number', 'זה המספר המשותף של ביומן');
      const taken = await q.one("SELECT 1 FROM businesses WHERE id<>$1 AND settings->>'waPhoneNumberId'=$2", [d.id, b.req]);
      if (taken) throw conflict('taken', 'המספר כבר מחובר לעסק אחר');
      await q("UPDATE businesses SET whatsapp_status='connected', settings = settings || jsonb_build_object('waPhoneNumberId', $2::text, 'waPhoneNumberIdRequested', null) WHERE id=$1", [d.id, b.req]);
      await audit(q, { businessId: d.id, actorKind: 'support', actorId: u.userId, action: 'admin.whatsapp_approve', entity: 'business', entityId: d.id, data: { phoneNumberId: b.req } });
    }
    if (d.whatsapp === 'disconnect') {
      await q("UPDATE businesses SET whatsapp_status='shared', settings = settings || jsonb_build_object('waPhoneNumberId', null) WHERE id=$1", [d.id]);
      await audit(q, { businessId: d.id, actorKind: 'support', actorId: u.userId, action: 'admin.whatsapp_disconnect', entity: 'business', entityId: d.id });
    }
  });
  return { ok: true };
});
