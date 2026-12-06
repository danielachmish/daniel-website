import { route } from '@/server/http';
import { payGet, payMockComplete } from '@/server/public';
export const GET = route(async (req, p) => payGet(p.id, req.nextUrl.searchParams.get('s')));
export const POST = route(async (req, p) => payMockComplete(p.id, req.nextUrl.searchParams.get('s')));
export const dynamic = 'force-dynamic';
