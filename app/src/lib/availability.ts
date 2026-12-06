// מנוע הזמינות: פונקציה טהורה. מקבלת את מצב העסק ומחזירה שעות פנויות.
// תומך: כמה משאבים לתור (מטפל + חדר), משאבים עם כמות, זמן הכנה וניקוי,
// כמה שירותים ברצף, חופשות, חסימות, שבת וחג, כללי הזמנה, ודירוג "בלי חורים".
import { zonedTime, addDays, weekdayOf, localParts } from './time';

export type Range = { start: number; end: number }; // ms epoch

export type ResourceIn = { id: string; kind: 'staff' | 'room' | 'equipment'; quantity: number; name?: string };
export type RuleIn = { resourceId: string | null; weekday: number; startMin: number; endMin: number };
export type BlockIn = { resourceId: string | null; start: Date; end: Date };
export type BookingIn = { resourceId: string; unitNo: number; start: Date; end: Date; appointmentId?: string };
export type ServiceIn = {
  id: string; durationMin: number; bufferBeforeMin: number; bufferAfterMin: number;
  performers: { resourceId: string; durationMin?: number | null }[];
  requirements: string[];
};
export type Settings = {
  slotStepMin: number; minNoticeMin: number; maxAdvanceDays: number;
  closedShabbat: boolean; avoidGaps: boolean;
};

export type AvailabilityInput = {
  tz: string;
  now: Date;
  settings: Settings;
  resources: ResourceIn[];
  rules: RuleIn[];
  blocks: BlockIn[];
  bookings: BookingIn[];
  closures: { start: Date; end: Date }[];
  holidaysClosedDates?: string[];
  services: ServiceIn[]; // ברצף, לפי הסדר
  staffId?: string | null; // עובד מבוקש (null = לא משנה)
  fromDate: string; // YYYY-MM-DD מקומי
  days: number;
  ignoreAppointmentId?: string; // בהזזת תור: התעלם מהתור עצמו
};

export type SlotItem = { serviceId: string; staffId: string | null; start: Date; end: Date; reservations: { resourceId: string; unitNo: number; start: Date; end: Date }[] };
export type Slot = { start: Date; end: Date; items: SlotItem[]; deadMin: number; best: boolean };
export type DaySlots = { date: string; slots: Slot[] };

const MIN = 60000;

function overlaps(a: Range, b: Range) { return a.start < b.end && b.start < a.end; }

type Prepared = {
  windows: Map<string, Range[]>; // resourceId|date -> windows of work (ms)
  busy: Map<string, Range[]>; // resourceId#unit -> busy ranges
  blocked: Map<string, Range[]>; // resourceId|'*' -> blocked ranges
};

function prepare(inp: AvailabilityInput): Prepared {
  const windows = new Map<string, Range[]>();
  const bizRules = inp.rules.filter((r) => r.resourceId === null);
  const closed = new Set(inp.holidaysClosedDates || []);
  for (let i = 0; i < inp.days; i++) {
    const date = addDays(inp.fromDate, i);
    const wd = weekdayOf(date);
    const bizWin = bizRules.filter((r) => r.weekday === wd).map((r) => ({ start: zonedTime(date, r.startMin, inp.tz).getTime(), end: zonedTime(date, r.endMin, inp.tz).getTime() }));
    for (const res of inp.resources) {
      if (closed.has(date)) { windows.set(`${res.id}|${date}`, []); continue; }
      const own = inp.rules.filter((r) => r.resourceId === res.id);
      let w: Range[];
      if (own.length) {
        // לעובד יש שעות משלו: חיתוך עם שעות העסק
        const ownDay = own.filter((r) => r.weekday === wd).map((r) => ({ start: zonedTime(date, r.startMin, inp.tz).getTime(), end: zonedTime(date, r.endMin, inp.tz).getTime() }));
        w = intersectAll(ownDay, bizWin);
      } else {
        w = bizWin;
      }
      windows.set(`${res.id}|${date}`, w);
    }
  }
  const busy = new Map<string, Range[]>();
  for (const b of inp.bookings) {
    if (inp.ignoreAppointmentId && b.appointmentId === inp.ignoreAppointmentId) continue;
    const k = `${b.resourceId}#${b.unitNo}`;
    if (!busy.has(k)) busy.set(k, []);
    busy.get(k)!.push({ start: b.start.getTime(), end: b.end.getTime() });
  }
  const blocked = new Map<string, Range[]>();
  const push = (k: string, r: Range) => { if (!blocked.has(k)) blocked.set(k, []); blocked.get(k)!.push(r); };
  for (const b of inp.blocks) push(b.resourceId ?? '*', { start: b.start.getTime(), end: b.end.getTime() });
  if (inp.settings.closedShabbat) for (const c of inp.closures) push('*', { start: c.start.getTime(), end: c.end.getTime() });
  return { windows, busy, blocked };
}

