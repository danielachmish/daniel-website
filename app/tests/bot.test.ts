// 50 שיחות בדיקה לבוט (מנוע הכללים, דטרמיניסטי). עם מפתח Claude אותן שיחות רצות גם מול המודל.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { withBusiness, withSystem } from '@/lib/db';
import { handleInbound, handleMissedCall } from '@/server/bot';
import { getBusiness, createAppointment, createFreedSlot } from '@/server/booking';
import { startFill } from '@/server/fill';
import { zonedTime, addDays, todayIn, localParts } from '@/lib/time';
import { resetDb } from './helpers';
import { DEFAULT_SETTINGS } from '@/server/settings';

process.env.BOT_ENGINE = 'rules';
const TZ = 'Asia/Jerusalem';
let biz: any, svc: Record<string, any> = {}, staff: any;
let phoneN = 0;
const newPhone = () => '+97252' + String(1000000 + ++phoneN).slice(-7);

async function setupBiz(over: any = {}) {
  const settings = { ...DEFAULT_SETTINGS, closedShabbat: false, booking: { ...DEFAULT_SETTINGS.booking, minNoticeMin: 0, ...(over.booking || {}) }, reminders: { ...DEFAULT_SETTINGS.reminders, quietShabbat: false } };
  const b = await withSystem((q) => q.one("INSERT INTO businesses (slug, name, city, address, settings) VALUES ($1,'מספרת רון','תל אביב','דיזנגוף 100',$2) RETURNING *", ['ron-' + Math.random().toString(36).slice(2, 7), settings]));
  await withBusiness(b.id, async (q) => {
    for (let wd = 0; wd <= 6; wd++) await q('INSERT INTO schedule_rules (business_id, resource_id, weekday, start_min, end_min) VALUES ($1,NULL,$2,540,1200)', [b.id, wd]);
    staff = await q.one("INSERT INTO resources (business_id, kind, name) VALUES ($1,'staff','רון') RETURNING *", [b.id]);
    for (const [k, name, min, price, dep] of [['cut', 'תספורת גבר', 30, 8000, 0], ['beard', 'עיצוב זקן', 15, 4000, 0], ['kid', 'תספורת ילד', 20, 6000, 0], ['color', 'צבע לגבר', 60, 20000, over.deposit ? 5000 : 0]] as const) {
      svc[k] = await q.one('INSERT INTO services (business_id, name, duration_min, price_agorot, deposit_agorot) VALUES ($1,$2,$3,$4,$5) RETURNING *', [b.id, name, min, price, dep]);
      await q('INSERT INTO service_performers (business_id, service_id, resource_id) VALUES ($1,$2,$3)', [b.id, svc[k].id, staff.id]);
    }
    await q('INSERT INTO bot_settings (business_id) VALUES ($1)', [b.id]);
    await q("INSERT INTO knowledge_items (business_id, question, answer) VALUES ($1,'יש חניה?','יש חניה כחולה-לבנה ברחוב, וחניון ציבורי במרחק 2 דקות.')", [b.id]);
  });
  return b;
}

async function say(phone: string, text: string | null, button?: string) {
  const res: any = await handleInbound({ businessId: biz.id, from: phone, text, buttonId: button || null });
  const last = await withBusiness(biz.id, (q) => q.one("SELECT body, buttons FROM messages WHERE to_phone=$1 AND direction='out' ORDER BY created_at DESC, id DESC LIMIT 1", [phone]));
  const conv = await withBusiness(biz.id, (q) => q.one('SELECT state, mode, needs_attention FROM conversations WHERE peer_phone=$1', [phone]));
  return { res, text: last?.body as string, buttons: (last?.buttons || []) as { id: string; title: string }[], state: conv?.state, mode: conv?.mode, attention: conv?.needs_attention };
}
const futureAppts = (phone: string) => withBusiness(biz.id, (q) => q("SELECT a.* FROM appointments a JOIN customers c ON c.id=a.customer_id WHERE c.phone=$1 AND a.status NOT IN ('cancelled') ORDER BY a.starts_at", [phone]));
async function bookFor(phone: string, name: string, dayOffset: number, hh: number) {
  return withBusiness(biz.id, async (q) => {
    const b = await getBusiness(q, biz.id);
    const c = await q.one("INSERT INTO customers (business_id, name, phone) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING *", [biz.id, name, phone]) || await q.one('SELECT * FROM customers WHERE phone=$1', [phone]);
    const date = addDays(todayIn(TZ), dayOffset);
    return createAppointment(q, b, { kind: 'system' }, { customerId: c.id, serviceIds: [svc.cut.id], start: zonedTime(date, hh * 60, TZ), source: 'staff', notify: false });
  });
}
const hourOf = (iso: string) => localParts(new Date(iso), TZ).minutes / 60;

