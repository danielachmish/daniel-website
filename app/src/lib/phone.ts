/** מנרמל מספר טלפון לפורמט בינלאומי (+972...). מחזיר null אם לא תקין. */
export function normalizePhone(input: string | null | undefined): string | null {
  if (!input) return null;
  let s = String(input).replace(/[^\d+]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (s.startsWith('+')) {
    return /^\+\d{8,15}$/.test(s) ? s : null;
  }
  if (s.startsWith('972')) s = '+' + s;
  else if (s.startsWith('0')) s = '+972' + s.slice(1);
  else if (/^5\d{8}$/.test(s)) s = '+972' + s;
  else return null;
  return /^\+972\d{8,9}$/.test(s) ? s : null;
}
/** תצוגה מקומית: 050-123-4567 */
export function displayPhone(e164: string) {
  if (!e164?.startsWith('+972')) return e164;
  const local = '0' + e164.slice(4);
  return local.length === 10 ? `${local.slice(0, 3)}-${local.slice(3, 6)}-${local.slice(6)}` : local;
}
