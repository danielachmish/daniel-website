import { route } from '@/server/http';
import { manageGet, manageAction } from '@/server/public';
export const GET = route(async (req, p) => manageGet(p.id, req.nextUrl.searchParams.get('s')));
export const POST = route(async (req, p) => manageAction(p.id, req.nextUrl.searchParams.get('s'), req));
export const dynamic = 'force-dynamic';
