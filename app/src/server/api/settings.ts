import { z } from 'zod';
import type { RouteDef } from './router';
import { ALL, ADMINS } from '../tenant';
import { body, bad, forbidden } from '../http';
import { audit } from '@/lib/db';
import { settingsOf, maxLegalCancelFee, cancellationPolicyText } from '../settings';
import { dominantColor, iconsFromLogo, letterIcons, storeIcons, brandVars, accessibleAccent, contrast, THEME_BG } from '../branding';
import { normalizePhone } from '@/lib/phone';
import sharp from 'sharp';
import { callsKey } from '../webhooks';

const SettingsPatch = z.object({
  booking: z.object({ slotStepMin: z.number().int().min(5).max(120), minNoticeMin: z.number().int().min(0).max(14 * 1440), maxAdvanceDays: z.number().int().min(1).max(365), existingOnly: z.boolean(), selfBooking: z.boolean(), approval: z.enum(['none', 'all', 'new']), avoidGaps: z.boolean() }).partial().optional(),
  closedShabbat: z.boolean().optional(),
  cancel: z.object({ windowHours: z.number().int().min(0).max(168), lateFeeAgorot: z.number().int().min(0).max(100000), noShowFeeAgorot: z.number().int().min(0).max(100000), policyText: z.string().max(1000) }).partial().optional(),
  deposit: z.object({ holdMinutes: z.number().int().min(5).max(120), requireForNew: z.boolean() }).partial().optional(),
  reminders: z.object({ hoursBefore: z.array(z.number().int().min(1).max(168)).max(3), confirmDeadlineHours: z.number().int().min(1).max(48), quietShabbat: z.boolean() }).partial().optional(),
  fill: z.object({ mode: z.enum(['sequential', 'broadcast']), offerMinutes: z.number().int().min(5).max(120), includeEarlier: z.boolean(), includeRegulars: z.boolean() }).partial().optional(),
  invoices: z.object({ provider: z.enum(['none', 'morning', 'icount', 'ezcount', 'rivhit', 'other']), url: z.string().url().optional() }).partial().optional(),
});

const PagePatch = z.object({
  name: z.string().min(2).max(80).optional(), about: z.string().max(2000).nullable().optional(), pinnedNote: z.string().max(300).nullable().optional(),
  address: z.string().max(160).nullable().optional(), city: z.string().max(40).nullable().optional(), phone: z.string().nullable().optional(),
  instagram: z.string().max(80).nullable().optional(), wazeUrl: z.string().url().max(300).nullable().optional(),
});

