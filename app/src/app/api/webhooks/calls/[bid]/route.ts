// שיחה שלא נענתה: ספק השיחות / העברת שיחות שולח לכאן את מספר המתקשר
import { NextResponse } from 'next/server';
import { handleCallWebhook } from '@/server/webhooks';
export async function POST(req: Request, ctx: { params: Promise<{ bid: string }> }) {
  const { bid } = await ctx.params;
  const u = new URL(req.url);
  let caller = u.searchParams.get('caller') || u.searchParams.get('from');
  if (!caller) {
    const ct = req.headers.get('content-type') || '';
    const b: any = ct.includes('json') ? await req.json().catch(() => ({})) : Object.fromEntries((await req.formData().catch(() => new FormData())).entries());
    caller = b.caller || b.from || b.From || b.callerId || null;
  }
  if (!/^[0-9a-f-]{36}$/i.test(bid)) return NextResponse.json({ ok: false }, { status: 404 });
  const r: any = await handleCallWebhook(bid, u.searchParams.get('key'), caller);
  return NextResponse.json(r, { status: r.status || 200 });
}
export const dynamic = 'force-dynamic';
