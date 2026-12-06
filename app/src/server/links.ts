import { hmac, safeEqual } from '@/lib/crypto';
const sig = (s: string) => hmac('link:' + s).slice(0, 22);
export const signLink = sig;
export const checkLink = (s: string, given: string | null | undefined) => !!given && safeEqual(sig(s), given);
/** קישור אישי לניהול תור (בלי התחברות): שינוי, ביטול, אישור הגעה */
export const manageLink = (appointmentId: string) => `${process.env.APP_URL}/m/${appointmentId}?s=${sig('appt:' + appointmentId)}`;
export const checkManage = (appointmentId: string, s: string | null | undefined) => checkLink('appt:' + appointmentId, s);
export const offerLink = (token: string) => `${process.env.APP_URL}/o/${token}`;
export const bookLink = (slug: string) => `${process.env.APP_URL}/b/${slug}`;
