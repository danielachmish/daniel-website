import { describe, it, expect } from 'vitest';
import { computeAvailability, pickSuggestions, type AvailabilityInput, type ServiceIn } from '@/lib/availability';
import { zonedTime, addDays, localParts } from '@/lib/time';
import { closures } from '@/lib/jewish-calendar';

const TZ = 'Asia/Jerusalem';
const D = '2027-03-01'; // יום שני
const at = (date: string, hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return zonedTime(date, h * 60 + m, TZ); };
const hm = (d: Date) => { const p = localParts(d, TZ); return `${String(Math.floor(p.minutes / 60)).padStart(2, '0')}:${String(p.minutes % 60).padStart(2, '0')}`; };

function base(over: Partial<AvailabilityInput> = {}): AvailabilityInput {
  const svc: ServiceIn = { id: 'cut', durationMin: 30, bufferBeforeMin: 0, bufferAfterMin: 0, performers: [{ resourceId: 'dana' }], requirements: [] };
  return {
    tz: TZ, now: at('2027-02-28', '08:00'),
    settings: { slotStepMin: 30, minNoticeMin: 0, maxAdvanceDays: 60, closedShabbat: false, avoidGaps: true },
    resources: [{ id: 'dana', kind: 'staff', quantity: 1 }],
    rules: [0, 1, 2, 3, 4].map((wd) => ({ resourceId: null, weekday: wd, startMin: 9 * 60, endMin: 17 * 60 })),
    blocks: [], bookings: [], closures: [],
    services: [svc], fromDate: D, days: 1, ...over,
  };
}
const times = (inp: AvailabilityInput, day = 0) => computeAvailability(inp)[day].slots.map((s) => hm(s.start));

describe('מנוע הזמינות: בסיס', () => {
  it('יום ריק: כל חצי שעה מ-9 עד 16:30', () => {
    const t = times(base());
    expect(t[0]).toBe('09:00');
    expect(t.at(-1)).toBe('16:30');
    expect(t).toHaveLength(16);
  });
  it('יום סגור (שבת) מחזיר ריק', () => {
    expect(times(base({ fromDate: '2027-03-06' }))).toEqual([]);
  });
  it('תור קיים חוסם את השעה שלו', () => {
    const t = times(base({ bookings: [{ resourceId: 'dana', unitNo: 1, start: at(D, '10:00'), end: at(D, '10:30') }] }));
    expect(t).not.toContain('10:00');
    expect(t).toContain('09:30');
    expect(t).toContain('10:30');
  });
  it('תור שלא מסתיים בחצי שעה עגולה: מוצעת השעה הצמודה', () => {
    const t = times(base({ bookings: [{ resourceId: 'dana', unitNo: 1, start: at(D, '10:00'), end: at(D, '10:45') }] }));
    expect(t).toContain('10:45');
    expect(t).not.toContain('10:30');
  });
  it('שירות ארוך לא נכנס בסוף היום', () => {
    const inp = base(); inp.services[0].durationMin = 90;
    expect(times(inp).at(-1)).toBe('15:30');
  });
  it('זמן הכנה וניקוי נכנסים לחישוב', () => {
    const inp = base({ bookings: [{ resourceId: 'dana', unitNo: 1, start: at(D, '11:00'), end: at(D, '11:30') }] });
    inp.services[0].bufferAfterMin = 15; inp.services[0].bufferBeforeMin = 15;
    const t = times(inp);
    expect(t).not.toContain('10:30'); // 10:15-11:15 חופף
    expect(t).not.toContain('09:00'); // הכנה מתחילה 8:45, לפני הפתיחה
    expect(t).toContain('09:30');
    expect(t).toContain('11:45');
  });
  it('התראה מינימלית: לא מציעים שעות קרובות מדי', () => {
    const t = times(base({ now: at(D, '12:10'), settings: { ...base().settings, minNoticeMin: 60 } }));
    expect(t[0]).toBe('13:30');
  });
  it('הזמנה מוקדמת מקסימלית', () => {
    const r = computeAvailability(base({ now: at(D, '08:00'), fromDate: addDays(D, 10), settings: { ...base().settings, maxAdvanceDays: 7 } }));
    expect(r[0].slots).toEqual([]);
  });
  it('הפסקה (חסימה לעובד)', () => {
    const t = times(base({ blocks: [{ resourceId: 'dana', start: at(D, '13:00'), end: at(D, '14:00') }] }));
    expect(t).not.toContain('13:00');
    expect(t).not.toContain('13:30');
    expect(t).toContain('14:00');
  });
  it('חסימה לכל העסק', () => {
    expect(times(base({ blocks: [{ resourceId: null, start: at(D, '09:00'), end: at(D, '17:00') }] }))).toEqual([]);
  });
  it('חג סגור לפי תאריך', () => {
    expect(times(base({ holidaysClosedDates: [D] }))).toEqual([]);
  });
});

