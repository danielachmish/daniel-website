import type { NextRequest } from 'next/server';
import type { Role } from '../auth';
import { inBusiness, type Ctx } from '../tenant';
import { notFound } from '../http';

export type Handler = (c: Ctx & { req: NextRequest; p: Record<string, string>; url: URL }) => Promise<unknown>;
export type RouteDef = { method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; path: string; roles: Role[]; fn: Handler; raw?: boolean };

export function compile(routes: RouteDef[]) {
  return routes.map((r) => {
    const keys: string[] = [];
    const re = new RegExp('^' + r.path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    return { ...r, re, keys };
  });
}

export async function dispatch(table: ReturnType<typeof compile>, req: NextRequest, businessId: string, path: string) {
  for (const r of table) {
    if (r.method !== req.method) continue;
    const m = path.match(r.re);
    if (!m) continue;
    const p: Record<string, string> = {};
    r.keys.forEach((k, i) => (p[k] = decodeURIComponent(m[i + 1])));
    return inBusiness(req, businessId, r.roles, (c) => r.fn({ ...c, req, p, url: req.nextUrl }));
  }
  throw notFound('נתיב לא קיים');
}