beforeAll(async () => { await resetDb(); biz = await setupBiz(); });

describe('50 שיחות בדיקה לבוט', () => {
  it('01 ברכה: מציג שירותים ככפתורים', async () => {
    const r = await say(newPhone(), 'היי');
    expect(r.text).toContain('מספרת רון');
    expect(r.buttons.length).toBe(3);
  });
  it('02-03 קביעה מלאה ללקוח חדש: אחה"צ מחר, בחירה, שם, אישור + מדיניות', async () => {
    const p = newPhone();
    let r = await say(p, 'אפשר תור לתספורת מחר אחה״צ?');
    expect(r.state.stage).toBe('choose_slot');
    expect(r.state.offered.length).toBe(3);
    expect(r.state.offered.every((s: any) => hourOf(s.start) >= 12 && hourOf(s.start) < 17)).toBe(true);
    r = await say(p, '2');
    expect(r.text).toContain('שם');
    r = await say(p, 'דני כהן');
    expect(r.text).toContain('נקבע ✓');
    expect(r.text).toContain('מדיניות ביטול');
    const a = await futureAppts(p);
    expect(a).toHaveLength(1);
    expect(a[0].source).toBe('bot');
  });
  it('04 סלנג: "יש לך משהו מחר בבוקר לזקן?"', async () => {
    const r = await say(newPhone(), 'יש לך משהו מחר בבוקר לזקן?');
    expect(r.state.serviceId).toBe(svc.beard.id);
    expect(r.state.offered.every((s: any) => hourOf(s.start) < 12)).toBe(true);
  });
  it('05 שגיאות כתיב: "רוצה תורר לתספורתת ביום שלישי"', async () => {
    const r = await say(newPhone(), 'רוצה תורר לתספורתת ביום שלישי');
    expect(r.state.serviceId).toBe(svc.cut.id);
    expect(new Date(r.state.offered[0].start).toLocaleDateString('en-US', { weekday: 'short', timeZone: TZ })).toBe('Tue');
  });
  it('06-07 בלי שירות: שואל איזה, ואז מציע', async () => {
    const p = newPhone();
    let r = await say(p, 'מתי יש מקום?');
    expect(r.state.stage).toBe('choose_service');
    r = await say(p, 'תספורת גבר');
    expect(r.state.stage).toBe('choose_slot');
  });
  it('08 לחיצה על כפתור שעה ולקוח קיים: נקבע מיד בלי לשאול שם', async () => {
    const p = newPhone();
    await bookFor(p, 'יוסי', 5, 10);
    let r = await say(p, 'תספורת מחר');
    r = await say(p, null, 'slot:0');
    expect(r.text).toContain('נקבע ✓');
  });
  it('09 "בא לי להסתפר הערב/מחר בערב": שעות ערב', async () => {
    const r = await say(newPhone(), 'בא לי להסתפר מחר בערב');
    expect(r.state.offered.every((s: any) => hourOf(s.start) >= 17)).toBe(true);
  });
  it('10 שעה מדויקת: "תור ב 17:00 מחר לתספורת"', async () => {
    const r = await say(newPhone(), 'תור ב 17:00 מחר לתספורת');
    expect(r.state.offered.some((s: any) => hourOf(s.start) === 17)).toBe(true);
  });
  it('11 "מתי התור שלי?"', async () => {
    const p = newPhone(); await bookFor(p, 'מיכל', 3, 11);
    const r = await say(p, 'מתי התור שלי?');
    expect(r.text).toContain('התורים שלך');
  });
  it('12 ביטול עם אישור', async () => {
    const p = newPhone(); await bookFor(p, 'אבי', 3, 12);
    let r = await say(p, 'אני צריך לבטל');
    expect(r.state.stage).toBe('confirm_cancel');
    r = await say(p, 'כן');
    expect(r.text).toContain('ביטלתי');
    expect(await futureAppts(p)).toHaveLength(0);
  });
  it('13 ביטול ואז "לא": התור נשאר', async () => {
    const p = newPhone(); await bookFor(p, 'רינה', 3, 13);
    await say(p, 'לבטל את התור');
    const r = await say(p, 'לא');
    expect(r.text).toContain('נשאר');
    expect(await futureAppts(p)).toHaveLength(1);
  });
  it('14 הזזה: "אפשר להזיז את התור למחרתיים בבוקר?" ואז בחירה', async () => {
    const p = newPhone(); await bookFor(p, 'שי', 4, 14);
    let r = await say(p, 'אפשר להזיז את התור למחרתיים בבוקר?');
    expect(r.state.stage).toBe('reschedule_slot');
    const chosen = r.state.offered[0].start;
    r = await say(p, '1');
    expect(r.text).toContain('הזזתי');
    expect(new Date((await futureAppts(p))[0].starts_at).toISOString()).toBe(chosen);
  });
  it('15 מחיר', async () => { expect((await say(newPhone(), 'כמה עולה תספורת?')).text).toContain('₪80'); });
  it('16 שעות פתיחה', async () => { expect((await say(newPhone(), 'מה שעות הפתיחה?')).text).toContain('09:00–20:00'); });
  it('17 כתובת', async () => { expect((await say(newPhone(), 'איפה אתם?')).text).toContain('דיזנגוף'); });
  it('18 בקשה לאדם: העברה, והבוט שותק אחר כך', async () => {
    const p = newPhone();
    const r = await say(p, 'אפשר לדבר עם בן אדם?');
    expect(r.mode).toBe('human'); expect(r.attention).toBe(true);
    const before = r.text;
    const r2 = await say(p, 'הלו?');
    expect(r2.text).toBe(before);
  });
  it('19 כעס -> העברה לבעל העסק', async () => { const r = await say(newPhone(), 'זה חוצפה, חיכיתי שעה!!'); expect(r.mode).toBe('human'); });
  it('20 שאלה רפואית -> העברה', async () => { const r = await say(newPhone(), 'יש לי פריחה בקרקפת, זה בסדר להגיע?'); expect(r.mode).toBe('human'); expect(r.text).toContain('אישית'); });
  it('21 תודה', async () => { expect((await say(newPhone(), 'תודה רבה!!')).text).toContain('בשמחה'); });
  it('22 דף מידע: "יש חניה?"', async () => { expect((await say(newPhone(), 'יש חניה?')).text).toContain('חניון'); });
  it('23 שירות עם מקדמה: קישור תשלום וזמן החזקה', async () => {
    await withBusiness(biz.id, (q) => q('UPDATE services SET deposit_agorot=5000 WHERE id=$1', [svc.color.id]));
    const p = newPhone(); await bookFor(p, 'נועה', 6, 9);
    await say(p, 'רוצה צבע מחר בבוקר');
    const r = await say(p, '1');
    expect(r.text).toContain('/pay/');
    expect(r.text).toContain('15');
    await withBusiness(biz.id, (q) => q('UPDATE services SET deposit_agorot=0 WHERE id=$1', [svc.color.id]));
  });
  it('24 עסק עם "בקשת תור": תשובה שממתין לאישור', async () => {
    await withBusiness(biz.id, (q) => q(`UPDATE businesses SET settings = jsonb_set(settings, '{booking,approval}', '"all"') WHERE id=$1`, [biz.id]));
    const p = newPhone();
    await say(p, 'תספורת מחרתיים');
    await say(p, '1');
    const r = await say(p, 'עמית');
    expect(r.text).toContain('נעדכן');
    await withBusiness(biz.id, (q) => q(`UPDATE businesses SET settings = jsonb_set(settings, '{booking,approval}', '"none"') WHERE id=$1`, [biz.id]));
  });
  it('25 השעה נתפסה בזמן הבחירה: 3 חלופות, ואין הזמנה כפולה', async () => {
    const p = newPhone(); await bookFor(p, 'גיל', 8, 9);
    let r = await say(p, 'תספורת מחר');
    const target = r.state.offered[0].start;
    await withBusiness(biz.id, async (q) => {
      const b = await getBusiness(q, biz.id);
      const c = await q.one("INSERT INTO customers (business_id, name, phone) VALUES ($1,'מתחרה',$2) RETURNING id", [biz.id, newPhone()]);
      await createAppointment(q, b, { kind: 'system' }, { customerId: c.id, serviceIds: [svc.cut.id], start: target, source: 'staff', notify: false });
    });
    r = await say(p, '1');
    expect(r.text).toContain('נתפסה');
    expect(r.state.offered.length).toBeGreaterThan(0);
  });
  it('26 לקוח חסום: לא נקבע, מועבר לבעל העסק', async () => {
    const p = newPhone(); await bookFor(p, 'חסום', 9, 9);
    await withBusiness(biz.id, (q) => q("UPDATE customers SET flag='blocked' WHERE phone=$1", [p]));
    await say(p, 'תספורת מחר');
    const r = await say(p, '1');
    expect(r.mode).toBe('human');
    expect((await futureAppts(p)).length).toBe(1);
  });
  it('27 שלוש הודעות לא מובנות -> העברה', async () => {
    const p = newPhone();
    await say(p, 'אבגד'); await say(p, 'קקק');
    const r = await say(p, 'זזזז');
    expect(r.mode).toBe('human');
  });
  it('28 ערבית: קביעה', async () => {
    const r = await say(newPhone(), 'بدي موعد حلاقة بكرة الصبح');
    expect(r.text).toMatch(/يوجد مكان/);
    expect(r.state.offered.every((s: any) => hourOf(s.start) < 12)).toBe(true);
  });
  it('29 ערבית: ביטול', async () => {
    const p = newPhone(); await bookFor(p, 'أحمد', 3, 15);
    const r = await say(p, 'بدي الغي الموعد');
    expect(r.state.stage).toBe('confirm_cancel');
    expect(r.text).toContain('إلغاء');
  });
  it('30 אנגלית: קביעה', async () => {
    const r = await say(newPhone(), 'Hi, can I book a haircut tomorrow evening?');
    expect(r.text).toContain('Available');
    expect(r.state.offered.every((s: any) => hourOf(s.start) >= 17)).toBe(true);
  });
  it('31 אנגלית: ביטול', async () => {
    const p = newPhone(); await bookFor(p, 'John', 3, 16);
    let r = await say(p, 'I need to cancel my appointment');
    r = await say(p, 'yes');
    expect(r.text).toContain('Cancelled');
  });
  it('32 רוסית: קביעה', async () => {
    const r = await say(newPhone(), 'Можно записаться на стрижку завтра утром?');
    expect(r.text).toContain('Есть время');
  });
  it('33 רוסית: מחיר', async () => { expect((await say(newPhone(), 'Сколько стоит стрижка?')).text).toContain('₪80'); });
  it('34 תאריך במספרים (יום/חודש)', async () => {
    const d = addDays(todayIn(TZ), 4); const [, m, dd] = d.split('-');
    const r = await say(newPhone(), `תספורת ב-${+dd}/${+m}`);
    expect(localParts(new Date(r.state.offered[0].start), TZ).date).toBe(d);
  });
  it('35 "ביום ג בערב"', async () => {
    const r = await say(newPhone(), 'תספורת ביום ג בערב');
    const s = new Date(r.state.offered[0].start);
    expect(s.toLocaleDateString('en-US', { weekday: 'short', timeZone: TZ })).toBe('Tue');
    expect(hourOf(r.state.offered[0].start)).toBeGreaterThanOrEqual(17);
  });
  it('36 "שבוע הבא ביום שני"', async () => {
    const r = await say(newPhone(), 'תספורת שבוע הבא ביום שני');
    const s = new Date(r.state.offered[0].start);
    expect(s.toLocaleDateString('en-US', { weekday: 'short', timeZone: TZ })).toBe('Mon');
    expect(s.getTime() - Date.now()).toBeGreaterThan(86400000);
  });
  it('37 "קוראים לי משה" בשלב השם', async () => {
    const p = newPhone();
    await say(p, 'תספורת מחרתיים בערב'); await say(p, '1');
    const r = await say(p, 'קוראים לי משה');
    expect(r.text).toContain('נקבע');
    const c = await withBusiness(biz.id, (q) => q.one('SELECT name FROM customers WHERE phone=$1', [p]));
    expect(c.name).toBe('משה');
  });
  it('38 כמה תורים: בחירת תור לביטול בכפתור', async () => {
    const p = newPhone(); await bookFor(p, 'דנה', 3, 17); await bookFor(p, 'דנה', 5, 17);
    let r = await say(p, 'לבטל');
    expect(r.state.stage).toBe('choose_appt');
    r = await say(p, null, r.buttons[1].id);
    expect(r.state.stage).toBe('confirm_cancel');
    r = await say(p, null, 'yes');
    expect((await futureAppts(p)).length).toBe(1);
  });
  it('39 כפתור "מגיע/ה" מתזכורת: התור מאושר', async () => {
    const p = newPhone(); const a = await bookFor(p, 'ליאור', 1, 18);
    await say(p, null, `confirm:${a.id}`);
    expect((await futureAppts(p))[0].status).toBe('confirmed');
  });
  it('40-41 הצעת מקום שהתפנה: "לא" עובר לבא בתור, "כן" קובע', async () => {
    const [p1, p2] = [newPhone(), newPhone()];
    const ids: string[] = [];
    const slotStart = zonedTime(addDays(todayIn(TZ), 2), 19 * 60, TZ);
    await withBusiness(biz.id, async (q) => {
      const b = await getBusiness(q, biz.id);
      for (const p of [p1, p2]) {
        const c = await q.one("INSERT INTO customers (business_id, name, phone) VALUES ($1,'ממתין',$2) RETURNING id", [biz.id, p]);
        await q("INSERT INTO waitlist_entries (business_id, customer_id, service_id, day, from_min, to_min) VALUES ($1,$2,$3,$4,0,1440)", [biz.id, c.id, svc.cut.id, addDays(todayIn(TZ), 2)]);
      }
      const fsId = await createFreedSlot(q, b, { id: null, price_agorot: 8000 }, staff.id, svc.cut.id, slotStart, new Date(slotStart.getTime() + 30 * 60000));
      ids.push(fsId);
      await startFill(q, b, fsId);
    });
    const offers = () => withBusiness(biz.id, (q) => q('SELECT o.status, o.token, c.phone FROM slot_offers o JOIN customers c ON c.id=o.customer_id WHERE freed_slot_id=$1 ORDER BY rank', [ids[0]]));
    let o = await offers();
    expect(o.slice(0, 2).map((x: any) => x.status)).toEqual(['sent', 'queued']);
    await say(p1, null, `offer_no:${o[0].token}`);
    o = await offers();
    expect(o.slice(0, 2).map((x: any) => x.status)).toEqual(['declined', 'sent']);
    const r = await say(p2, null, `offer_yes:${o[1].token}`);
    expect(r.text).toContain('נקבע');
    const fs = await withBusiness(biz.id, (q) => q.one('SELECT status FROM freed_slots WHERE id=$1', [ids[0]]));
    expect(fs.status).toBe('filled');
  });
  it('42 שיחה שלא נענתה -> וואטסאפ, ואז קביעה שנזקפת לשיחה', async () => {
    const p = newPhone();
    await handleMissedCall(biz.id, p);
    const m = await withBusiness(biz.id, (q) => q.one("SELECT body FROM messages WHERE to_phone=$1 AND kind='missed_call'", [p]));
    expect(m.body).toContain('ראינו שהתקשרת');
    await say(p, 'כן, תספורת מחר בערב'); await say(p, '1'); await say(p, 'אורי');
    const mc = await withBusiness(biz.id, (q) => q.one('SELECT converted_appointment_id FROM missed_calls WHERE caller_phone=$1', [p]));
    expect(mc.converted_appointment_id).toBeTruthy();
  });
  it('43 בוט כבוי: אין תשובה, השיחה מסומנת לטיפול', async () => {
    await withBusiness(biz.id, (q) => q('UPDATE bot_settings SET enabled=false WHERE business_id=$1', [biz.id]));
    const p = newPhone();
    const r = await say(p, 'תור לתספורת');
    expect(r.text).toBeUndefined();
    expect(r.attention).toBe(true);
    await withBusiness(biz.id, (q) => q('UPDATE bot_settings SET enabled=true WHERE business_id=$1', [biz.id]));
  });
  it('44 הבוט לא מורשה לקבוע: מעביר', async () => {
    await withBusiness(biz.id, (q) => q('UPDATE bot_settings SET can_book=false WHERE business_id=$1', [biz.id]));
    const p = newPhone(); await bookFor(p, 'טל', 9, 10);
    await say(p, 'תספורת מחר'); const r = await say(p, '1');
    expect(r.mode).toBe('human');
    await withBusiness(biz.id, (q) => q('UPDATE bot_settings SET can_book=true WHERE business_id=$1', [biz.id]));
  });
  it('45 הצפה: מעל 20 הודעות ב-10 דקות -> הבוט עוצר', async () => {
    const p = newPhone();
    let r: any;
    for (let i = 0; i < 22; i++) r = await handleInbound({ businessId: biz.id, from: p, text: 'שלום ' + i });
    expect(r.throttled).toBe(true);
  });
  it('46 "לא אוכל להגיע מחר" = ביטול', async () => {
    const p = newPhone(); await bookFor(p, 'עדי', 1, 15);
    const r = await say(p, 'לא אוכל להגיע מחר');
    expect(r.state.stage).toBe('confirm_cancel');
  });
  it('47 "מגיע" בלי הקשר: מאשר את התור הקרוב', async () => {
    const p = newPhone(); await bookFor(p, 'רז', 1, 16);
    const r = await say(p, 'מגיע');
    expect(r.text).toContain('נתראה');
    expect((await futureAppts(p))[0].status).toBe('confirmed');
  });
  it('48 בוט לא מזיז תור של לקוח אחר', async () => {
    const other = await bookFor(newPhone(), 'אחר', 2, 10);
    const p = newPhone();
    await withBusiness(biz.id, (q) => q("INSERT INTO conversations (business_id, peer_phone, channel, state) VALUES ($1,$2,'whatsapp',$3)", [biz.id, p, JSON.stringify({ stage: 'confirm_cancel', apptId: other.id })]));
    await say(p, null, 'yes');
    const a = await withBusiness(biz.id, (q) => q.one('SELECT status FROM appointments WHERE id=$1', [other.id]));
    expect(a.status).toBe('booked');
  });
  it('49 "הבת שלי צריכה תספורת" -> תספורת ילד', async () => {
    const r = await say(newPhone(), 'הבת שלי צריכה תספורת מחר');
    expect(r.state.serviceId).toBe(svc.kid.id);
  });
  it('50 הודעה כפולה מהספק (אותו מזהה) מטופלת פעם אחת', async () => {
    const p = newPhone();
    await handleInbound({ businessId: biz.id, from: p, text: 'היי', providerId: 'wamid.X1' });
    const r: any = await handleInbound({ businessId: biz.id, from: p, text: 'היי', providerId: 'wamid.X1' });
    expect(r.duplicate).toBe(true);
  });
  it('אף תור לא חופף לתור אחר (בדיקת שלמות בסוף)', async () => {
    const overlaps = await withBusiness(biz.id, (q) => q('SELECT 1 FROM resource_bookings a JOIN resource_bookings b ON a.id<b.id AND a.resource_id=b.resource_id AND a.unit_no=b.unit_no AND a.active AND b.active AND a.during && b.during'));
    expect(overlaps).toHaveLength(0);
  });
});
