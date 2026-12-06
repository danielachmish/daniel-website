// מטריצת הרשאות מלאה: כל נתיב × כל תפקיד × זר מעסק אחר. נגזר אוטומטית מטבלת הנתיבים, כך שנתיב חדש נבדק בלי לגעת בקובץ.
import { describe, it, expect, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';
import { withBusiness, withSystem } from '@/lib/db';
import { createSession, type Role } from '@/server/auth';
import { resetDb, makeBusiness } from './helpers';
import { ALL_ROUTES } from '@/server/api';
import * as B from '@/app/api/b/[bid]/[...path]/route';

const H = 'http://localhost:3000';
const ROLES: Role[] = ['owner', 'manager', 'reception', 'staff'];
const ZERO = '00000000-0000-4000-8000-000000000000';
let A: any, Bz: any;
const tok: Record<string, string> = {};

async function call(who: string | null, method: string, bid: string, path: string) {
  const headers: Record<string, string> = { origin: H };
  if (who) headers.cookie = `bym_s=${tok[who]}`;
  const hasBody = method !== 'GET' && method !== 'DELETE';
  if (hasBody) headers['content-type'] = 'application/json';
  const r = new NextRequest(`${H}/api/b/${bid}/${path}`, { method, headers, body: hasBody ? '{}' : undefined });
  const res: Response = await (B as any)[method](r, { params: Promise.resolve({ bid, path: path.split('/') }) });
  return res.status;
}
async function member(bizId: string, phone: string, role: string, resourceId?: string) {
  const t = await createSession('user', phone);
  const u = await withSystem((q) => q.one('SELECT id FROM users WHERE phone=$1', [phone]));
  await withBusiness(bizId, async (q) => {
    const m = await q.one('INSERT INTO memberships (business_id, user_id, role, display_name) VALUES ($1,$2,$3,$4) RETURNING id', [bizId, u.id, role, role]);
    if (resourceId) await q('UPDATE resources SET membership_id=$2 WHERE id=$1', [resourceId, m.id]);
  });
  return t;
}

beforeAll(async () => {
  await resetDb();
  A = await makeBusiness({ name: 'מטריצה א', staff: ['דנה'] });
  Bz = await makeBusiness({ name: 'מטריצה ב' });
  for (const [i, r] of ROLES.entries()) tok[r] = await member(A.biz.id, `+97254200000${i}`, r, r === 'staff' ? A.staff[0].id : undefined);
  tok.foreign = await member(Bz.biz.id, '+972542000009', 'owner');
  tok.left = await member(A.biz.id, '+972542000008', 'manager');
  await withBusiness(A.biz.id, (q) => q("UPDATE memberships SET active=false WHERE role='manager' AND display_name='manager' AND user_id=(SELECT id FROM users WHERE phone='+972542000008')"));
});

const routes = ALL_ROUTES.map((r) => ({ ...r, concrete: r.path.replace(/:(\w+)/g, ZERO) }));

describe('מטריצת הרשאות', () => {
  it('יש נתיבים לבדוק', () => expect(routes.length).toBeGreaterThan(40));

  it('תפקיד שלא מורשה מקבל 403 בכל נתיב ובכל שיטה', async () => {
    const leaks: string[] = [];
    for (const r of routes) for (const role of ROLES) {
      if (r.roles.includes(role)) continue;
      const s = await call(role, r.method, A.biz.id, r.concrete);
      if (s !== 403) leaks.push(`${role} ${r.method} ${r.path} → ${s}`);
    }
    expect(leaks).toEqual([]);
  });

  it('תפקיד מורשה לא נחסם (GET)', async () => {
    const bad: string[] = [];
    for (const r of routes.filter((x) => x.method === 'GET')) for (const role of r.roles) {
      const s = await call(role, 'GET', A.biz.id, r.concrete);
      // איש צוות על רשומה שאינה שלו (וגם רשומה שלא קיימת) מקבל 403 בכוונה: לא מגלה אם היא קיימת
      if (role === 'staff' && s === 403 && /:id/.test(r.path) && /^(appointments|customers)\//.test(r.path)) continue;
      if (s === 401 || s === 403 || s >= 500) bad.push(`${role} GET ${r.path} → ${s}`);
    }
    expect(bad).toEqual([]);
  });

  it('בעל עסק אחר: 403 בכל נתיב', async () => {
    const leaks: string[] = [];
    for (const r of routes) { const s = await call('foreign', r.method, A.biz.id, r.concrete); if (s !== 403) leaks.push(`${r.method} ${r.path} → ${s}`); }
    expect(leaks).toEqual([]);
  });

  it('בלי התחברות: 401 בכל נתיב', async () => {
    const leaks: string[] = [];
    for (const r of routes) { const s = await call(null, r.method, A.biz.id, r.concrete); if (s !== 401) leaks.push(`${r.method} ${r.path} → ${s}`); }
    expect(leaks).toEqual([]);
  });

  it('חבר צוות שהוסר: 403 בכל נתיב', async () => {
    const leaks: string[] = [];
    for (const r of routes) { const s = await call('left', r.method, A.biz.id, r.concrete); if (s !== 403) leaks.push(`${r.method} ${r.path} → ${s}`); }
    expect(leaks).toEqual([]);
  });

  it('בלי Origin תקין: שינוי נחסם (CSRF)', async () => {
    const r = routes.find((x) => x.method !== 'GET' && x.roles.includes('owner'))!;
    const req = new NextRequest(`${H}/api/b/${A.biz.id}/${r.concrete}`, { method: r.method, headers: { cookie: `bym_s=${tok.owner}`, origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' });
    const res: Response = await (B as any)[r.method](req, { params: Promise.resolve({ bid: A.biz.id, path: r.concrete.split('/') }) });
    expect(res.status).toBe(403);
  });
});

describe('הפניות בין עסקים', () => {
  it('אי אפשר לקשר רשומה לשורה של עסק אחר, גם מקוד שעוקף בדיקות', async () => {
    const foreignSvc = Bz.svc.id;
    // נתיב ה-API
    const headers = { origin: H, cookie: `bym_s=${tok.owner}`, 'content-type': 'application/json' };
    const r = new NextRequest(`${H}/api/b/${A.biz.id}/waitlist`, { method: 'POST', headers, body: JSON.stringify({ customerId: A.cust.id, serviceId: foreignSvc, day: '2099-01-01' }) });
    const res: Response = await (B as any).POST(r, { params: Promise.resolve({ bid: A.biz.id, path: ['waitlist'] }) });
    expect([res.status, await res.text()]).toEqual([400, expect.anything()]);
    // ישירות במסד (הטריגר), גם בהקשר מערכת
    await expect(withSystem((q) => q('INSERT INTO waitlist_entries (business_id, customer_id, service_id, day) VALUES ($1,$2,$3,$4)', [A.biz.id, A.cust.id, foreignSvc, '2099-01-01']))).rejects.toThrow(/cross-business/);
    await expect(withBusiness(A.biz.id, (q) => q('UPDATE customers SET merged_into=$1 WHERE id=$2', [Bz.cust.id, A.cust.id]))).rejects.toThrow(/cross-business/);
    await expect(withBusiness(A.biz.id, (q) => q('INSERT INTO service_performers (business_id, service_id, resource_id) VALUES ($1,$2,$3)', [A.biz.id, A.svc.id, Bz.staff[0].id]))).rejects.toThrow(/cross-business/);
  });
});
