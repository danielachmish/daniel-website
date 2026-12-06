// סליקה: קישור תשלום למקדמה/תשלום. הספק (Hyp / PayPlus) ייבחר בשלב 0.
// במצב mock נוצר קישור לדף תשלום מדומה בתוך המערכת.
import { hmac } from '@/lib/crypto';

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

/** אימות התראת תשלום מהספק. במצב mock: חתימה פנימית. */
export function verifyPaymentCallback(paymentId: string, sig: string): boolean {
  return sig === hmac(`pay:${paymentId}`);
}