function intersectAll(a: Range[], b: Range[]): Range[] {
  const out: Range[] = [];
  for (const x of a) for (const y of b) {
    const s = Math.max(x.start, y.start), e = Math.min(x.end, y.end);
    if (e > s) out.push({ start: s, end: e });
  }
  return out;
}

function withinWindows(r: Range, ws: Range[] | undefined) {
  return !!ws && ws.some((w) => w.start <= r.start && r.end <= w.end);
}

function isBlocked(p: Prepared, resourceId: string, r: Range) {
  return (p.blocked.get(resourceId) || []).some((b) => overlaps(b, r)) || (p.blocked.get('*') || []).some((b) => overlaps(b, r));
}

function freeUnit(p: Prepared, res: ResourceIn, r: Range, taken: { resourceId: string; unitNo: number; range: Range }[]): number | null {
  for (let u = 1; u <= res.quantity; u++) {
    const busy = p.busy.get(`${res.id}#${u}`) || [];
    if (busy.some((b) => overlaps(b, r))) continue;
    if (taken.some((t) => t.resourceId === res.id && t.unitNo === u && overlaps(t.range, r))) continue;
    return u;
  }
  return null;
}

/** מנסה להרכיב תור שמתחיל ב-start. מחזיר null אם אי אפשר. */
function tryAt(inp: AvailabilityInput, p: Prepared, date: string, start: number): SlotItem[] | null {
  const resById = new Map(inp.resources.map((r) => [r.id, r]));
  const taken: { resourceId: string; unitNo: number; range: Range }[] = [];
  const items: SlotItem[] = [];
  let t = start;
  for (const svc of inp.services) {
    let placed: SlotItem | null = null;
    const performers = svc.performers.length
      ? svc.performers.filter((pf) => !inp.staffId || pf.resourceId === inp.staffId)
      : [{ resourceId: '', durationMin: null }];
    // עדיפות לעובד שכבר נבחר לשירות הקודם (רצף אצל אותו אדם)
    const prevStaff = items.length ? items[items.length - 1].staffId : null;
    performers.sort((a, b) => (a.resourceId === prevStaff ? -1 : 0) - (b.resourceId === prevStaff ? -1 : 0));
    for (const pf of performers) {
      const dur = (pf.durationMin || svc.durationMin) * MIN;
      const occ: Range = { start: t - svc.bufferBeforeMin * MIN, end: t + dur + svc.bufferAfterMin * MIN };
      const reservations: SlotItem['reservations'] = [];
      const localTaken = [...taken];
      let ok = true;
      const needed = [...(pf.resourceId ? [pf.resourceId] : []), ...svc.requirements];
      for (const rid of needed) {
        const res = resById.get(rid);
        if (!res) { ok = false; break; }
        if (!withinWindows(occ, p.windows.get(`${rid}|${date}`))) { ok = false; break; }
        if (isBlocked(p, rid, occ)) { ok = false; break; }
        const u = freeUnit(p, res, occ, localTaken);
        if (u === null) { ok = false; break; }
        localTaken.push({ resourceId: rid, unitNo: u, range: occ });
        reservations.push({ resourceId: rid, unitNo: u, start: new Date(occ.start), end: new Date(occ.end) });
      }
      if (!needed.length) ok = false; // שירות בלי מבצע ובלי משאב לא ניתן להזמנה
      if (ok) {
        taken.push(...localTaken.slice(taken.length));
        placed = { serviceId: svc.id, staffId: pf.resourceId || null, start: new Date(t), end: new Date(t + dur), reservations };
        t += dur;
        break;
      }
    }
    if (!placed) return null;
    items.push(placed);
  }
  return items;
}

