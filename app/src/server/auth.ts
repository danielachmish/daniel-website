// כניסה עם קוד חד-פעמי לטלפון (בלי סיסמה). אותו מנגנון לבעלי עסקים, לצוות וללקוחות.
import { cookies } from 'next/headers';
import { withGlobal, withSystem, type Q } from '@/lib/db';
import { otpCode, randomToken, sha256, safeEqual } from '@/lib/crypto';
import { normalizePhone } from '@/lib/phone';
import { deliver } from './providers/messaging';
import { bad, forbidden, unauthorized, HttpError } from './http';

export const USER_COOKIE = 'bym_s';
export const CUSTOMER_COOKIE = 'bym_c';
const OTP_TTL_MIN = 10;
const MAX_FAILURES = 5;
const LOCK_MIN = 15;

/** פיילוט באוויר לפני שחובר ספק SMS: הקוד מוצג במסך רק למספרים שברשימה (PILOT_SHOW_CODE_PHONES).
 *  נכבה מעצמו ברגע שמחברים ספק SMS אמיתי. */
function pilotScreenCode(phone: string) {
  if ((process.env.SMS_PROVIDER || 'mock') !== 'mock') return false;
  const list = (process.env.PILOT_SHOW_CODE_PHONES || '').split(',').map((x) => normalizePhone(x.trim())).filter(Boolean);
  return list.includes(phone);
}

export async function requestOtp(rawPhone: string): Promise<{ phone: string; devCode?: string }> {
  const phone = normalizePhone(rawPhone);
  if (!phone) throw bad('invalid_phone', 'מספר הטלפון לא תקין');
  const code = otpCode();
  await withGlobal(async (q) => {
    const lock = await q.one('SELECT locked_until FROM login_locks WHERE phone=$1', [phone]);
    if (lock?.locked_until && new Date(lock.locked_until) > new Date()) throw new HttpError(423, 'locked', 'יותר מדי ניסיונות. נסו שוב בעוד רבע שעה');
    const recent = await q.one<{ n: number }>("SELECT count(*)::int n FROM otp_codes WHERE phone=$1 AND created_at > now() - interval '1 hour'", [phone]);
    if ((recent?.n || 0) >= 5) throw new HttpError(429, 'rate_limited', 'נשלחו יותר מדי קודים. נסו שוב בעוד שעה');
    await q("UPDATE otp_codes SET consumed_at=now() WHERE phone=$1 AND consumed_at IS NULL", [phone]);
    await q(`INSERT INTO otp_codes (phone, code_hash, expires_at) VALUES ($1,$2, now() + interval '${OTP_TTL_MIN} minutes')`, [phone, sha256(phone + ':' + code)]);
  });
  // הקוד נשלח ב-SMS (וואטסאפ דורש תבנית אימות מאושרת; יתווסף אחרי אישור Meta)
  await deliver({ channel: 'sms', to: phone, body: `הקוד שלך לביומן: ${code}\nתקף ל-${OTP_TTL_MIN} דקות. לא לשתף.` });
  // סביבת פיתוח בלבד (לא בייצור): הקוד חוזר בתשובה כדי לבדוק בלי SMS
  const echo = (process.env.NODE_ENV !== 'production' && process.env.OTP_DEV_ECHO === '1') || pilotScreenCode(phone);
  return echo ? { phone, devCode: code } : { phone };
}

export async function verifyOtp(rawPhone: string, code: string): Promise<string> {
  const phone = normalizePhone(rawPhone);
  if (!phone || !/^\d{6}$/.test(code)) throw bad('invalid_code', 'הקוד שגוי');
  return withGlobal(async (q) => {
    const lock = await q.one('SELECT failures, locked_until FROM login_locks WHERE phone=$1 FOR UPDATE', [phone]);
    if (lock?.locked_until && new Date(lock.locked_until) > new Date()) throw new HttpError(423, 'locked', 'החשבון נעול לרבע שעה אחרי 5 ניסיונות שגויים');
    const row = await q.one('SELECT id, code_hash, attempts FROM otp_codes WHERE phone=$1 AND consumed_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1 FOR UPDATE', [phone]);
    const ok = row && safeEqual(row.code_hash, sha256(phone + ':' + code));
    if (!ok) {
      const failures = (lock?.failures || 0) + 1;
      await q(`INSERT INTO login_locks (phone, failures, locked_until) VALUES ($1,$2,$3)
               ON CONFLICT (phone) DO UPDATE SET failures=$2, locked_until=$3`, [phone, failures >= MAX_FAILURES ? 0 : failures, failures >= MAX_FAILURES ? new Date(Date.now() + LOCK_MIN * 60000) : null]);
      if (row) await q('UPDATE otp_codes SET attempts=attempts+1 WHERE id=$1', [row.id]);
      // ה-commit צריך לקרות גם בכישלון, לכן זורקים אחרי שמירת המונה דרך החזרה מיוחדת
      return '__fail__' + (failures >= MAX_FAILURES ? 'locked' : '');
    }
    await q('UPDATE otp_codes SET consumed_at=now() WHERE id=$1', [row.id]);
    await q('DELETE FROM login_locks WHERE phone=$1', [phone]);
    return phone;
  }).then((r) => {
    if (r === '__fail__locked') throw new HttpError(423, 'locked', 'החשבון נעול לרבע שעה אחרי 5 ניסיונות שגויים');
    if (r.startsWith('__fail__')) throw bad('invalid_code', 'הקוד שגוי');
    return r;
  });
}