describe('צוות ומשאבים', () => {
  const two = (): AvailabilityInput => {
    const b = base();
    b.resources = [{ id: 'dana', kind: 'staff', quantity: 1 }, { id: 'yossi', kind: 'staff', quantity: 1 }];
    b.services[0].performers = [{ resourceId: 'dana' }, { resourceId: 'yossi' }];
    return b;
  };
  it('"לא משנה": מספיק שעובד אחד פנוי', () => {
    const inp = two(); inp.bookings = [{ resourceId: 'dana', unitNo: 1, start: at(D, '10:00'), end: at(D, '10:30') }];
    const s = computeAvailability(inp)[0].slots.find((s) => hm(s.start) === '10:00')!;
    expect(s.items[0].staffId).toBe('yossi');
  });
  it('עובד מבוקש: רק הוא', () => {
    const inp = two(); inp.staffId = 'dana'; inp.bookings = [{ resourceId: 'dana', unitNo: 1, start: at(D, '10:00'), end: at(D, '10:30') }];
    expect(times(inp)).not.toContain('10:00');
  });
  it('שעות עובד נחתכות עם שעות העסק', () => {
    const inp = two(); inp.staffId = 'yossi';
    inp.rules.push({ resourceId: 'yossi', weekday: 1, startMin: 12 * 60, endMin: 20 * 60 });
    const t = times(inp);
    expect(t[0]).toBe('12:00');
    expect(t.at(-1)).toBe('16:30');
  });
  it('עובד בלי שעות ביום מסוים לא זמין, גם אם העסק פתוח', () => {
    const inp = two(); inp.staffId = 'yossi';
    inp.rules.push({ resourceId: 'yossi', weekday: 2, startMin: 9 * 60, endMin: 17 * 60 });
    expect(times(inp)).toEqual([]);
  });
  it('מטפל + חדר: שני המשאבים חייבים להיות פנויים', () => {
    const inp = base();
    inp.resources.push({ id: 'room1', kind: 'room', quantity: 1 });
    inp.services[0].requirements = ['room1'];
    inp.bookings = [{ resourceId: 'room1', unitNo: 1, start: at(D, '09:00'), end: at(D, '10:00') }];
    const t = times(inp);
    expect(t[0]).toBe('10:00');
    const s = computeAvailability(inp)[0].slots[0];
    expect(s.items[0].reservations.map((r) => r.resourceId).sort()).toEqual(['dana', 'room1']);
  });
  it('משאב עם כמות 2: תפוס פעמיים רק כשכל היחידות תפוסות', () => {
    const inp = base();
    inp.resources = [{ id: 'd', kind: 'staff', quantity: 3 }, { id: 'bed', kind: 'equipment', quantity: 2 }];
    inp.services[0].performers = [{ resourceId: 'd' }]; inp.services[0].requirements = ['bed'];
    inp.bookings = [{ resourceId: 'bed', unitNo: 1, start: at(D, '09:00'), end: at(D, '09:30') }];
    const s = computeAvailability(inp)[0].slots.find((s) => hm(s.start) === '09:00')!;
    expect(s.items[0].reservations.find((r) => r.resourceId === 'bed')!.unitNo).toBe(2);
    inp.bookings.push({ resourceId: 'bed', unitNo: 2, start: at(D, '09:00'), end: at(D, '09:30') });
    expect(times(inp)).not.toContain('09:00');
  });
  it('משך שונה לעובד', () => {
    const inp = two(); inp.services[0].performers = [{ resourceId: 'dana', durationMin: 60 }];
    expect(times(inp).at(-1)).toBe('16:00');
  });
  it('שירות בלי מבצע ובלי משאב לא ניתן להזמנה', () => {
    const inp = base(); inp.services[0].performers = [];
    expect(times(inp)).toEqual([]);
  });
});