export const settingsRoutes: RouteDef[] = [
  { method: 'GET', path: 'settings', roles: ALL, fn: async (c) => {
    const b = c.biz;
    const branding = await c.q.one('SELECT short_name, primary_color, primary_auto, theme, icon_version, logo_path, icons FROM branding WHERE business_id=$1', [b.id]);
    return {
      settings: b.s, policyText: cancellationPolicyText(b.s), maxLegalFeeNote: 'דמי ביטול בעסקה מרחוק מוגבלים בחוק ל-5% מהמחיר או ₪100, הנמוך מביניהם (לאימות עם עו"ד)',
      page: { name: b.name, slug: b.slug, about: b.about, pinnedNote: b.pinned_note, address: b.address, city: b.city, phone: b.phone, instagram: b.instagram, wazeUrl: b.waze_url, photos: b.photos, businessType: b.business_type, whatsappStatus: b.whatsapp_status },
      branding: branding && { ...branding, ...brandVars(branding) },
      subscription: await c.q.one('SELECT plan, status, trial_ends_at FROM subscriptions WHERE business_id=$1', [b.id]),
      callsWebhook: ['owner', 'manager'].includes(c.m.role) ? `${process.env.APP_URL}/api/webhooks/calls/${b.id}?key=${callsKey(b.id)}` : null,
      links: { page: `${process.env.APP_URL}/b/${b.slug}`, embed: `<iframe src="${process.env.APP_URL}/b/${b.slug}/embed" style="width:100%;height:720px;border:0" title="${b.name}"></iframe>` },
    };
  } },
  { method: 'PATCH', path: 'settings', roles: ADMINS, fn: async (c) => {
    const d = await body(c.req, SettingsPatch);
    // שומרים גם מפתחות שלא בברירות המחדל (למשל waPhoneNumberId), אחרת שמירת הגדרה כלשהי מנתקת את הוואטסאפ
    const merged: any = { ...(c.biz.settings || {}), ...settingsOf(c.biz.settings) };
    for (const [k, v] of Object.entries(d)) merged[k] = typeof v === 'object' && v !== null ? { ...merged[k], ...v } : v;
    if (merged.cancel.lateFeeAgorot > 10000) throw bad('fee', 'דמי ביטול לא יכולים לעלות על ₪100 (חוק הגנת הצרכן, לאימות עם עו"ד)');
    await c.q('UPDATE businesses SET settings=$2 WHERE id=$1', [c.biz.id, merged]);
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'settings.update', entity: 'business', entityId: c.biz.id, data: Object.keys(d) });
    return { settings: merged, policyText: cancellationPolicyText(merged), note: merged.cancel.lateFeeAgorot ? `בפועל יחויב לכל היותר המינימום בין הסכום הזה ל-5% ממחיר התור (למשל בתור של ₪100: ${maxLegalCancelFee(10000) / 100} ₪)` : null };
  } },
  { method: 'PATCH', path: 'page', roles: ADMINS, fn: async (c) => {
    const d = await body(c.req, PagePatch);
    const phone = d.phone === undefined ? undefined : d.phone === null ? null : normalizePhone(d.phone);
    if (d.phone && !phone) throw bad('invalid_phone', 'מספר טלפון לא תקין');
    await c.q(`UPDATE businesses SET name=coalesce($2,name), about=CASE WHEN $3::boolean THEN $4 ELSE about END, pinned_note=CASE WHEN $5::boolean THEN $6 ELSE pinned_note END,
      address=CASE WHEN $7::boolean THEN $8 ELSE address END, city=CASE WHEN $9::boolean THEN $10 ELSE city END, phone=CASE WHEN $11::boolean THEN $12 ELSE phone END,
      instagram=CASE WHEN $13::boolean THEN $14 ELSE instagram END, waze_url=CASE WHEN $15::boolean THEN $16 ELSE waze_url END WHERE id=$1`,
      [c.biz.id, d.name ?? null, d.about !== undefined, d.about ?? null, d.pinnedNote !== undefined, d.pinnedNote ?? null, d.address !== undefined, d.address ?? null, d.city !== undefined, d.city ?? null, phone !== undefined, phone ?? null, d.instagram !== undefined, d.instagram ?? null, d.wazeUrl !== undefined, d.wazeUrl ?? null]);
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'page.update', entity: 'business', entityId: c.biz.id });
    return { ok: true };
  } },

  // מיתוג: שם קצר, צבע, ערכת צבעים
  { method: 'PATCH', path: 'branding', roles: ADMINS, fn: async (c) => {
    const d = await body(c.req, z.object({ shortName: z.string().min(1).max(12).optional(), primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), theme: z.enum(['dark', 'light']).optional(), regenerateLetter: z.boolean().optional() }));
    const b = await c.q.one('UPDATE branding SET short_name=coalesce($2,short_name), primary_color=coalesce($3,primary_color), primary_auto=CASE WHEN $3 IS NULL THEN primary_auto ELSE false END, theme=coalesce($4,theme) WHERE business_id=$1 RETURNING *', [c.biz.id, d.shortName ?? null, d.primaryColor ?? null, d.theme ?? null]);
    if (!b.logo_path && (d.primaryColor || d.regenerateLetter)) await storeIcons(c.q, c.biz.id, await letterIcons(c.biz.name, b.primary_color));
    return { branding: { ...b, ...brandVars(b) } };
  } },
  // העלאת לוגו: נוצרים אייקונים וצבע מותג אוטומטית
  { method: 'POST', path: 'branding/logo', roles: ADMINS, fn: async (c) => {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get('logo');
    if (!(file instanceof Blob)) throw bad('no_file', 'לא נבחר קובץ');
    if (file.size > 5 * 1024 * 1024) throw bad('too_big', 'הקובץ גדול מ-5MB');
    const buf = Buffer.from(await file.arrayBuffer());
    let meta;
    try { meta = await sharp(buf).metadata(); } catch { throw bad('bad_image', 'הקובץ אינו תמונה'); }
    if (!meta.width || meta.width < 64) throw bad('small', 'הלוגו קטן מדי. מומלץ לפחות 512 פיקסלים');
    const clean = await sharp(buf).rotate().resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
    const cur = await c.q.one('SELECT primary_auto, primary_color FROM branding WHERE business_id=$1', [c.biz.id]);
    const auto = cur.primary_auto ? (await dominantColor(clean)) : null;
    const color = auto || cur.primary_color;
    const logo = await c.q.one("INSERT INTO assets (business_id, kind, mime, data, is_public) VALUES ($1,'logo','image/png',$2,true) RETURNING id", [c.biz.id, clean]);
    await c.q("DELETE FROM assets WHERE business_id=$1 AND kind='logo' AND id<>$2", [c.biz.id, logo.id]);
    await c.q('UPDATE branding SET logo_path=$2, primary_color=$3 WHERE business_id=$1', [c.biz.id, logo.id, color]);
    await storeIcons(c.q, c.biz.id, await iconsFromLogo(clean, color));
    const b = await c.q.one('SELECT * FROM branding WHERE business_id=$1', [c.biz.id]);
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'branding.logo', entity: 'business', entityId: c.biz.id, data: { color } });
    return { branding: { ...b, ...brandVars(b) }, detectedColor: auto, adjusted: auto && accessibleAccent(auto, b.theme) !== auto.toUpperCase(), contrast: Math.round(contrast(accessibleAccent(color, b.theme), THEME_BG[b.theme as 'dark' | 'light']) * 10) / 10 };
  } },
  { method: 'POST', path: 'photos', roles: ADMINS, fn: async (c) => {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get('photo');
    if (!(file instanceof Blob)) throw bad('no_file', 'לא נבחר קובץ');
    if (file.size > 8 * 1024 * 1024) throw bad('too_big', 'הקובץ גדול מ-8MB');
    let img: Buffer;
    try { img = await sharp(Buffer.from(await file.arrayBuffer())).rotate().resize(1400, 1400, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer(); } catch { throw bad('bad_image', 'הקובץ אינו תמונה'); }
    const a = await c.q.one("INSERT INTO assets (business_id, kind, mime, data, is_public) VALUES ($1,'photo','image/webp',$2,true) RETURNING id", [c.biz.id, img]);
    await c.q('UPDATE businesses SET photos = photos || $2::text WHERE id=$1', [c.biz.id, a.id]);
    return { id: a.id };
  } },
  { method: 'DELETE', path: 'photos/:id', roles: ADMINS, fn: async (c) => {
    await c.q('UPDATE businesses SET photos = array_remove(photos, $2) WHERE id=$1', [c.biz.id, c.p.id]);
    await c.q("DELETE FROM assets WHERE id=$1 AND kind='photo'", [c.p.id]);
    return { ok: true };
  } },

  // קבצים בכרטיס לקוח
  { method: 'POST', path: 'customers/:id/files', roles: ALL, fn: async (c) => {
    if (c.m.role === 'staff') {
      const own = await c.q.one('SELECT 1 FROM appointments a JOIN appointment_items i ON i.appointment_id=a.id WHERE a.customer_id=$1 AND i.staff_resource_id=$2 LIMIT 1', [c.p.id, c.m.staffResourceId]);
      if (!own) throw forbidden();
    }
    const form = await c.req.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File)) throw bad('no_file', 'לא נבחר קובץ');
    if (file.size > 10 * 1024 * 1024) throw bad('too_big', 'הקובץ גדול מ-10MB');
    const ok = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    if (!ok.includes(file.type)) throw bad('type', 'אפשר להעלות תמונה או PDF');
    const a = await c.q.one('INSERT INTO assets (business_id, kind, mime, data) VALUES ($1,$2,$3,$4) RETURNING id', [c.biz.id, 'customer_file', file.type, Buffer.from(await file.arrayBuffer())]);
    const f = await c.q.one('INSERT INTO customer_files (business_id, customer_id, name, asset_id) VALUES ($1,$2,$3,$4) RETURNING id, name, created_at', [c.biz.id, c.p.id, file.name.slice(0, 120), a.id]);
    return { file: f };
  } },
  { method: 'GET', path: 'files/:id', roles: ALL, raw: true, fn: async (c) => {
    const f = await c.q.one('SELECT f.name, f.customer_id, a.mime, a.data FROM customer_files f JOIN assets a ON a.id=f.asset_id WHERE f.id=$1', [c.p.id]);
    if (!f) throw bad('not_found', 'לא נמצא');
    if (c.m.role === 'staff') {
      const own = await c.q.one('SELECT 1 FROM appointments a JOIN appointment_items i ON i.appointment_id=a.id WHERE a.customer_id=$1 AND i.staff_resource_id=$2 LIMIT 1', [f.customer_id, c.m.staffResourceId]);
      if (!own) throw forbidden();
    }
    return new Response(f.data, { headers: { 'Content-Type': f.mime, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'Cache-Control': 'private, no-store' } });
  } },

  // מספר הוואטסאפ של העסק (Meta Embedded Signup) ומצב החיבור
  { method: 'POST', path: 'whatsapp', roles: ['owner'], fn: async (c) => {
    const d = await body(c.req, z.object({ phone: z.string(), phoneNumberId: z.string().max(40).optional() }));
    const phone = normalizePhone(d.phone);
    if (!phone) throw bad('invalid_phone', 'מספר טלפון לא תקין');
    // בעל העסק רק מבקש. החיבור עצמו (status=connected) נעשה ע"י צוות dlx אחרי אימות מול Meta, בלוח הניהול,
    // כי מי שמחזיק phone_number_id מקבל את ההודעות הנכנסות של המספר ושולח בשמו.
    const s = { ...(c.biz.settings || {}), waPhoneNumberId: null, waPhoneNumberIdRequested: d.phoneNumberId || null };
    await c.q("UPDATE businesses SET whatsapp_phone=$2, whatsapp_status='pending', settings=$3 WHERE id=$1", [c.biz.id, phone, s]);
    await audit(c.q, { businessId: c.biz.id, actorKind: c.actor.kind, actorId: c.actor.id, action: 'whatsapp.request', entity: 'business', entityId: c.biz.id });
    return { status: 'pending' };
  } },
];
