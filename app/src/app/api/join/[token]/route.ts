// הצטרפות איש צוות לעסק מקישור הזמנה
import { route, notFound, unauthorized, forbidden } from '@/server/http';
import { getUser } from '@/server/auth';
import { withSystem, withBusiness, audit } from '@/lib/db';

async function invite(token: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw notFound();
  const m = await withSystem((q) => q.one('SELECT m.*, b.name AS business_name FROM memberships m JOIN businesses b ON b.id=m.business_id WHERE m.invite_token=$1 AND m.active AND m.user_id IS NULL', [token]));
  if (!m) throw notFound('ההזמנה לא נמצאה או שכבר נוצלה');
  return m;
}
export const GET = route(async (_req, p) => {
  const m = await invite(p.token);
  return { business: m.business_name, role: m.role, name: m.display_name, phoneHint: m.invite_phone ? '•••' + m.invite_phone.slice(-3) : null };
});
export const POST = route(async (req, p) => {
  const u = await getUser(req);
  if (!u) throw unauthorized();
  const m = await invite(p.token);
  if (m.invite_phone && m.invite_phone !== u.phone) throw forbidden('ההזמנה נשלחה למספר אחר. התחברו עם המספר שקיבל את ההזמנה');
  await withBusiness(m.business_id, async (q) => {
    const dup = await q.one('SELECT 1 FROM memberships WHERE user_id=$1 AND active', [u.userId]);
    if (dup) throw forbidden('כבר יש לך גישה לעסק הזה');
    await q('UPDATE memberships SET user_id=$2, invite_token=NULL WHERE id=$1', [m.id, u.userId]);
    await audit(q, { businessId: m.business_id, actorKind: 'user', actorId: u.userId, action: 'team.join', entity: 'membership', entityId: m.id });
  });
  await withSystem((q) => q('UPDATE users SET name=coalesce(name,$2) WHERE id=$1', [u.userId, m.display_name]));
  return { ok: true, businessId: m.business_id };
});