/** זמן מת שהתור יוצר: רווחים קטנים מהשירות הקצר ביותר, לפני ואחרי */
function deadTime(p: Prepared, inp: AvailabilityInput, date: string, items: SlotItem[], minUseful: number): number {
  let dead = 0;
  for (const it of items) for (const rv of it.reservations) {
    const res = inp.resources.find((r) => r.id === rv.resourceId);
    if (!res || res.kind !== 'staff') continue;
    const ws = p.windows.get(`${rv.resourceId}|${date}`) || [];
    const w = ws.find((w) => w.start <= rv.start.getTime() && rv.end.getTime() <= w.end);
    if (!w) continue;
    const busy = [...(p.busy.get(`${rv.resourceId}#${rv.unitNo}`) || []), ...(p.blocked.get(rv.resourceId) || []), ...(p.blocked.get('*') || [])];
    let prevEnd = w.start, nextStart = w.end;
    for (const b of busy) {
      if (b.end <= rv.start.getTime() && b.end > prevEnd) prevEnd = b.end;
      if (b.start >= rv.end.getTime() && b.start < nextStart) nextStart = b.start;
    }
    const before = (rv.start.getTime() - prevEnd) / MIN;
    const after = (nextStart - rv.end.getTime()) / MIN;
    if (before > 0 && before < minUseful) dead += before;
    if (after > 0 && after < minUseful) dead += after;
  }
  return dead;
}

export function computeAvailability(inp: AvailabilityInput): DaySlots[] {
  const p = prepare(inp);
  const step = Math.max(5, inp.settings.slotStepMin || 15);
  const earliest = inp.now.getTime() + inp.settings.minNoticeMin * MIN;
  const latest = inp.now.getTime() + inp.settings.maxAdvanceDays * 86400000;
  const minUseful = Math.min(...inp.services.map((s) => s.durationMin), 60);
  const out: DaySlots[] = [];
  for (let i = 0; i < inp.days; i++) {
    const date = addDays(inp.fromDate, i);
    const slots: Slot[] = [];
    const dayStart = zonedTime(date, 0, inp.tz).getTime();
    const dayEnd = zonedTime(addDays(date, 1), 0, inp.tz).getTime();
    // נקודות התחלה: כל step דקות, וגם צמוד לסוף תורים קיימים (כדי לא לפספס התאמה מדויקת)
    const starts = new Set<number>();
    for (let t = dayStart; t < dayEnd; t += step * MIN) starts.add(t);
    const firstBuf = inp.services[0]?.bufferBeforeMin || 0;
    for (const [, list] of p.busy) for (const b of list) if (b.end >= dayStart && b.end < dayEnd) starts.add(b.end + firstBuf * MIN);
    for (const t of [...starts].sort((a, b) => a - b)) {
      if (t < earliest || t > latest) continue;
      const items = tryAt(inp, p, date, t);
      if (!items) continue;
      const end = items[items.length - 1].end;
      if (localParts(end, inp.tz).date !== date && end.getTime() !== dayEnd) continue;
      slots.push({ start: new Date(t), end, items, deadMin: inp.settings.avoidGaps ? deadTime(p, inp, date, items, minUseful) : 0, best: false });
    }
    // סימון "מומלץ": שעות שלא משאירות זמן מת
    if (slots.length) {
      const minDead = Math.min(...slots.map((s) => s.deadMin));
      for (const s of slots) s.best = s.deadMin === minDead;
    }
    out.push({ date, slots });
  }
  return out;
}

/** עד n שעות מומלצות: קודם בלי זמן מת, מפוזרות לאורך היום */
export function pickSuggestions(days: DaySlots[], n = 3): Slot[] {
  const all = days.flatMap((d) => d.slots);
  const sorted = [...all].sort((a, b) => a.deadMin - b.deadMin || a.start.getTime() - b.start.getTime());
  const out: Slot[] = [];
  for (const s of sorted) {
    if (out.length >= n) break;
    if (out.some((o) => Math.abs(o.start.getTime() - s.start.getTime()) < 45 * MIN)) continue;
    out.push(s);
  }
  for (const s of sorted) { if (out.length >= n) break; if (!out.includes(s)) out.push(s); }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}
