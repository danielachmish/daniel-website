import pg from 'pg';
import { withSystem, withBusiness } from '@/lib/db';
import { DEFAULT_SETTINGS } from '@/server/settings';

export async function resetDb() {
  const c = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
  await c.connect();
  const t = await c.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> 'schema_migrations'");
  await c.query(`TRUNCATE ${t.rows.map((r) => `"${r.tablename}"`).join(',')} CASCADE`);
  await c.end();
}

let n = 0;
export async function makeBusiness(opts: { name?: string; settings?: any; staff?: string[]; hours?: [number, number] } = {}) {
  n++;
  const slug = `biz-${n}-${Math.random().toString(36).slice(2, 7)}`;
  const settings = { ...DEFAULT_SETTINGS, ...opts.settings, booking: { ...DEFAULT_SETTINGS.booking, minNoticeMin: 0, ...(opts.settings?.booking || {}) }, closedShabbat: opts.settings?.closedShabbat ?? false, reminders: { ...DEFAULT_SETTINGS.reminders, quietShabbat: false } };
  const biz = await withSystem((q) => q.one('INSERT INTO businesses (slug, name, city, settings) VALUES ($1,$2,$3,$4) RETURNING *', [slug, opts.name || 'עסק ' + n, 'תל אביב', settings]));
  return withBusiness(biz.id, async (q) => {
    const [o, c] = opts.hours || [9 * 60, 17 * 60];
    for (let wd = 0; wd <= 6; wd++) await q('INSERT INTO schedule_rules (business_id, resource_id, weekday, start_min, end_min) VALUES ($1,NULL,$2,$3,$4)', [biz.id, wd, o, c]);
    const staff = [];
    for (const name of opts.staff || ['דנה']) {
      staff.push(await q.one("INSERT INTO resources (business_id, kind, name) VALUES ($1,'staff',$2) RETURNING *", [biz.id, name]));
    }
    const svc = await q.one("INSERT INTO services (business_id, name, duration_min, price_agorot) VALUES ($1,'תספורת',30,8000) RETURNING *", [biz.id]);
    for (const s of staff) await q('INSERT INTO service_performers (business_id, service_id, resource_id) VALUES ($1,$2,$3)', [biz.id, svc.id, s.id]);
    const cust = await q.one("INSERT INTO customers (business_id, name, phone) VALUES ($1,'ישראל ישראלי',$2) RETURNING *", [biz.id, '+97250' + String(1000000 + n).slice(-7)]);
    return { biz, staff, svc, cust };
  });
}

export function tomorrowAt(hh: number, mm = 0) {
  const d = new Date(Date.now() + 2 * 86400000);
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(d);
  return { date, hh, mm };
}
