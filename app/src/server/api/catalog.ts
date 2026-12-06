import { z } from 'zod';
import type { RouteDef } from './router';
import { ALL, ADMINS } from '../tenant';
import { body, bad, notFound, forbidden } from '../http';
import { audit } from '@/lib/db';
import { normalizePhone } from '@/lib/phone';
import { randomToken } from '@/lib/crypto';
import { enqueue } from '../messages';

const Svc = z.object({
  name: z.string().min(1).max(80), category: z.string().max(40).nullable().optional(), description: z.string().max(1000).nullable().optional(),
  durationMin: z.number().int().min(5).max(720), bufferBeforeMin: z.number().int().min(0).max(240).default(0), bufferAfterMin: z.number().int().min(0).max(240).default(0),
  priceAgorot: z.number().int().min(0), priceType: z.enum(['fixed', 'from', 'range']).default('fixed'), priceMaxAgorot: z.number().int().min(0).nullable().optional(),
  depositAgorot: z.number().int().min(0).default(0), color: z.string().max(20).nullable().optional(), visible: z.boolean().default(true),
  formId: z.string().uuid().nullable().optional(), addonIds: z.array(z.string().uuid()).default([]),
  performers: z.array(z.object({ resourceId: z.string().uuid(), durationMin: z.number().int().min(5).max(720).nullable().optional(), priceAgorot: z.number().int().min(0).nullable().optional() })).default([]),
  requirements: z.array(z.string().uuid()).default([]),
});

async function saveService(c: any, id: string | null, d: z.infer<typeof Svc>) {
  if (d.depositAgorot > d.priceAgorot && d.priceAgorot > 0) throw bad('deposit', 'המקדמה גבוהה מהמחיר');
  const vals = [c.biz.id, d.name, d.category || null, d.description || null, d.durationMin, d.bufferBeforeMin, d.bufferAfterMin, d.priceAgorot, d.priceType, d.priceMaxAgorot || null, d.depositAgorot, d.color || null, d.visible, d.formId || null, d.addonIds];
  const s = id
    ? await c.q.one(`UPDATE services SET name=$2, category=$3, description=$4, duration_min=$5, buffer_before_min=$6, buffer_after_min=$7, price_agorot=$8, price_type=$9, price_max_agorot=$10, deposit_agorot=$11, color=$12, visible=$13, form_id=$14, addon_ids=$15 WHERE id=$16 AND business_id=$1 RETURNING *`, [...vals, id])
    : await c.q.one(`INSERT INTO services (business_id, name, category, description, duration_min, buffer_before_min, buffer_after_min, price_agorot, price_type, price_max_agorot, deposit_agorot, color, visible, form_id, addon_ids, sort)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,(SELECT coalesce(max(sort),0)+1 FROM services)) RETURNING *`, vals);
  if (!s) throw notFound();
  await c.q('DELETE FROM service_performers WHERE service_id=$1', [s.id]);
  for (const p of d.performers) await c.q('INSERT INTO service_performers (business_id, service_id, resource_id, duration_min, price_agorot) VALUES ($1,$2,$3,$4,$5)', [c.biz.id, s.id, p.resourceId, p.durationMin || null, p.priceAgorot ?? null]);
  await c.q('DELETE FROM service_requirements WHERE service_id=$1', [s.id]);
  for (const r of d.requirements) await c.q('INSERT INTO service_requirements (business_id, service_id, resource_id) VALUES ($1,$2,$3)', [c.biz.id, s.id, r]);
  await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: id ? 'service.update' : 'service.create', entity: 'service', entityId: s.id });
  return s;
}

export async function catalog(q: any) {
  const services = await q(`SELECT s.*, coalesce((SELECT json_agg(json_build_object('resourceId', resource_id, 'durationMin', duration_min, 'priceAgorot', price_agorot)) FROM service_performers WHERE service_id=s.id),'[]') performers,
    coalesce((SELECT json_agg(resource_id) FROM service_requirements WHERE service_id=s.id),'[]') requirements FROM services s WHERE active ORDER BY sort, name`);
  const resources = await q(`SELECT r.*, m.role, m.user_id IS NOT NULL AS joined, m.invite_phone, m.can_self_book FROM resources r LEFT JOIN memberships m ON m.id=r.membership_id WHERE r.active ORDER BY r.sort, r.name`);
  return { services, resources };
}

