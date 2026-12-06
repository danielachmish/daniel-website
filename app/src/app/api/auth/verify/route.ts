import { z } from 'zod';
import { NextResponse } from 'next/server';
import { route, body, rateLimit, clientIp } from '@/server/http';
import { verifyOtp, createSession, sessionCookie } from '@/server/auth';

export const POST = route(async (req) => {
  rateLimit('verify:' + clientIp(req), 30, 15 * 60000);
  const { phone, code, kind } = await body(req, z.object({ phone: z.string(), code: z.string(), kind: z.enum(['user', 'customer']).default('user') }));
  const p = await verifyOtp(phone, code);
  const token = await createSession(kind, p);
  const res = NextResponse.json({ ok: true, phone: p, token });
  res.cookies.set(sessionCookie(kind, token));
  return res;
});
