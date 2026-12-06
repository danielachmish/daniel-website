import { route, notFound, rateLimit, clientIp } from '@/server/http';
import { publicAvailability, publicBook, publicWaitlist, publicMe } from '@/server/public';

export const GET = route(async (req, p) => {
  rateLimit('pub:' + clientIp(req), 120, 60000);
  if (p.action === 'availability') return publicAvailability(p.slug, req.nextUrl);
  if (p.action === 'me') return publicMe(p.slug, req);
  throw notFound();
});
export const POST = route(async (req, p) => {
  if (p.action === 'book') return publicBook(p.slug, req);
  if (p.action === 'waitlist') return publicWaitlist(p.slug, req);
  throw notFound();
});
export const dynamic = 'force-dynamic';
