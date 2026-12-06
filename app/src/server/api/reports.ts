// דוחות: הכנסות, תורים, אי-הגעות, ביטולים, ניצולת, וכמה כסף המערכת החזירה
import type { RouteDef } from './router';
import { ADMINS } from '../tenant';
import { bad } from '../http';
import { todayIn, addDays, zonedTime } from '@/lib/time';

export const reportRoutes: RouteDef[] = [
  { method: 'GET', path: 'reports', roles: ADMINS, fn: async (c) => {
    const tz = c.biz.timezone;
    const to = c.url.searchParams.get('to') || todayIn(tz);
    const from = c.url.searchParams.get('from') || addDays(to, -29);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw bad('range', 'טווח תאריכים לא תקין');
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
    if (days > 370) throw bad('range', 'עד שנה בכל דוח');
    const a = zonedTime(from, 0, tz), b = zonedTime(addDays(to, 1), 0, tz);

    const st = await c.q.one(`SELECT
      count(*) FILTER (WHERE status NOT IN ('cancelled'))::int AS total,
      count(*) FILTER (WHERE status='completed')::int AS completed,
      count(*) FILTER (WHERE status='no_show')::int AS no_shows,
      count(*) FILTER (WHERE status='cancelled')::int AS cancelled,
      count(*) FILTER (WHERE status='cancelled' AND cancelled_by='customer')::int AS cancelled_by_customer,
      coalesce(sum(price_agorot) FILTER (WHERE status IN ('completed','arrived')),0)::bigint AS billed,
      coalesce(sum(extract(epoch FROM ends_at - starts_at)/60) FILTER (WHERE status NOT IN ('cancelled','no_show')),0)::int AS booked_min,
      count(*) FILTER (WHERE source='bot')::int AS by_bot,
      count(*) FILTER (WHERE source='page')::int AS by_page,
      count(*) FILTER (WHERE source='fill')::int AS by_fill,
      count(*) FILTER (WHERE source='staff')::int AS by_staff
      FROM appointments WHERE starts_at >= $1 AND starts_at < $2`, [a, b]);
    const pay = await c.q.one(`SELECT coalesce(sum(CASE WHEN kind='refund' THEN -amount_agorot ELSE amount_agorot END),0)::bigint AS collected,
      coalesce(sum(amount_agorot) FILTER (WHERE kind='deposit'),0)::bigint AS deposits
      FROM payments WHERE status='succeeded' AND created_at >= $1 AND created_at < $2`, [a, b]);
    const debt = await c.q.one(`SELECT coalesce(sum(a.price_agorot - coalesce(p.paid,0)),0)::bigint AS open_debt FROM appointments a
      LEFT JOIN (SELECT appointment_id, sum(CASE WHEN kind='refund' THEN -amount_agorot ELSE amount_agorot END) paid FROM payments WHERE status='succeeded' GROUP BY 1) p ON p.appointment_id=a.id
      WHERE a.status='completed' AND a.payment_status IN ('unpaid','partial') AND a.starts_at >= $1 AND a.starts_at < $2`, [a, b]);
    // "כמה המערכת החזירה לך": מקומות שהתמלאו + שיחות שלא נענו שהפכו לתור + תורים שהבוט קבע מחוץ לשעות העבודה
    const saved = await c.q.one(`SELECT
      coalesce((SELECT sum(ap.price_agorot) FROM freed_slots f JOIN appointments ap ON ap.id=f.filled_appointment_id WHERE f.status='filled' AND f.starts_at >= $1 AND f.starts_at < $2),0)::bigint AS filled_value,
      (SELECT count(*) FROM freed_slots f WHERE f.status='filled' AND f.starts_at >= $1 AND f.starts_at < $2)::int AS filled_count,
      (SELECT count(*) FROM freed_slots f WHERE f.starts_at >= $1 AND f.starts_at < $2)::int AS freed_count,
      coalesce((SELECT sum(ap.price_agorot) FROM missed_calls mc JOIN appointments ap ON ap.id=mc.converted_appointment_id WHERE mc.called_at >= $1 AND mc.called_at < $2),0)::bigint AS missed_value,
      (SELECT count(*) FROM missed_calls mc WHERE mc.called_at >= $1 AND mc.called_at < $2)::int AS missed_count,
      (SELECT count(*) FROM missed_calls mc WHERE mc.converted_appointment_id IS NOT NULL AND mc.called_at >= $1 AND mc.called_at < $2)::int AS missed_converted,
      coalesce((SELECT sum(amount_agorot) FROM payments p WHERE p.kind='deposit' AND p.status='succeeded' AND EXISTS (SELECT 1 FROM appointments ap WHERE ap.id=p.appointment_id AND ap.status='no_show') AND p.created_at >= $1 AND p.created_at < $2),0)::bigint AS kept_deposits`, [a, b]);
    const byDay = await c.q(`SELECT to_char(starts_at AT TIME ZONE $3, 'YYYY-MM-DD') AS day, count(*)::int AS n,
      coalesce(sum(price_agorot) FILTER (WHERE status IN ('completed','arrived')),0)::bigint AS revenue
      FROM appointments WHERE starts_at >= $1 AND starts_at < $2 AND status NOT IN ('cancelled') GROUP BY 1 ORDER BY 1`, [a, b, tz]);
    const byService = await c.q(`SELECT s.name, count(*)::int AS n, coalesce(sum(i.price_agorot),0)::bigint AS revenue
      FROM appointment_items i JOIN appointments ap ON ap.id=i.appointment_id JOIN services s ON s.id=i.service_id
      WHERE ap.starts_at >= $1 AND ap.starts_at < $2 AND ap.status IN ('completed','arrived') GROUP BY 1 ORDER BY 3 DESC LIMIT 20`, [a, b]);
    const byStaff = await c.q(`SELECT r.name, count(DISTINCT ap.id)::int AS n, coalesce(sum(i.price_agorot),0)::bigint AS revenue
      FROM appointment_items i JOIN appointments ap ON ap.id=i.appointment_id JOIN resources r ON r.id=i.staff_resource_id
      WHERE ap.starts_at >= $1 AND ap.starts_at < $2 AND ap.status IN ('completed','arrived') GROUP BY 1 ORDER BY 3 DESC`, [a, b]);
    // ניצולת: דקות תפוסות מול דקות פתוחות (לפי שעות העבודה של אנשי הצוות)
    // אנשי צוות בלי שעות משלהם עובדים לפי שעות העסק
    const staffN = await c.q.one("SELECT count(*)::int n FROM resources r WHERE r.kind='staff' AND r.active AND NOT EXISTS (SELECT 1 FROM schedule_rules sr WHERE sr.resource_id=r.id)");
    const hours = await c.q(`SELECT sr.weekday, sum(sr.end_min - sr.start_min)::int AS m, bool_or(sr.resource_id IS NULL) AS biz FROM schedule_rules sr
      LEFT JOIN resources r ON r.id=sr.resource_id WHERE sr.resource_id IS NULL OR (r.kind='staff' AND r.active) GROUP BY sr.weekday, sr.resource_id IS NULL`);
    const perWd = new Map<number, number>();
    for (const h of hours) perWd.set(h.weekday, (perWd.get(h.weekday) || 0) + (h.biz ? h.m * staffN.n : h.m));
    let openMin = 0;
    for (let i = 0; i < days; i++) openMin += perWd.get(new Date(addDays(from, i) + 'T12:00:00Z').getUTCDay()) || 0;
    const n = (x: any) => Number(x || 0);
    return {
      from, to,
      appointments: { total: st.total, completed: st.completed, noShows: st.no_shows, cancelled: st.cancelled, cancelledByCustomer: st.cancelled_by_customer, bySource: { bot: st.by_bot, page: st.by_page, fill: st.by_fill, staff: st.by_staff } },
      money: { billed: n(st.billed), collected: n(pay.collected), deposits: n(pay.deposits), openDebt: n(debt.open_debt) },
      rates: { noShow: st.total ? st.no_shows / st.total : 0, cancel: st.total + st.cancelled ? st.cancelled / (st.total + st.cancelled) : 0, utilization: openMin ? Math.min(1, st.booked_min / openMin) : null },
      saved: { total: n(saved.filled_value) + n(saved.missed_value) + n(saved.kept_deposits), filledValue: n(saved.filled_value), filled: saved.filled_count, freed: saved.freed_count, missedValue: n(saved.missed_value), missedCalls: saved.missed_count, missedConverted: saved.missed_converted, keptDeposits: n(saved.kept_deposits) },
      byDay: byDay.map((r: any) => ({ day: r.day, n: r.n, revenue: n(r.revenue) })),
      byService: byService.map((r: any) => ({ name: r.name, n: r.n, revenue: n(r.revenue) })),
      byStaff: byStaff.map((r: any) => ({ name: r.name, n: r.n, revenue: n(r.revenue) })),
    };
  } },
];
