import { route } from '@/server/http';
import { offerGet, offerRespond } from '@/server/public';
export const GET = route(async (_req, p) => offerGet(p.token));
export const POST = route(async (req, p) => offerRespond(p.token, req));
export const dynamic = 'force-dynamic';
