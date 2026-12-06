// Meta WhatsApp Cloud API: אימות (GET) והודעות נכנסות (POST חתום)
import { NextResponse } from 'next/server';
import { verifyMetaSignature } from '@/server/providers/messaging';
import { handleMetaPayload } from '@/server/webhooks';

export async function GET(req: Request) {
  const u = new URL(req.url);
  if (u.searchParams.get('hub.mode') === 'subscribe' && process.env.META_VERIFY_TOKEN && u.searchParams.get('hub.verify_token') === process.env.META_VERIFY_TOKEN)
    return new Response(u.searchParams.get('hub.challenge') || '', { status: 200 });
  return new Response('forbidden', { status: 403 });
}
export async function POST(req: Request) {
  const raw = await req.text();
  if (!(await verifyMetaSignature(raw, req.headers.get('x-hub-signature-256')))) return new Response('bad signature', { status: 401 });
  let payload: unknown;
  try { payload = JSON.parse(raw); } catch { return new Response('bad json', { status: 400 }); }
  try { await handleMetaPayload(payload); } catch (e) { console.error('[whatsapp webhook]', e); }
  // תמיד 200, אחרת Meta שולחת שוב (כפילויות מטופלות לפי מזהה ההודעה)
  return NextResponse.json({ ok: true });
}
export const dynamic = 'force-dynamic';
