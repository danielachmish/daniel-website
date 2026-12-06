import { describe, it, expect, beforeAll } from 'vitest';
import { withBusiness, withSystem, pool } from '@/lib/db';
import { zonedTime } from '@/lib/time';
import { getBusiness, createAppointment, cancelAppointment, rescheduleAppointment, setStatus, availability } from '@/server/booking';
import { resetDb, makeBusiness, tomorrowAt } from './helpers';

const at = (hh: number, mm = 0) => { const t = tomorrowAt(hh, mm); return zonedTime(t.date, hh * 60 + mm, 'Asia/Jerusalem'); };
const actor = { kind: 'user' as const, id: 'test' };

beforeAll(async () => { await resetDb(); });

describe('הפרדה בין עסקים (RLS)', () => {
  it('עסק א׳ לא רואה שום שורה של עסק ב׳', async () => {
    const A = await makeBusiness({ name: 'א' });
    const B = await makeBusiness({ name: 'ב' });
    const seen = await withBusiness(A.biz.id, async (q) => ({
      customers: await q('SELECT business_id FROM customers'),
      services: await q('SELECT business_id FROM services'),
      businesses: await q('SELECT id FROM businesses'),
      byId: await q('SELECT * FROM customers WHERE id=$1', [B.cust.id]),
    }));
    expect(seen.customers.every((r: any) => r.business_id === A.biz.id)).toBe(true);
    expect(seen.services.every((r: any) => r.business_id === A.biz.id)).toBe(true);
    expect(seen.businesses.map((r: any) => r.id)).toEqual([A.biz.id]);
    expect(seen.byId).toEqual([]);
  });
  it('אי אפשר לכתוב שורה עם business_id של עסק אחר', async () => {
    const A = await makeBusiness();
    const B = await makeBusiness();
    await expect(withBusiness(A.biz.id, (q) => q("INSERT INTO customers (business_id, name, phone) VALUES ($1,'x','+972500000001')", [B.biz.id]))).rejects.toThrow(/row-level security/);
  });
  it('עדכון/מחיקה של שורה של עסק אחר לא משפיעים', async () => {
    const A = await makeBusiness();
    const B = await makeBusiness();
    await withBusiness(A.biz.id, (q) => q("UPDATE customers SET name='hacked' WHERE id=$1", [B.cust.id]));
    await withBusiness(A.biz.id, (q) => q('DELETE FROM customers WHERE id=$1', [B.cust.id]));
    const c = await withBusiness(B.biz.id, (q) => q.one('SELECT name FROM customers WHERE id=$1', [B.cust.id]));
    expect(c.name).toBe('ישראל ישראלי');
  });
  it('בלי הקשר עסק לא רואים כלום', async () => {
    const c = await pool().connect();
    try {
      await c.query('BEGIN');
      const r = await c.query('SELECT * FROM customers');
      expect(r.rows).toEqual([]);
      await c.query('ROLLBACK');
    } finally { c.release(); }
  });
  it('יומן השינויים לא ניתן לעריכה', async () => {
    const A = await makeBusiness();
    await withBusiness(A.biz.id, (q) => q("INSERT INTO audit_log (business_id, actor_kind, action, entity) VALUES ($1,'system','t','t')", [A.biz.id]));
    await expect(withBusiness(A.biz.id, (q) => q("UPDATE audit_log SET action='x'"))).rejects.toThrow();
  });
});

