import { z } from 'zod';
import { route, body, rateLimit, clientIp } from '@/server/http';
import { requestOtp } from '@/server/auth';

export const POST = route(async (req) => {
  rateLimit('otp:' + clientIp(req), 10, 15 * 60000);
  const { phone } = await body(req, z.object({ phone: z.string().min(9).max(20) }));
  const r = await requestOtp(phone);
  return { ok: true, phone: r.phone };
});
