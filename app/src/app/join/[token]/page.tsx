'use client';
import { use, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Aura, useData, api, Skeleton, ErrorLine } from '@/components/ui';
import { PhoneOtp } from '@/components/otp';

const ROLE: Record<string, string> = { owner: 'בעלים', manager: 'מנהל/ת', reception: 'קבלה', staff: 'צוות' };
export default function Join({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const inv = useData(`/api/join/${token}`);
  const me = useData('/api/auth/me');
  const r = useRouter();
  const [err, setErr] = useState<string | null>(null);
  async function accept() {
    setErr(null);
    try { const x = await api(`/api/join/${token}`, { method: 'POST' }); r.replace(`/app/${x.businessId}`); } catch (e: any) { setErr(e.message); }
  }
  return (
    <main className="page"><Aura />
      <div style={{ position: 'relative' }}>
        {inv.loading ? <Skeleton /> : inv.error ? <ErrorLine error={inv.error} /> : (
          <>
            <p className="mu">הוזמנת להצטרף</p>
            <h1 className="mt8">{inv.data.business}</h1>
            <p className="mu mt8">בתור {ROLE[inv.data.role]} · {inv.data.name}</p>
            <div className="mt24">
              {me.data?.user ? <button className="btn accent block" onClick={accept}>הצטרפות</button>
                : <PhoneOtp kind="user" title={inv.data.phoneHint ? `המספר שקיבל את ההזמנה (מסתיים ב-${inv.data.phoneHint.slice(-3)})` : 'מה מספר הנייד?'} onDone={() => me.reload()} />}
              {err && <p className="err mt16" role="alert">{err}</p>}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
