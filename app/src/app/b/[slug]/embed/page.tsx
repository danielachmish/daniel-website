// הטמעה באתר של העסק (iframe). מותר להטמעה רק בנתיב הזה (CSP)
import { pageData } from '@/server/public';
import { Booking } from '@/components/booking';

export const dynamic = 'force-dynamic';
export default async function Embed({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const d = await pageData(slug);
  return <main className="page" style={{ paddingTop: 12 }}><Booking d={JSON.parse(JSON.stringify(d))} embed /></main>;
}
