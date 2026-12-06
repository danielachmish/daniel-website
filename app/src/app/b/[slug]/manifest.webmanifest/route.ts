// מניפסט PWA לכל עסק: שם העסק, האייקון שלו, הצבעים שלו. scope = /b/slug/ כך שכל עסק מותקן כאפליקציה נפרדת
import { withSystem, withBusiness } from '@/lib/db';
import { brandVars, ensureIcons } from '@/server/branding';

export async function GET(_req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const b = await withSystem((q) => q.one("SELECT id, name, slug, about FROM businesses WHERE slug=$1 AND status='active'", [slug]));
  if (!b) return new Response('not found', { status: 404 });
  const br = await withBusiness(b.id, async (q) => { await ensureIcons(q, b.id); return q.one('SELECT * FROM branding WHERE business_id=$1', [b.id]); });
  const v = brandVars({ primary_color: br.primary_color, theme: br.theme });
  const icon = (k: string) => `/b/${slug}/icon/${k}?v=${br.icon_version}`;
  const m = {
    id: `/b/${slug}/`, name: b.name, short_name: br.short_name || b.name.slice(0, 12), description: b.about || `קביעת תורים ב${b.name}`,
    lang: 'he', dir: 'rtl', start_url: `/b/${slug}/?source=pwa`, scope: `/b/${slug}/`, display: 'standalone', orientation: 'portrait',
    background_color: v.bg, theme_color: v.bg,
    icons: [
      { src: icon('192'), sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: icon('512'), sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: icon('maskable'), sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [{ name: 'קביעת תור', url: `/b/${slug}/?book=1` }, { name: 'התורים שלי', url: `/b/${slug}/me` }],
  };
  return new Response(JSON.stringify(m), { headers: { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}
export const dynamic = 'force-dynamic';
