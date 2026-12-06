// פאנל ניהול המערכת (לצוות dlx בלבד): רשימת עסקים, מצב, שימוש ועלויות. אין כאן גישה לנתוני לקוחות.
import { z } from 'zod';
import { route, body, forbidden, unauthorized } from '@/server/http';
import { getUser } from '@/server/auth';
import { withSystem, audit } from '@/lib/db';

async function admin(req: any) { const u = await getUser(req); if (!u) throw unauthorized(); if (!u.isAdmin) throw forbidden(); return u; }

export const GET = route(async (req) => {
  await admin(req);
  const month = new Date().toISOString().slice(0, 7);
  const rows = await withSystem((q) => q(`SELECT b.id, b.name, b.slug, b.business_type, b.city, b.status, b.created_at, b.whatsapp_status, s.plan, s.status AS sub_status, s.trial_ends_at,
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
  const d = await body(req, z.object({ id: z.string().uuid(), status: z.enum(['active', 'paused']) }));
  await withSystem(async (q) => { await q('UPDATE businesses SET status=$2 WHERE id=$1', [d.id, d.status]); await audit(q, { businessId: d.id, actorKind: 'support', actorId: u.userId, action: 'admin.status', entity: 'business', entityId: d.id, data: { status: d.status } }); });
  return { ok: true };
});
