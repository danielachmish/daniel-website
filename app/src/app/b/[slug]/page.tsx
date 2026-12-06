import { pageData } from '@/server/public';
import { Booking } from '@/components/booking';
import { Aura, ToastProvider } from '@/components/ui';

export const dynamic = 'force-dynamic';
export default async function BizPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const d = await pageData(slug);
  return (
    <main className="page"><Aura tone="brand" light={d.brand.theme === 'light'} />
      <div style={{ position: 'relative' }}><ToastProvider><Booking d={JSON.parse(JSON.stringify(d))} /></ToastProvider></div>
      <p className="hint" style={{ textAlign: 'center', marginTop: 48, position: 'relative' }}>מופעל על ידי ביומן</p>
    </main>
  );
}
