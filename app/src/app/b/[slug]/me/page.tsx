'use client';
import { use } from 'react';
import Link from 'next/link';
import { useData, Skeleton, ErrorLine, Aura } from '@/components/ui';
import { PhoneOtp } from '@/components/otp';

const ST: Record<string, string> = { booked: 'נקבע', confirmed: 'אישרת הגעה', pending_approval: 'ממתין לאישור', pending_deposit: 'ממתין למקדמה', arrived: 'הגעת' };
export default function Me({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const me = useData(`/api/public/${slug}/me`);
  return (
    <main className="page"><Aura tone="brand" />
      <div style={{ position: 'relative' }}>
        <Link className="link" href={`/b/${slug}`}>→ לדף העסק</Link>
        <h1 className="mt8">התורים שלי</h1>
        {me.loading ? <Skeleton /> : me.error ? <ErrorLine error={me.error} onRetry={me.reload} /> : !me.data.loggedIn ? (
          <div className="mt24"><PhoneOtp kind="customer" onDone={() => me.reload()} /></div>
        ) : (
          <>
            {me.data.upcoming.length === 0 ? <div className="empty">אין תורים קרובים.<div className="mt16"><Link className="btn accent" href={`/b/${slug}?book=1`}>קביעת תור</Link></div></div> : (
              <div className="list mt16">{me.data.upcoming.map((a: any) => (
                <a key={a.id} className="item" href={a.manage}><div className="w"><span>{a.when}</span><small>{a.services} · {ST[a.status] || a.status}</small></div><span className="mu">ניהול ←</span></a>
              ))}</div>
            )}
            {me.data.past.length > 0 && (<>
              <h2 className="mt40">היו לאחרונה</h2>
              <div className="list mt8">{me.data.past.map((a: any) => (
                <div key={a.id} className="item"><div className="w"><span>{a.services}</span><small>{a.when}</small></div><Link className="btn sm" href={`/b/${slug}?book=1`}>שוב</Link></div>
              ))}</div>
            </>)}
          </>
        )}
      </div>
    </main>
  );
}
