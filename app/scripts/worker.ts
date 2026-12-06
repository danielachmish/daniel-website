// תהליך רקע מקומי (בפיתוח, או בשרת רגיל): מריץ את אותן משימות של /api/cron/tick כל 20 שניות
import './env';
import { tick } from '../src/server/cron';

let stop = false;
process.on('SIGINT', () => { stop = true; });
process.on('SIGTERM', () => { stop = true; });
(async () => {
  console.log('[worker] רץ. Ctrl+C לעצירה');
  while (!stop) {
    const r = await tick();
    const busy = Object.entries(r).filter(([, v]: any) => v && (v.sent || v.reminders || v.expired || v.fillBusinesses || v.error));
    if (busy.length) console.log(new Date().toLocaleTimeString('he-IL'), JSON.stringify(Object.fromEntries(busy)));
    await new Promise((res) => setTimeout(res, 20000));
  }
  process.exit(0);
})();
