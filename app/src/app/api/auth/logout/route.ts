import { NextResponse } from 'next/server';
import { route } from '@/server/http';
import { logout, USER_COOKIE, CUSTOMER_COOKIE } from '@/server/auth';

export const POST = route(async (req) => {
  const kind = req.nextUrl.searchParams.get('kind') === 'customer' ? 'customer' : 'user';
  const name = kind === 'user' ? USER_COOKIE : CUSTOMER_COOKIE;
  await logout(kind, req.cookies.get(name)?.value);
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(name);
  return res;
});
