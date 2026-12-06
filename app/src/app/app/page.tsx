'use client';
import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useData, Skeleton, Aura, api } from '@/components/ui';

const ROLE: Record<string, string> = { owner: 'בעלים', manager: 'מנהל/ת', reception: 'קבלה', staff: 'צוות' };
export default function Pick() {
  const me = useData('/api/auth/me');
  const r = useRouter();
  useEffect(() => {
    if (me.error?.status === 401) r.replace('/login?next=/app');
    if (me.data?.businesses?.length === 1) r.replace(`/app/${me.data.businesses[0].id}`);
  }, [me.data, me.error]); // eslint-disable-line
  return (
    <main className="page"><Aura />
      <div style={{ position: 'relative' }}>
        <h1>העסקים שלי</h1>
        {me.loading || me.data?.businesses?.length === 1 ? <Skeleton /> : (
          <>
            <div className="list mt24">{(me.data?.businesses || []).map((b: any) => <Link key={b.id} className="item" href={`/app/${b.id}`}><div className="w"><span>{b.name}</span><small>{ROLE[b.role]}</small></div><span className="mu">←</span></Link>)}</div>
            {me.data?.businesses?.length === 0 && <p className="empty">עוד אין לך עסק במערכת.</p>}
            <Link className="btn accent block mt24" href="/start">פתיחת עסק חדש</Link>
            {me.data?.user?.isAdmin && <Link className="btn block mt8" href="/admin">ניהול מערכת</Link>}
            <button className="link mt24" onClick={async () => { await api('/api/auth/logout', { method: 'POST' }).catch(() => {}); r.replace('/'); }}>התנתקות</button>
          </>
        )}
      </div>
    </main>
  );
}