describe('קביעת תורים', () => {
  it('קביעה, ואז אותה שעה נחסמת עם 3 חלופות', async () => {
    const { biz, svc, cust } = await makeBusiness();
    await withBusiness(biz.id, async (q) => {
      const b = await getBusiness(q, biz.id);
      const a = await createAppointment(q, b, actor, { customerId: cust.id, serviceIds: [svc.id], start: at(10), source: 'staff' });
      expect(a.status).toBe('booked');
      expect(a.price_agorot).toBe(8000);
    });
    const err: any = await withBusiness(biz.id, async (q) => {
      const b = await getBusiness(q, biz.id);
      return createAppointment(q, b, actor, { customerId: cust.id, serviceIds: [svc.id], start: at(10), source: 'page' });
    }).catch((e) => e);
    expect(err.code).toBe('slot_taken');
    expect(err.extra.alternatives).toHaveLength(3);
  });
  it('מקביליות: 10 בקשות לאותה שעה, בדיוק אחת מצליחה', async () => {
    const { biz, svc, cust } = await makeBusiness();
    const tries = await Promise.allSettled(Array.from({ length: 10 }, () => withBusiness(biz.id, async (q) => {
      const b = await getBusiness(q, biz.id);
      return createAppointment(q, b, actor, { customerId: cust.id, serviceIds: [svc.id], start: at(11), source: 'page', notify: false });
    })));
    expect(tries.filter((t) => t.status === 'fulfilled')).toHaveLength(1);
  });
  it('האילוץ במסד חוסם גם עקיפה של המנוע', async () => {
    const { biz, staff, cust } = await makeBusiness();
    await expect(withBusiness(biz.id, async (q) => {
      for (let i = 0; i < 2; i++) {
        const a = await q.one("INSERT INTO appointments (business_id, customer_id, status, starts_at, ends_at) VALUES ($1,$2,'booked',$3,$4) RETURNING id", [biz.id, cust.id, at(12), at(12, 30)]);
        await q("INSERT INTO resource_bookings (business_id, appointment_id, resource_id, during) VALUES ($1,$2,$3,tstzrange($4,$5))", [biz.id, a.id, staff[0].id, at(12), at(12, 30)]);
      }
    })).rejects.toMatchObject({ code: '23P01' });
  });
  it('ביטול משחרר את השעה ויוצר "מקום שהתפנה"', async () => {
    const { biz, svc, cust } = await makeBusiness();
    await withBusiness(biz.id, async (q) => {
      const b = await getBusiness(q, biz.id);
      const a = await createAppointment(q, b, actor, { customerId: cust.id, serviceIds: [svc.id], start: at(13), source: 'staff' });
      await cancelAppointment(q, b, actor, a.id, { by: 'business' });
      const again = await createAppointment(q, b, actor, { customerId: cust.id, serviceIds: [svc.id], start: at(13), source: 'staff' });
      expect(again.status).toBe('booked');
      const fs = await q('SELECT * FROM freed_slots WHERE source_appointment_id=$1', [a.id]);
      expect(fs).toHaveLength(1);
    });
  });
  it('הזזה: גרסה ישנה נדחית (הגנה מפני דריסה בין מכשירים)', async () => {
    const { biz, svc, cust } = await makeBusiness();
    await withBusiness(biz.id, async (q) => {
      const b = await getBusiness(q, biz.id);
      const a = await createAppointment(q, b, actor, { customerId: cust.id, serviceIds: [svc.id], start: at(14), source: 'staff' });
      const m = await rescheduleAppointment(q, b, actor, a.id, { start: at(15), version: a.version });
      expect(m.version).toBe(2);
      await expect(rescheduleAppointment(q, b, actor, a.id, { start: at(16), version: 1 })).rejects.toMatchObject({ code: 'stale' });
    });
  });
  it('הזזה לשעה הסמוכה לעצמו (חפיפה עם עצמו) מותרת', async () => {
    const { biz, svc, cust } = await makeBusiness();
    await withBusiness(biz.id, async (q) => {
      const b = await getBusiness(q, biz.id);
      const a = await createAppointment(q, b, actor, { customerId: cust.id, serviceIds: [svc.id], start: at(10), source: 'staff' });
      const m = await rescheduleAppointment(q, b, actor, a.id, { start: at(10, 15) });
      expect(new Date(m.starts_at).getTime()).toBe(at(10, 15).getTime());
    });
  });
  it('מקדמה: תור ממתין למקדמה עם זמן החזקה ונשלח קישור', async () => {
    const { biz, svc, cust } = await makeBusiness();
    await withBusiness(biz.id, async (q) => {
      await q('UPDATE services SET deposit_agorot=2000 WHERE id=$1', [svc.id]);
      const b = await getBusiness(q, biz.id);
      const a = await createAppointment(q, b, { kind: 'customer' }, { customerId: cust.id, serviceIds: [svc.id], start: at(9), source: 'page' });
      expect(a.status).toBe('pending_deposit');
      expect(a.hold_expires_at).toBeTruthy();
      const msg = await q("SELECT body FROM messages WHERE appointment_id=$1 AND kind='deposit'", [a.id]);
      expect(msg[0].body).toContain('/pay/');
    });
  });
  it('"בקשת תור": לקוח חדש ממתין לאישור, ואישור שולח הודעה', async () => {
    const { biz, svc, cust } = await makeBusiness({ settings: { booking: { approval: 'new' } } });
    await withBusiness(biz.id, async (q) => {
      const b = await getBusiness(q, biz.id);
      const a = await createAppointment(q, b, { kind: 'customer' }, { customerId: cust.id, serviceIds: [svc.id], start: at(9, 30), source: 'page' });
      expect(a.status).toBe('pending_approval');
      await setStatus(q, b, actor, a.id, 'booked');
      const m = await q("SELECT 1 FROM messages WHERE appointment_id=$1 AND kind='approved'", [a.id]);
      expect(m).toHaveLength(1);
    });
  });
  it('אי-הגעה: מונה עולה והשעה משתחררת', async () => {
    const { biz, svc, cust } = await makeBusiness();
    await withBusiness(biz.id, async (q) => {
      const b = await getBusiness(q, biz.id);
      const a = await createAppointment(q, b, actor, { customerId: cust.id, serviceIds: [svc.id], start: at(15, 30), source: 'staff' });
      await setStatus(q, b, actor, a.id, 'no_show');
      expect((await q.one('SELECT no_show_count FROM customers WHERE id=$1', [cust.id])).no_show_count).toBe(1);
      const { days } = await availability(q, b, { serviceIds: [svc.id], fromDate: tomorrowAt(0).date, days: 1 });
      expect(days[0].slots.some((s) => s.start.getTime() === at(15, 30).getTime())).toBe(true);
    });
  });
  it('לקוח חסום לא יכול לקבוע אונליין, אבל העסק יכול', async () => {
    const { biz, svc, cust } = await makeBusiness();
    await withBusiness(biz.id, async (q) => {
      await q("UPDATE customers SET flag='blocked' WHERE id=$1", [cust.id]);
      const b = await getBusiness(q, biz.id);
      await expect(createAppointment(q, b, { kind: 'customer' }, { customerId: cust.id, serviceIds: [svc.id], start: at(16), source: 'page' })).rejects.toMatchObject({ status: 403 });
      const a = await createAppointment(q, b, actor, { customerId: cust.id, serviceIds: [svc.id], start: at(16), source: 'staff' });
      expect(a.status).toBe('booked');
    });
  });
});
