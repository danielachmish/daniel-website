import { z } from 'zod';
import { route, body, unauthorized, conflict } from '@/server/http';
import { getUser } from '@/server/auth';
import { withSystem, withBusiness, audit } from '@/lib/db';
import { TEMPLATES } from '@/server/templates';
import { DEFAULT_SETTINGS } from '@/server/settings';
import { hhmmToMin } from '@/lib/time';
import { normalizePhone } from '@/lib/phone';
import { slugify } from '@/lib/slug';

const Schema = z.object({
  name: z.string().min(2).max(80),
  ownerName: z.string().min(1).max(60),
  type: z.string().default('other'),
  city: z.string().max(40).optional().default('תל אביב'),
  address: z.string().max(120).optional(),
  phone: z.string().optional(),
  team: z.array(z.string().min(1).max(40)).max(30).default([]),
  rooms: z.number().int().min(0).max(30).default(0),
  slug: z.string().regex(/^[a-z0-9-]{3,40}$/).optional(),
});

export const POST = route(async (req) => {
  const u = await getUser(req);
  if (!u) throw unauthorized();
  const d = await body(req, Schema);
  const tpl = TEMPLATES[d.type] || TEMPLATES.other;
  const settings = { ...DEFAULT_SETTINGS, cancel: { ...DEFAULT_SETTINGS.cancel, windowHours: tpl.cancelHours } };
  const biz = await withSystem(async (q) => {
    let slug = d.slug || slugify(d.name);
    if (d.slug && (await q.one('SELECT 1 FROM businesses WHERE slug=$1', [slug]))) throw conflict('slug_taken', 'הכתובת תפוסה');
    for (let i = 2; await q.one('SELECT 1 FROM businesses WHERE slug=$1', [slug]); i++) slug = `${slugify(d.name)}-${i}`;
    if (d.ownerName) await q('UPDATE users SET name=coalesce(name,$2) WHERE id=$1', [u.userId, d.ownerName]);
    return q.one('INSERT INTO businesses (slug, name, business_type, city, address, phone) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [slug, d.name, d.type, d.city, d.address || null, normalizePhone(d.phone) || u.phone]);
  });
  await withBusiness(biz.id, async (q) => {
    await q('UPDATE businesses SET settings=$2 WHERE id=$1', [biz.id, settings]);
    const owner = await q.one("INSERT INTO memberships (business_id, user_id, role, display_name, can_self_book) VALUES ($1,$2,'owner',$3,true) RETURNING id", [biz.id, u.userId, d.ownerName]);
    const staff = [await q.one("INSERT INTO resources (business_id, kind, name, membership_id, sort) VALUES ($1,'staff',$2,$3,0) RETURNING id", [biz.id, d.ownerName, owner.id])];
    let i = 1;
    for (const name of d.team) {
      const mem = await q.one("INSERT INTO memberships (business_id, role, display_name) VALUES ($1,'staff',$2) RETURNING id", [biz.id, name]);
      staff.push(await q.one("INSERT INTO resources (business_id, kind, name, membership_id, sort) VALUES ($1,'staff',$2,$3,$4) RETURNING id", [biz.id, name, mem.id, i++]));
    }
    let room: any = null;
    if (d.rooms > 0) room = await q.one("INSERT INTO resources (business_id, kind, name, quantity, sort) VALUES ($1,'room',$2,$3,100) RETURNING id", [biz.id, tpl.roomLabel || 'חדר', d.rooms]);
    for (const wd of tpl.hours.days) {
      const to = wd === 5 && tpl.hours.friTo ? tpl.hours.friTo : tpl.hours.to;
      await q('INSERT INTO schedule_rules (business_id, resource_id, weekday, start_min, end_min) VALUES ($1,NULL,$2,$3,$4)', [biz.id, wd, hhmmToMin(tpl.hours.from), hhmmToMin(to)]);
    }
    let sort = 0;
    for (const s of tpl.services) {
      const svc = await q.one('INSERT INTO services (business_id, name, duration_min, price_agorot, buffer_after_min, sort) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [biz.id, s.name, s.min, s.price * 100, s.after || 0, sort++]);
      for (const st of staff) await q('INSERT INTO service_performers (business_id, service_id, resource_id) VALUES ($1,$2,$3)', [biz.id, svc.id, st.id]);
      if (s.room && room) await q('INSERT INTO service_requirements (business_id, service_id, resource_id) VALUES ($1,$2,$3)', [biz.id, svc.id, room.id]);
    }
    const short = d.name.length <= 12 ? d.name : d.name.split(/\s+/).reduce((a, w) => ((a + ' ' + w).trim().length <= 12 ? (a + ' ' + w).trim() : a), '') || d.name.slice(0, 12);
    await q('INSERT INTO branding (business_id, short_name) VALUES ($1,$2)', [biz.id, short]);
    await q('INSERT INTO bot_settings (business_id) VALUES ($1)', [biz.id]);
    await q("INSERT INTO subscriptions (business_id, plan, status, trial_ends_at) VALUES ($1,'pilot','trial', now() + interval '6 months')", [biz.id]);
    await audit(q, { businessId: biz.id, actorKind: 'user', actorId: u.userId, action: 'business.create', entity: 'business', entityId: biz.id, data: { type: d.type } });
  });
  return { id: biz.id, slug: biz.slug };
});
