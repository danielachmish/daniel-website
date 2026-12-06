import { NextResponse, type NextRequest } from 'next/server';
import { ZodError, type ZodType } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string, public extra?: Record<string, unknown>) { super(message || code); }
}
export const bad = (code: string, msg?: string, extra?: Record<string, unknown>) => new HttpError(400, code, msg, extra);
export const forbidden = (msg = 'אין הרשאה') => new HttpError(403, 'forbidden', msg);
export const notFound = (msg = 'לא נמצא') => new HttpError(404, 'not_found', msg);
export const unauthorized = () => new HttpError(401, 'unauthorized', 'צריך להתחבר');
export const conflict = (code: string, msg: string, extra?: Record<string, unknown>) => new HttpError(409, code, msg, extra);

export function json(data: unknown, status = 200) { return NextResponse.json(data, { status }); }

type Ctx = { params: Promise<any> };
export function route(fn: (req: NextRequest, params: Record<string, any>) => Promise<unknown>) {
  return async (req: NextRequest, ctx: Ctx) => {
    try {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !originOk(req)) throw forbidden('בקשה ממקור לא מורשה');
      const out = await fn(req, (await ctx?.params) || {});
      if (out instanceof Response) return out;
      return json(out ?? { ok: true });
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.code, message: e.message, ...e.extra }, e.status);
      if (e instanceof ZodError) return json({ error: 'invalid', message: 'נתונים לא תקינים', issues: e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }, 400);
      const pgCode = (e as any)?.code;
      if (pgCode === '23P01') return json({ error: 'slot_taken', message: 'השעה נתפסה הרגע' }, 409);
      if (pgCode === '23503') return json({ error: 'bad_reference', message: 'פריט שנבחר לא קיים' }, 400);
      console.error('[api]', req.method, req.nextUrl.pathname, e);
      return json({ error: 'server', message: 'משהו השתבש. נסו שוב' }, 500);
    }
  };
}

/** הגנת CSRF: בקשות שמשנות נתונים חייבות להגיע מהאתר שלנו */
function originOk(req: NextRequest) {
  if (req.nextUrl.pathname.startsWith('/api/webhooks/')) return true; // מאומת בחתימה
  const origin = req.headers.get('origin');
  if (!origin) return !req.cookies.size; // בלי עוגיות אין מה לזייף (לקוחות API/בדיקות)
  try {
    const o = new URL(origin).host;
    return o === req.nextUrl.host || o === new URL(process.env.APP_URL || 'http://localhost').host || o === req.headers.get('host');
  } catch { return false; }
}

export async function body<T>(req: NextRequest, schema: ZodType<T>): Promise<T> {
  const raw = await req.json().catch(() => { throw bad('invalid_json', 'גוף הבקשה לא תקין'); });
  return schema.parse(raw);
}

// הגבלת קצב בזיכרון (לכל תהליך). בפרודקשן מרובה-שרתים: לעבור למסד/Redis.
const buckets = new Map<string, { n: number; reset: number }>();
export function rateLimit(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset < now) { buckets.set(key, { n: 1, reset: now + windowMs }); return; }
  if (++b.n > max) throw new HttpError(429, 'rate_limited', 'יותר מדי ניסיונות. נסו שוב בעוד כמה דקות');
}
export function clientIp(req: NextRequest) {
  return req.headers.get('x-forwarded-for')?.split(',')[0].trim() || req.headers.get('x-real-ip') || 'local';
}
