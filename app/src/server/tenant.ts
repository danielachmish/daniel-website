import type { NextRequest } from 'next/server';
import { withBusiness, type Q } from '@/lib/db';
import { requireMember, type Member, type Role } from './auth';
import { getBusiness, type Biz, type Actor } from './booking';

export type Ctx = { m: Member; q: Q; biz: Biz; actor: Actor };

/** מריץ פעולה בהקשר של עסק, אחרי בדיקת חברות ותפקיד */
export async function inBusiness<T>(req: NextRequest, businessId: string, roles: Role[] | undefined, fn: (c: Ctx) => Promise<T>): Promise<T> {
  const m = await requireMember(req, businessId, roles);
  return withBusiness(businessId, async (q) => {
    const biz = await getBusiness(q, businessId);
    return fn({ m, q, biz, actor: { kind: m.support ? 'system' : 'user', id: m.support ? 'support:' + m.userId : m.userId } });
  });
}

export const ALL: Role[] = ['owner', 'manager', 'reception', 'staff'];
export const ADMINS: Role[] = ['owner', 'manager'];
export const FRONT: Role[] = ['owner', 'manager', 'reception'];
export const isStaffOnly = (m: Member) => m.role === 'staff';