describe('כמה שירותים ברצף', () => {
  const seq = (): AvailabilityInput => {
    const b = base();
    b.services = [
      { id: 'cut', durationMin: 30, bufferBeforeMin: 0, bufferAfterMin: 0, performers: [{ resourceId: 'dana' }], requirements: [] },
      { id: 'beard', durationMin: 15, bufferBeforeMin: 0, bufferAfterMin: 0, performers: [{ resourceId: 'dana' }], requirements: [] },
    ];
    return b;
  };
  it('השירות השני מתחיל בסוף הראשון', () => {
    const s = computeAvailability(seq())[0].slots[0];
    expect(hm(s.items[1].start)).toBe('09:30');
    expect(hm(s.end)).toBe('09:45');
  });
  it('אין מקום לרצף אם השני חוסם', () => {
    const inp = seq(); inp.bookings = [{ resourceId: 'dana', unitNo: 1, start: at(D, '10:30'), end: at(D, '11:00') }];
    expect(times(inp)).not.toContain('10:00');
  });
  it('רצף אצל עובדים שונים כשצריך', () => {
    const inp = seq();
    inp.resources.push({ id: 'yossi', kind: 'staff', quantity: 1 });
    inp.services[1].performers = [{ resourceId: 'yossi' }];
    const s = computeAvailability(inp)[0].slots[0];
    expect(s.items.map((i) => i.staffId)).toEqual(['dana', 'yossi']);
  });
  it('עדיפות לאותו עובד בשירות השני', () => {
    const inp = seq();
    inp.resources.push({ id: 'yossi', kind: 'staff', quantity: 1 });
    inp.services[0].performers = [{ resourceId: 'yossi' }, { resourceId: 'dana' }];
    inp.services[1].performers = [{ resourceId: 'dana' }, { resourceId: 'yossi' }];
    const s = computeAvailability(inp)[0].slots[0];
    expect(s.items[0].staffId).toBe(s.items[1].staffId);
  });
});

describe('בלי חורים', () => {
  it('שעה צמודה לתור קיים מסומנת מומלצת, שעה שמשאירה 15 דקות מתות לא', () => {
    const inp = base({ settings: { ...base().settings, slotStepMin: 15 } });
    inp.bookings = [{ resourceId: 'dana', unitNo: 1, start: at(D, '10:00'), end: at(D, '10:30') }, { resourceId: 'dana', unitNo: 1, start: at(D, '11:15'), end: at(D, '17:00') }];
    const slots = computeAvailability(inp)[0].slots;
    const s1030 = slots.find((s) => hm(s.start) === '10:30')!;
    const s1045 = slots.find((s) => hm(s.start) === '10:45')!;
    expect(s1030.deadMin).toBe(15);
    expect(s1045.deadMin).toBe(15);
    const s0930 = slots.find((s) => hm(s.start) === '09:30')!;
    expect(s0930.deadMin).toBe(0);
    expect(s0930.best).toBe(true);
  });
  it('הצעות לבוט: עד 3, קודם בלי זמן מת', () => {
    const inp = base({ days: 2 });
    const sug = pickSuggestions(computeAvailability(inp), 3);
    expect(sug).toHaveLength(3);
    expect(sug.every((s) => s.deadMin === 0)).toBe(true);
  });
});

describe('שבת, חג ושעון קיץ', () => {
  it('שישי: לא מציעים אחרי הדלקת נרות', () => {
    const fri = '2027-03-05';
    const cl = closures(at(fri, '00:00'), at('2027-03-07', '00:00'), 'תל אביב');
    expect(cl.length).toBeGreaterThan(0);
    const inp = base({ fromDate: fri, closures: cl, settings: { ...base().settings, closedShabbat: true } });
    inp.rules.push({ resourceId: null, weekday: 5, startMin: 9 * 60, endMin: 20 * 60 });
    const t = times(inp);
    const lastStart = at(fri, t.at(-1)!);
    expect(lastStart.getTime() + 30 * 60000).toBeLessThanOrEqual(cl[0].start.getTime());
    expect(t).toContain('16:30');
  });
  it('פסח: יום טוב סגור, חול המועד פתוח', () => {
    const cl = closures(at('2027-04-21', '00:00'), at('2027-04-30', '00:00'), 'ירושלים');
    const inp = base({ fromDate: '2027-04-22', days: 2, closures: cl, settings: { ...base().settings, closedShabbat: true } });
    inp.rules = [0, 1, 2, 3, 4, 5].map((wd) => ({ resourceId: null, weekday: wd, startMin: 9 * 60, endMin: 17 * 60 }));
    const r = computeAvailability(inp);
    expect(r[0].slots).toEqual([]); // פסח א׳, יום חמישי
    expect(r[1].slots.length).toBeGreaterThan(0); // חוה״מ, שישי בבוקר
  });
  it('מעבר לשעון קיץ (26.3.2027): השעות המקומיות נשמרות', () => {
    const t = times(base({ fromDate: '2027-03-28' }));
    expect(t[0]).toBe('09:00');
  });
  it('יום כיפור 2027 סגור', () => {
    const cl = closures(at('2027-10-10', '00:00'), at('2027-10-12', '00:00'), 'תל אביב');
    const inp = base({ fromDate: '2027-10-11', closures: cl, settings: { ...base().settings, closedShabbat: true } });
    expect(times(inp)).toEqual([]);
  });
});

