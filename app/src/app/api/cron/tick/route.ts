// Vercel Cron (או cron חיצוני) קורא לכאן כל דקה. מוגן ב-CRON_SECRET
import { NextResponse } from 'next/server';
import { tick } from '@/server/cron';
import { safeEqual } from '@/lib/crypto';
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const got = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
  if (!secret || !got || !safeEqual(got, secret)) return new Response('unauthorized', { status: 401 });
  return NextResponse.json(await tick());
}
export const POST = GET;
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
