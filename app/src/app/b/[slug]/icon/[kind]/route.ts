import { withSystem, withBusiness } from '@/lib/db';
import { ensureIcons } from '@/server/branding';

export async function GET(_req: Request, ctx: { params: Promise<{ slug: string; kind: string }> }) {
  const { slug, kind } = await ctx.params;
  const KEY: Record<string, string> = { '192': 'icon-192', '512': 'icon-512', maskable: 'maskable-512', apple: 'apple-180' };
  if (!KEY[kind]) return new Response('not found', { status: 404 });
  const b = await withSystem((q) => q.one("SELECT id FROM businesses WHERE slug=$1 AND status='active'", [slug]));
  if (!b) return new Response('not found', { status: 404 });
  const a = await withBusiness(b.id, async (q) => {
    await ensureIcons(q, b.id);
    const br = await q.one('SELECT icons FROM branding WHERE business_id=$1', [b.id]);
    const id = br?.icons?.[KEY[kind]];
    return id ? q.one('SELECT mime, data FROM assets WHERE id=$1', [id]) : null;
  });
  if (!a) return new Response('not found', { status: 404 });
  return new Response(new Uint8Array(a.data), { headers: { 'content-type': a.mime, 'cache-control': 'public, max-age=86400' } });
}