describe('הזזת תור', () => {
  it('התור עצמו לא חוסם את עצמו בהזזה', () => {
    const inp = base({ bookings: [{ resourceId: 'dana', unitNo: 1, start: at(D, '10:00'), end: at(D, '10:30'), appointmentId: 'A' }], ignoreAppointmentId: 'A' });
    expect(times(inp)).toContain('10:00');
  });
});

// ---- בדיקה אקראית מול "אורקל" פשוט: 100 עסקים אקראיים ----
function rng(seed: number) { return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648); }

describe('100 תרחישים אקראיים מול אורקל', () => {
  for (let k = 1; k <= 100; k++) {
    it(`תרחיש ${k}`, () => {
      const r = rng(k * 7919);
      const qty = 1 + Math.floor(r() * 2);
      const dur = [15, 20, 30, 45, 60, 90][Math.floor(r() * 6)];
      const bb = [0, 0, 5, 10][Math.floor(r() * 4)], ba = [0, 0, 5, 15][Math.floor(r() * 4)];
      const open = 8 * 60 + Math.floor(r() * 4) * 30, close = open + 6 * 60 + Math.floor(r() * 6) * 30;
      const step = [10, 15, 30][Math.floor(r() * 3)];
      const withRoom = r() < 0.4;
      const resources = [{ id: 'S', kind: 'staff' as const, quantity: 1 }, { id: 'R', kind: 'room' as const, quantity: qty }];
      const bookings = [];
      for (let i = 0; i < Math.floor(r() * 6); i++) {
        const s = open + Math.floor(r() * ((close - open) / 5)) * 5;
        const len = 10 + Math.floor(r() * 10) * 10;
        const rid = r() < 0.6 || !withRoom ? 'S' : 'R';
        bookings.push({ resourceId: rid, unitNo: rid === 'R' ? 1 + Math.floor(r() * qty) : 1, start: zonedTime(D, s, TZ), end: zonedTime(D, s + len, TZ) });
      }
      const blocks = r() < 0.3 ? [{ resourceId: 'S', start: zonedTime(D, open + 120, TZ), end: zonedTime(D, open + 150, TZ) }] : [];
      const inp: AvailabilityInput = {
        tz: TZ, now: at('2027-02-28', '08:00'),
        settings: { slotStepMin: step, minNoticeMin: 0, maxAdvanceDays: 60, closedShabbat: false, avoidGaps: true },
        resources, rules: [{ resourceId: null, weekday: 1, startMin: open, endMin: close }], blocks, bookings, closures: [],
        services: [{ id: 'x', durationMin: dur, bufferBeforeMin: bb, bufferAfterMin: ba, performers: [{ resourceId: 'S' }], requirements: withRoom ? ['R'] : [] }],
        fromDate: D, days: 1,
      };
      const got = new Set(computeAvailability(inp)[0].slots.map((s) => localParts(s.start, TZ).minutes));
      // אורקל: בדיקה ישירה לכל דקה שמתחלקת ב-step או צמודה לסוף תור
      const cands = new Set<number>();
      for (let m = 0; m < 1440; m += step) cands.add(m);
      for (const b of bookings) cands.add(localParts(b.end, TZ).minutes + bb);
      for (const m of cands) {
        const s = m - bb, e = m + dur + ba;
        let ok = s >= open && e <= close;
        const ov = (bs: number, be: number) => bs < e && s < be;
        if (ok && blocks.some((b) => ov(localParts(b.start, TZ).minutes, localParts(b.end, TZ).minutes))) ok = false;
        if (ok && bookings.some((b) => b.resourceId === 'S' && ov(localParts(b.start, TZ).minutes, localParts(b.end, TZ).minutes))) ok = false;
        if (ok && withRoom) {
          let free = false;
          for (let u = 1; u <= qty; u++) if (!bookings.some((b) => b.resourceId === 'R' && b.unitNo === u && ov(localParts(b.start, TZ).minutes, localParts(b.end, TZ).minutes))) free = true;
          ok = free;
        }
        expect(got.has(m), `minute ${m}`).toBe(ok);
      }
    });
  }
});
