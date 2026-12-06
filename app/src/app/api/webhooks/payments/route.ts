import { NextResponse } from 'next/server';
import { handlePaymentWebhook } from '@/server/webhooks';
export async function POST(req: Request) {
  const b: any = await req.json().catch(() => ({}));
  if (typeof b.paymentId !== 'string' || typeof b.sig !== 'string') return NextResponse.json({ ok: false }, { status: 400 });
  const r: any = await handlePaymentWebhook(b.paymentId, b.sig);
  return NextResponse.json(r, { status: r.status || 200 });
}
export const dynamic = 'force-dynamic';
