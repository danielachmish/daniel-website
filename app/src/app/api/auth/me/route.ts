import { route, unauthorized } from '@/server/http';
import { getUser } from '@/server/auth';
import { withSystem } from '@/lib/db';

export const GET = route(async (req) => {
  const u = await getUser(req);
  if (!u) throw unauthorized();
  const businesses = await withSystem((q) => q(`SELECT b.id, b.name, b.slug, m.role FROM memberships m JOIN businesses b ON b.id=m.business_id
    WHERE m.user_id=$1 AND m.active AND b.status <> 'closed' ORDER BY b.created_at`, [u.userId]));
  return { user: u, businesses };
});
