// בדיקות לתיקוני ביקורת האבטחה: שליחה עמידה לכשלים, חיבור וואטסאפ, אימות תשלום
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { withBusiness, withSystem } from '@/lib/db';
import { resetDb, makeBusiness } from './helpers';
import { enqueue } from '@/server/messages';

const boom = new Set<string>();
vi.mock('@/server/providers/messaging', async (orig) => {
  const m: any = await orig();
  return { ...m, deliver: async (x: any) => { if (boom.has(x.to)) throw new Error('network down'); return m.deliver(x); } };
});
const { sendOutbox } = await import('@/server/cron');
const { verifyPaymentCallback } = await import('@/server/providers/payments');
const { hmac } = await import('@/lib/crypto');

let A: any;
beforeAll(async () => { await resetDb(); A = await makeBusiness({ name: 'הקשחה' }); });

describe('תור שליחה', () => {
  it('תקלת רשת בהודעה אחת לא גורמת לשליחה חוזרת של האחרות', async () => {
    boom.add('+972500000666');
    await withBusiness(A.biz.id, async (q) => {
      for (const to of ['+972500000661', '+972500000666', '+972500000662']) await enqueue(q, { businessId: A.biz.id, to, body: 'שלום ' + to, kind: 'test', urgent: true, channel: 'sms' } as any);
    });
    const r1 = await sendOutbox();
    expect(r1.sent).toBe(2);
    const st = await withSystem((q) => q("SELECT to_phone, status, attempts FROM messages WHERE kind='test' ORDER BY to_phone"));
    expect(st.map((x: any) => x.status)).toEqual(['sent', 'sent', 'queued']);
    expect(st[2].attempts).toBe(1);
    // ריצה נוספת מיד: מה שנשלח לא נשלח שוב; מה שנכשל מחכה לניסיון חוזר
    const r2 = await sendOutbox();
    expect(r2.picked).toBe(0);
  });
});

describe('וואטסאפ של עסק', () => {
  it('שמירת הגדרות לא מוחקת את מספר הוואטסאפ', async () => {
    const { settingsRoutes } = await import('@/server/api/settings');
    await withSystem((q) => q("UPDATE businesses SET whatsapp_status='connected', settings = settings || '{\"waPhoneNumberId\":\"111\"}' WHERE id=$1", [A.biz.id]));
    const patch = settingsRoutes.find((r) => r.method === 'PATCH' && r.path === 'settings')!;
    const biz = await withSystem((q) => q.one('SELECT * FROM businesses WHERE id=$1', [A.biz.id]));
    const req: any = { json: async () => ({ booking: { maxAdvanceDays: 30 } }), headers: new Headers({ 'content-type': 'application/json' }) };
    await withBusiness(A.biz.id, (q) => patch.fn({ q, biz, actor: { kind: 'user', id: null }, req, p: {}, url: new URL('http://x') } as any));
    const after = await withSystem((q) => q.one("SELECT settings->>'waPhoneNumberId' AS id, settings->'booking'->>'maxAdvanceDays' AS d FROM businesses WHERE id=$1", [A.biz.id]));
    expect(after).toEqual({ id: '111', d: '30' });
  });
  it('בעל עסק לא יכול לחבר לעצמו phone_number_id: רק בקשה שממתינה לאישור', async () => {
    const { settingsRoutes } = await import('@/server/api/settings');
    const r = settingsRoutes.find((x) => x.method === 'POST' && x.path === 'whatsapp')!;
    const biz = await withSystem((q) => q.one('SELECT * FROM businesses WHERE id=$1', [A.biz.id]));
    const req: any = { json: async () => ({ phone: '0501234567', phoneNumberId: '999' }), headers: new Headers({ 'content-type': 'application/json' }) };
    const out: any = await withBusiness(A.biz.id, (q) => r.fn({ q, biz, actor: { kind: 'user', id: null }, req, p: {}, url: new URL('http://x') } as any));
    expect(out.status).toBe('pending');
    const b = await withSystem((q) => q.one("SELECT whatsapp_status, settings->>'waPhoneNumberId' AS id FROM businesses WHERE id=$1", [A.biz.id]));
    expect(b).toEqual({ whatsapp_status: 'pending', id: null });
  });
});

describe('תשלומים', () => {
  it('חתימת mock (שנמצאת בקישור של הלקוח) לא מאשרת תשלום כשיש ספק אמיתי', () => {
    const sig = hmac('pay:abc');
    expect(verifyPaymentCallback('abc', sig)).toBe(true);
    process.env.PAYMENTS_PROVIDER = 'cardcom';
    try { expect(verifyPaymentCallback('abc', sig)).toBe(false); } finally { process.env.PAYMENTS_PROVIDER = 'mock'; }
  });
});
