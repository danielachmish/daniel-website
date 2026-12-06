// סליקה: קישור תשלום למקדמה/תשלום. הספק (Hyp / PayPlus) ייבחר בשלב 0.
// במצב mock נוצר קישור לדף תשלום מדומה בתוך המערכת.
import { hmac, safeEqual } from '@/lib/crypto';

export type PayLinkReq = { paymentId: string; amountAgorot: number; description: string; customerName: string; customerPhone: string; successUrl: string };
export type PayLink = { url: string; providerRef: string };

export async function createPaymentLink(r: PayLinkReq): Promise<PayLink> {
  const p = process.env.PAYMENTS_PROVIDER || 'mock';
  if (p === 'mock') {
    const sig = hmac(`pay:${r.paymentId}`);
    return { url: `${process.env.APP_URL}/pay/${r.paymentId}?s=${sig}`, providerRef: 'mock_' + r.paymentId };
  }
  throw new Error('payments provider not configured: ' + p);
}

/** אימות התראת תשלום מהספק. חתימת mock היא אותה חתימה שבקישור של הלקוח, ולכן תקפה רק במצב mock.
 *  ספק אמיתי חייב לממש כאן אימות של החתימה שלו על גוף הבקשה (ובדיקת סכום מול השרת שלו). */
export function verifyPaymentCallback(paymentId: string, sig: string): boolean {
  if ((process.env.PAYMENTS_PROVIDER || 'mock') !== 'mock') return false;
  return safeEqual(sig, hmac(`pay:${paymentId}`));
}