export async function createSession(kind: 'user' | 'customer', phone: string): Promise<string> {
  const token = randomToken();
  await withGlobal(async (q) => {
    let userId: string | null = null;
    if (kind === 'user') {
      const u = await q.one('INSERT INTO users (phone) VALUES ($1) ON CONFLICT (phone) DO UPDATE SET phone=EXCLUDED.phone RETURNING id', [phone]);
      userId = u.id;
    }
    await q(`INSERT INTO sessions (token_hash, kind, user_id, phone, expires_at) VALUES ($1,$2,$3,$4, now() + interval '${kind === 'user' ? 30 : 90} days')`, [sha256(token), kind, userId, phone]);
  });
  return token;
}

export function sessionCookie(kind: 'user' | 'customer', token: string) {
  return { name: kind === 'user' ? USER_COOKIE : CUSTOMER_COOKIE, value: token, httpOnly: true, sameSite: 'lax' as const, secure: (process.env.APP_URL || '').startsWith('https'), path: '/', maxAge: (kind === 'user' ? 30 : 90) * 86400 };
}

export type UserSession = { userId: string; phone: string; name: string | null; isAdmin: boolean };

async function tokenFrom(name: string, headerToken?: string | null, req?: { headers: Headers }) {
  if (headerToken) return headerToken;
  const raw = req?.headers.get('cookie');
  if (raw) for (const part of raw.split(';')) { const [k, ...v] = part.trim().split('='); if (k === name) return decodeURIComponent(v.join('=')); }
  if (req) return undefined;
  try { return (await cookies()).get(name)?.value; } catch { return undefined; }
}

export async function getUser(req?: { headers: Headers }): Promise<UserSession | null> {
  const auth = req?.headers.get('authorization');
  const token = await tokenFrom(USER_COOKIE, auth?.startsWith('Bearer ') ? auth.slice(7) : null, req);
  if (!token) return null;
  return withGlobal(async (q) => {
    const r = await q.one(`SELECT u.id, u.phone, u.name, u.is_platform_admin FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=$1 AND s.kind='user' AND s.expires_at > now()`, [sha256(token)]);
    return r ? { userId: r.id, phone: r.phone, name: r.name, isAdmin: r.is_platform_admin } : null;
  });
}

export async function getCustomerPhone(req?: { headers: Headers }): Promise<string | null> {
  const h = req?.headers.get('x-customer-token');
  const token = await tokenFrom(CUSTOMER_COOKIE, h, req);
  if (!token) return null;
  return withGlobal(async (q) => (await q.one("SELECT phone FROM sessions WHERE token_hash=$1 AND kind='customer' AND expires_at > now()", [sha256(token)]))?.phone ?? null);
}

export async function logout(kind: 'user' | 'customer', token?: string) {
  if (token) await withGlobal((q) => q('DELETE FROM sessions WHERE token_hash=$1', [sha256(token)]));
}

export type Role = 'owner' | 'manager' | 'reception' | 'staff';
export type Member = UserSession & { businessId: string; membershipId: string; role: Role; canSelfBook: boolean; staffResourceId: string | null; support?: boolean };

/** מחזיר את בעל התפקיד בעסק, או זורק. support=true לצוות שלנו עם גישה זמנית שאושרה. */
export async function requireMember(req: { headers: Headers }, businessId: string, roles?: Role[]): Promise<Member> {
  const u = await getUser(req);
  if (!u) throw unauthorized();
  if (!/^[0-9a-f-]{36}$/i.test(businessId)) throw forbidden();
  const m = await withSystem(async (q) => {
    const r = await q.one(`SELECT m.id, m.role, m.can_self_book, r.id AS staff_resource_id FROM memberships m
      LEFT JOIN resources r ON r.membership_id=m.id AND r.kind='staff' AND r.active
      WHERE m.business_id=$1 AND m.user_id=$2 AND m.active`, [businessId, u.userId]);
    if (r) return r;
    if (u.isAdmin) {
      const g = await q.one('SELECT id FROM support_access_grants WHERE business_id=$1 AND expires_at > now() AND revoked_at IS NULL', [businessId]);
      if (g) return { id: null, role: 'manager', can_self_book: true, staff_resource_id: null, support: true };
    }
    return null;
  });
  if (!m) throw forbidden();
  if (roles && !roles.includes(m.role)) throw forbidden();
  return { ...u, businessId, membershipId: m.id, role: m.role, canSelfBook: m.can_self_book, staffResourceId: m.staff_resource_id, support: !!m.support };
}

export type { Q };
