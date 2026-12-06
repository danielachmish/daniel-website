// מיתוג לכל עסק: אייקונים מהלוגו, צבע מתוך הלוגו עם שמירה על ניגודיות, ואייקון זמני מהאות הראשונה.
import sharp from 'sharp';
import { join } from 'node:path';
import type { Q } from '@/lib/db';

// ---- צבע ונגישות ----
export function hexToRgb(h: string): [number, number, number] {
  const s = h.replace('#', '');
  const n = parseInt(s.length === 3 ? s.split('').map((c) => c + c).join('') : s, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgbToHex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase();
function lum([r, g, b]: number[]) {
  const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
export function contrast(a: string, b: string) {
  const la = lum(hexToRgb(a)), lb = lum(hexToRgb(b));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
function rgbToHsl([r, g, b]: number[]): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0; const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  return [h, s, l];
}
function hslToHex(h: number, s: number, l: number) {
  const f = (n: number) => { const k = (n + h * 12) % 12; const a = s * Math.min(l, 1 - l); return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
  return rgbToHex(f(0), f(8), f(4));
}
export const THEME_BG = { dark: '#0B0B0C', light: '#F7F3EC' };

/** מתאים את צבע המותג כך שיהיה קריא על הרקע (WCAG AA 4.5:1), תוך שמירה על הגוון */
export function accessibleAccent(hex: string, theme: 'dark' | 'light'): string {
  const bg = THEME_BG[theme];
  if (contrast(hex, bg) >= 4.5) return hex.toUpperCase();
  const [h, s, l] = rgbToHsl(hexToRgb(hex));
  for (let i = 1; i <= 100; i++) {
    const nl = theme === 'dark' ? Math.min(1, l + i * 0.01) : Math.max(0, l - i * 0.01);
    const c = hslToHex(h, s, nl);
    if (contrast(c, bg) >= 4.5) return c;
  }
  return theme === 'dark' ? '#F4EFE6' : '#1A1816';
}
/** צבע טקסט על כפתור בצבע המותג */
export const inkOn = (hex: string) => (contrast(hex, '#0B0B0C') >= contrast(hex, '#FFFFFF') ? '#0B0B0C' : '#FFFFFF');

/** הצבע הבולט בלוגו: הנפוץ מבין הצבעים הרוויים, בלי לבן/שחור/שקוף */
export async function dominantColor(buf: Buffer): Promise<string | null> {
  const { data, info } = await sharp(buf).resize(48, 48, { fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const buckets = new Map<string, { n: number; r: number; g: number; b: number; sat: number }>();
  for (let i = 0; i < data.length; i += info.channels) {
    const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
    if (a < 128) continue;
    const [, s, l] = rgbToHsl([r, g, b]);
    if (l > 0.93 || l < 0.08 || s < 0.18) continue;
    const k = `${r >> 4},${g >> 4},${b >> 4}`;
    const e = buckets.get(k) || { n: 0, r: 0, g: 0, b: 0, sat: s };
    e.n++; e.r += r; e.g += g; e.b += b;
    buckets.set(k, e);
  }
  let best: any = null;
  for (const e of buckets.values()) { const score = e.n * (0.5 + e.sat); if (!best || score > best.score) best = { ...e, score }; }
  return best ? rgbToHex(best.r / best.n, best.g / best.n, best.b / best.n) : null;
}

// ---- אייקונים ----
const SIZES = { 'icon-192': 192, 'icon-512': 512, 'maskable-512': 512, 'apple-180': 180 } as const;

async function hasTransparency(buf: Buffer) {
  const s = await sharp(buf).stats();
  return !s.isOpaque;
}

export async function iconsFromLogo(buf: Buffer, bg: string): Promise<Record<string, Buffer>> {
  const meta = await sharp(buf).metadata();
  const wide = (meta.width || 1) / (meta.height || 1);
  const square = wide > 0.9 && wide < 1.1 && !(await hasTransparency(buf));
  const out: Record<string, Buffer> = {};
  for (const [k, size] of Object.entries(SIZES)) {
    if (square && k !== 'maskable-512') {
      out[k] = await sharp(buf).resize(size, size, { fit: 'cover' }).png().toBuffer();
      continue;
    }
    // לוגו רחב או שקוף: על רקע בצבע העסק, עם שוליים (גדולים יותר ל-maskable)
    const pad = k === 'maskable-512' ? 0.2 : 0.12;
    const inner = Math.round(size * (1 - pad * 2));
    const logo = await sharp(buf).resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    out[k] = await sharp({ create: { width: size, height: size, channels: 4, background: bg } }).composite([{ input: logo, gravity: 'center' }]).png().toBuffer();
  }
  return out;
}

/** אייקון זמני: האות הראשונה של שם העסק, על צבע המותג */
export async function letterIcons(name: string, color: string): Promise<Record<string, Buffer>> {
  const letter = (name.trim().match(/[\p{L}\p{N}]/u)?.[0] || 'ב').toUpperCase();
  const ink = inkOn(color);
  const fontfile = join(process.cwd(), 'fonts', 'rubik-hebrew-400-normal.woff');
  const out: Record<string, Buffer> = {};
  for (const [k, size] of Object.entries(SIZES)) {
    const glyph = Math.round(size * (k === 'maskable-512' ? 0.42 : 0.56));
    const t = await sharp({ text: { text: `<span foreground="${ink}">${letter.replace(/[<>&]/g, '')}</span>`, font: 'Rubik', fontfile, rgba: true, width: glyph, height: glyph } }).png().toBuffer();
    out[k] = await sharp({ create: { width: size, height: size, channels: 4, background: color } }).composite([{ input: t, gravity: 'center' }]).png().toBuffer();
  }
  return out;
}

export async function storeIcons(q: Q, businessId: string, icons: Record<string, Buffer>) {
  const ids: Record<string, string> = {};
  await q("DELETE FROM assets WHERE business_id=$1 AND kind LIKE 'icon:%'", [businessId]);
  for (const [k, buf] of Object.entries(icons)) {
    const a = await q.one("INSERT INTO assets (business_id, kind, mime, data, is_public) VALUES ($1,$2,'image/png',$3,true) RETURNING id", [businessId, 'icon:' + k, buf]);
    ids[k] = a.id;
  }
  await q('UPDATE branding SET icons=$2, icon_version=icon_version+1 WHERE business_id=$1', [businessId, JSON.stringify(ids)]);
  return ids;
}

export async function ensureIcons(q: Q, businessId: string) {
  const b = await q.one('SELECT b.*, biz.name FROM branding b JOIN businesses biz ON biz.id=b.business_id WHERE b.business_id=$1', [businessId]);
  if (b && Object.keys(b.icons || {}).length === 0) await storeIcons(q, businessId, await letterIcons(b.name, b.primary_color));
}

export function brandVars(b: { primary_color: string; theme: 'dark' | 'light' }) {
  const accent = accessibleAccent(b.primary_color, b.theme);
  return { accent, ink: inkOn(accent), bg: THEME_BG[b.theme], raw: b.primary_color };
}
