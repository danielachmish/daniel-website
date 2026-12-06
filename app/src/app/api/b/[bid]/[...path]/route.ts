// כל ה-API של צד העסק: /api/b/{businessId}/{...}. ההרשאות נבדקות לפי טבלת הנתיבים
import { route, notFound } from '@/server/http';
import { dispatch } from '@/server/api/router';
import { TABLE } from '@/server/api';

const UUID = /^[0-9a-f-]{36}$/i;
const h = route(async (req, p: any) => {
  if (!UUID.test(p.bid)) throw notFound();
  const path = (Array.isArray(p.path) ? p.path : [p.path]).join('/');
  return dispatch(TABLE, req, p.bid, path);
});
export const GET = h, POST = h, PATCH = h, PUT = h, DELETE = h;
export const dynamic = 'force-dynamic';
