import { route } from '@/server/http';
import { pageData } from '@/server/public';
export const GET = route(async (_req, p) => pageData(p.slug));
export const dynamic = 'force-dynamic';
