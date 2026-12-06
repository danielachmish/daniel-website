// עזרי זמן. הכול נשמר ב-UTC; זמן מקומי מחושב לפי אזור הזמן של העסק.

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dtf(tz: string) {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' });
    dtfCache.set(tz, f);
  }
  return f;
}

const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export type LocalParts = { date: string; minutes: number; weekday: number; y: number; m: number; d: number };

export function localParts(at: Date, tz: string): LocalParts {
  const p: Record<string, string> = {};
  for (const x of dtf(tz).formatToParts(at)) p[x.type] = x.value;
  const y = +p.year, m = +p.month, d = +p.day;
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: +p.hour * 60 + +p.minute, weekday: WD[p.weekday], y, m, d };
}

function tzOffsetMin(at: Date, tz: string): number {
  const p = localParts(at, tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, Math.floor(p.minutes / 60), p.minutes % 60, at.getUTCSeconds());
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** תאריך מקומי + דקות מחצות -> רגע UTC (מטפל במעבר שעון) */
export function zonedTime(date: string, minutes: number, tz: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, 0) + minutes * 60000;
  let t = guess - tzOffsetMin(new Date(guess), tz) * 60000;
  const off2 = tzOffsetMin(new Date(t), tz);
  t = guess - off2 * 60000;
  return new Date(t);
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function todayIn(tz: string, now = new Date()): string {
  return localParts(now, tz).date;
}

export const minToHHMM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const hhmmToMin = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };

export function fmtTime(at: Date | string, tz: string) {
  return minToHHMM(localParts(new Date(at), tz).minutes);
}

const HE_DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
export function fmtDayHe(at: Date | string, tz: string, now = new Date()) {
  const p = localParts(new Date(at), tz);
  const today = todayIn(tz, now);
  if (p.date === today) return 'היום';
  if (p.date === addDays(today, 1)) return 'מחר';
  return `יום ${HE_DAYS[p.weekday]} ${p.d}.${p.m}`;
}
export const heWeekday = (w: number) => HE_DAYS[w];