export const catalogRoutes: RouteDef[] = [
  { method: 'GET', path: 'catalog', roles: ALL, fn: async (c) => {
    const cat = await catalog(c.q);
    const rules = await c.q('SELECT id, resource_id, weekday, start_min, end_min FROM schedule_rules ORDER BY weekday, start_min');
    const forms = await c.q('SELECT id, name, is_health, fields FROM forms ORDER BY name');
    return { ...cat, rules, forms, business: { id: c.biz.id, name: c.biz.name, slug: c.biz.slug, timezone: c.biz.timezone }, me: { role: c.m.role, staffResourceId: c.m.staffResourceId, canSelfBook: c.m.canSelfBook, name: c.m.name } };
  } },
  { method: 'POST', path: 'services', roles: ADMINS, fn: async (c) => ({ service: await saveService(c, null, await body(c.req, Svc)) }) },
  { method: 'PUT', path: 'services/:id', roles: ADMINS, fn: async (c) => ({ service: await saveService(c, c.p.id, await body(c.req, Svc)) }) },
  { method: 'DELETE', path: 'services/:id', roles: ADMINS, fn: async (c) => {
    await c.q('UPDATE services SET active=false WHERE id=$1', [c.p.id]);
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'service.delete', entity: 'service', entityId: c.p.id });
    return { ok: true };
  } },
  { method: 'POST', path: 'services/reorder', roles: ADMINS, fn: async (c) => {
    const d = await body(c.req, z.object({ ids: z.array(z.string().uuid()) }));
    for (let i = 0; i < d.ids.length; i++) await c.q('UPDATE services SET sort=$2 WHERE id=$1', [d.ids[i], i]);
    return { ok: true };
  } },

  // משאבים: חדר, מגרש, מכשיר (עובדים נוצרים דרך צוות)
  { method: 'POST', path: 'resources', roles: ADMINS, fn: async (c) => {
    const d = await body(c.req, z.object({ kind: z.enum(['room', 'equipment']), name: z.string().min(1).max(60), quantity: z.number().int().min(1).max(100).default(1) }));
    return { resource: await c.q.one('INSERT INTO resources (business_id, kind, name, quantity, sort) VALUES ($1,$2,$3,$4,100) RETURNING *', [c.biz.id, d.kind, d.name, d.quantity]) };
  } },
  { method: 'PATCH', path: 'resources/:id', roles: ADMINS, fn: async (c) => {
    const d = await body(c.req, z.object({ name: z.string().min(1).max(60).optional(), quantity: z.number().int().min(1).max(100).optional(), color: z.string().max(20).nullable().optional(), active: z.boolean().optional() }));
    const r = await c.q.one('UPDATE resources SET name=coalesce($2,name), quantity=coalesce($3,quantity), color=coalesce($4,color), active=coalesce($5,active) WHERE id=$1 RETURNING *', [c.p.id, d.name ?? null, d.quantity ?? null, d.color ?? null, d.active ?? null]);
    if (!r) throw notFound();
    return { resource: r };
  } },

  // שעות: resourceId=null לשעות העסק. מחליף את כל השעות של אותו משאב.
  { method: 'PUT', path: 'hours', roles: ALL, fn: async (c) => {
    const d = await body(c.req, z.object({ resourceId: z.string().uuid().nullable(), rules: z.array(z.object({ weekday: z.number().int().min(0).max(6), startMin: z.number().int().min(0).max(1440), endMin: z.number().int().min(0).max(1440) })).max(50) }));
    if (c.m.role === 'staff' || c.m.role === 'reception') { if (c.m.role === 'reception' || d.resourceId !== c.m.staffResourceId) throw forbidden(); }
    for (const r of d.rules) if (r.endMin <= r.startMin) throw bad('hours', 'שעת הסיום חייבת להיות אחרי ההתחלה');
    if (d.resourceId) await c.q('DELETE FROM schedule_rules WHERE resource_id=$1', [d.resourceId]);
    else await c.q('DELETE FROM schedule_rules WHERE resource_id IS NULL');
    for (const r of d.rules) await c.q('INSERT INTO schedule_rules (business_id, resource_id, weekday, start_min, end_min) VALUES ($1,$2,$3,$4,$5)', [c.biz.id, d.resourceId, r.weekday, r.startMin, r.endMin]);
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'hours.update', entity: 'resource', entityId: d.resourceId || 'business' });
    return { ok: true };
  } },

  // צוות: הזמנה בקישור, תפקיד והרשאות
  { method: 'GET', path: 'team', roles: ADMINS, fn: async (c) => {
    const team = await c.q(`SELECT m.id, m.role, m.display_name, m.can_self_book, m.invite_phone, m.invite_token, m.active, m.user_id IS NOT NULL AS joined, u.phone,
      r.id AS resource_id, EXISTS (SELECT 1 FROM data_access_grants g WHERE g.membership_id=m.id) AS health_access
      FROM memberships m LEFT JOIN users u ON u.id=m.user_id LEFT JOIN resources r ON r.membership_id=m.id AND r.kind='staff' ORDER BY m.created_at`).catch(async () =>
      c.q(`SELECT m.id, m.role, m.display_name, m.can_self_book, m.invite_phone, m.invite_token, m.active, m.user_id IS NOT NULL AS joined, NULL AS phone,
      r.id AS resource_id, EXISTS (SELECT 1 FROM data_access_grants g WHERE g.membership_id=m.id) AS health_access
      FROM memberships m LEFT JOIN resources r ON r.membership_id=m.id AND r.kind='staff' ORDER BY m.created_at`));
    return { team: team.map((t: any) => ({ ...t, inviteLink: t.invite_token && !t.joined ? `${process.env.APP_URL}/join/${t.invite_token}` : null })) };
  } },
  { method: 'POST', path: 'team', roles: ADMINS, fn: async (c) => {
    const d = await body(c.req, z.object({ name: z.string().min(1).max(60), phone: z.string(), role: z.enum(['manager', 'reception', 'staff']), bookable: z.boolean().default(true), canSelfBook: z.boolean().default(false) }));
    if (d.role === 'manager' && c.m.role !== 'owner') throw forbidden('רק הבעלים יכול/ה להוסיף מנהל');
    const phone = normalizePhone(d.phone);
    if (!phone) throw bad('invalid_phone', 'מספר טלפון לא תקין');
    const token = randomToken(18);
    const m = await c.q.one('INSERT INTO memberships (business_id, role, display_name, invite_phone, invite_token, can_self_book) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [c.biz.id, d.role, d.name, phone, token, d.canSelfBook]);
    if (d.bookable) {
      const r = await c.q.one("INSERT INTO resources (business_id, kind, name, membership_id, sort) VALUES ($1,'staff',$2,$3,(SELECT coalesce(max(sort),0)+1 FROM resources WHERE kind='staff')) RETURNING id", [c.biz.id, d.name, m.id]);
      for (const s of await c.q('SELECT id FROM services WHERE active')) await c.q('INSERT INTO service_performers (business_id, service_id, resource_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [c.biz.id, s.id, r.id]);
    }
    const link = `${process.env.APP_URL}/join/${token}`;
    await enqueue(c.q, { businessId: c.biz.id, to: phone, kind: 'team_invite', channel: 'sms', urgent: true, body: `${c.m.name || 'הבעלים'} מזמין/ה אותך להצטרף ל${c.biz.name} בביומן: ${link}` });
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'team.invite', entity: 'membership', entityId: m.id, data: { role: d.role } });
    return { id: m.id, inviteLink: link };
  } },
  { method: 'PATCH', path: 'team/:id', roles: ADMINS, fn: async (c) => {
    const d = await body(c.req, z.object({ role: z.enum(['manager', 'reception', 'staff']).optional(), canSelfBook: z.boolean().optional(), active: z.boolean().optional(), healthAccess: z.boolean().optional(), name: z.string().min(1).max(60).optional() }));
    const t = await c.q.one('SELECT * FROM memberships WHERE id=$1', [c.p.id]);
    if (!t) throw notFound();
    if (t.role === 'owner') throw forbidden('אי אפשר לשנות את הבעלים כאן');
    if (c.m.role !== 'owner' && (t.role === 'manager' || d.role === 'manager' || d.healthAccess !== undefined)) throw forbidden('רק הבעלים');
    await c.q('UPDATE memberships SET role=coalesce($2,role), can_self_book=coalesce($3,can_self_book), active=coalesce($4,active), display_name=coalesce($5,display_name) WHERE id=$1', [c.p.id, d.role ?? null, d.canSelfBook ?? null, d.active ?? null, d.name ?? null]);
    if (d.name) await c.q("UPDATE resources SET name=$2 WHERE membership_id=$1 AND kind='staff'", [c.p.id, d.name]);
    if (d.active === false) await c.q("UPDATE resources SET active=false WHERE membership_id=$1", [c.p.id]);
    if (d.healthAccess === true) await c.q('INSERT INTO data_access_grants (business_id, membership_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [c.biz.id, c.p.id]);
    if (d.healthAccess === false) await c.q('DELETE FROM data_access_grants WHERE membership_id=$1', [c.p.id]);
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'team.update', entity: 'membership', entityId: c.p.id, data: d });
    return { ok: true };
  } },

  // טפסים ושאלונים (כולל הצהרת בריאות)
  { method: 'POST', path: 'forms', roles: ADMINS, fn: async (c) => {
    const d = await body(c.req, z.object({ name: z.string().min(1).max(80), isHealth: z.boolean().default(false), fields: z.array(z.object({ id: z.string().max(40), label: z.string().max(300), type: z.enum(['text', 'yesno', 'check']), required: z.boolean().default(false) })).max(40) }));
    return { form: await c.q.one('INSERT INTO forms (business_id, name, is_health, fields) VALUES ($1,$2,$3,$4) RETURNING *', [c.biz.id, d.name, d.isHealth, JSON.stringify(d.fields)]) };
  } },
  { method: 'PUT', path: 'forms/:id', roles: ADMINS, fn: async (c) => {
    const d = await body(c.req, z.object({ name: z.string().min(1).max(80), isHealth: z.boolean(), fields: z.array(z.object({ id: z.string().max(40), label: z.string().max(300), type: z.enum(['text', 'yesno', 'check']), required: z.boolean().default(false) })).max(40) }));
    return { form: await c.q.one('UPDATE forms SET name=$2, is_health=$3, fields=$4 WHERE id=$1 RETURNING *', [c.p.id, d.name, d.isHealth, JSON.stringify(d.fields)]) };
  } },
];
