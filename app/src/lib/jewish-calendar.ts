// שבתות וחגים: מתי העסק סגור (מהדלקת נרות ועד צאת השבת/החג), לפי עיר.
import { HebrewCalendar, Location, flags } from '@hebcal/core';

export type Interval = { start: Date; end: Date; label: string };

const CITY_MAP: Record<string, string> = {
  'תל אביב': 'Tel Aviv', 'ירושלים': 'Jerusalem', 'חיפה': 'Haifa', 'באר שבע': 'Beer Sheva', 'אילת': 'Eilat',
  'אשדוד': 'Ashdod', 'נתניה': 'Netanya', 'ראשון לציון': 'Rishon LeZion', 'פתח תקווה': 'Petach Tikvah',
  'חולון': 'Holon', 'בני ברק': 'Bnei Brak', 'רמת גן': 'Ramat Gan', 'רחובות': 'Rehovot', 'אשקלון': 'Ashkelon',
  'הרצליה': 'Herzliya', 'כפר סבא': 'Kfar Saba', 'רעננה': "Ra'anana", 'מודיעין': "Modi'in", 'טבריה': 'Tiberias',
  'נצרת': 'Nazareth', 'צפת': 'Tzfat', 'בית שמש': 'Beit Shemesh', 'חדרה': 'Hadera',
};

export function cityLocation(city?: string | null) {
  const name = (city && (CITY_MAP[city.trim()] || city.trim())) || 'Tel Aviv';
  return Location.lookup(name) || Location.lookup('Tel Aviv')!;
}

const cache = new Map<string, Interval[]>();

/** חלונות סגירה (שבת וחג) שחופפים לטווח */
export function closures(from: Date, to: Date, city?: string | null): Interval[] {
  const key = `${city}|${from.toISOString().slice(0, 10)}|${to.toISOString().slice(0, 10)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const loc = cityLocation(city);
  const start = new Date(from.getTime() - 3 * 86400000);
  const end = new Date(to.getTime() + 3 * 86400000);
  const evs = HebrewCalendar.calendar({ start, end, il: true, candlelighting: true, location: loc, noModern: true, noMinorFast: true, noSpecialShabbat: true, noRoshChodesh: true });
  const out: Interval[] = [];
  let open: { start: Date; label: string } | null = null;
  let lastChag = '';
  for (const e of evs) {
    const f = e.getFlags();
    if (f & flags.CHAG) lastChag = e.render('he');
    const t: Date | undefined = (e as any).eventTime;
    const desc = e.getDesc();
    if (desc === 'Candle lighting' && t) {
      if (!open) open = { start: t, label: '' };
    } else if (desc === 'Havdalah' && t) {
      if (open) {
        out.push({ start: open.start, end: t, label: lastChag || 'שבת' });
        open = null;
        lastChag = '';
      }
    }
  }
  const res = out.filter((i) => i.end > from && i.start < to);
  if (cache.size > 500) cache.clear();
  cache.set(key, res);
  return res;
}
