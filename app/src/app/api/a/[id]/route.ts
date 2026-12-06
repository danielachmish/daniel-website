// קבצים ציבוריים (לוגו, אייקונים, תמונות העסק). קבצי לקוח לא נגישים כאן
import { withSystem } from '@/lib/db';
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response('not found', { status: 404 });
  const a = await withSystem((q) => q.one('SELECT mime, data FROM assets WHERE id=$1 AND is_public', [id]));
  if (!a) return new Response('not found', { status: 404 });
  return new Response(new Uint8Array(a.data), { headers: { 'content-type': a.mime, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' } });
}
