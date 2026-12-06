'use client';
// הצעה למקום שהתפנה: הראשון שמאשר מקבל
import { use, useState } from 'react';
import { api, useData, Skeleton, ErrorLine } from '@/components/ui';
import { BrandShell } from '@/components/brand';

export default function Offer({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const o = useData(`/api/offers/${token}`);
  const [r, setR] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function answer(accept: boolean) {
    setBusy(true); setErr(null);
    try { setR(await api(`/api/offers/${token}`, { body: { accept } })); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  if (o.loading) return <BrandShell><Skeleton /></BrandShell>;
  if (o.error) return <BrandShell><h1>ההצעה לא נמצאה</h1><ErrorLine error={o.error} /></BrandShell>;
  const { business: b, offer } = o.data;
  const text = r ? (r.status === 'filled' ? 'נקבע ✓' : r.status === 'declined' ? 'תודה על העדכון' : r.status === 'expired' ? 'ההצעה פגה' : 'מישהו הקדים אותך הפעם') : null;
  return (
    <BrandShell b={b}>
      <p className="mu">{b.name}</p>
      <h1 className="mt8">{offer.reason === 'earlier' ? 'רוצה להקדים?' : 'התפנה מקום'}</h1>
      <p style={{ fontSize: 22 }} className="mt16">{offer.when}</p>
      <p className="mu">{offer.service}{offer.staff ? ` · ${offer.staff}` : ''}</p>
      {r ? (<div className="mt24" role="status"><h2>{text}</h2>{r.manage && <a className="btn block mt16" href={r.manage}>פרטי התור</a>}</div>)
        : offer.live ? (
          <div className="col mt24">
            {offer.reason === 'earlier' && <p className="mu small">התור הקיים שלך יוזז לשעה הזו.</p>}
            <button className="btn accent block" disabled={busy} onClick={() => answer(true)}>כן, אני רוצה</button>
            <button className="btn block" disabled={busy} onClick={() => answer(false)}>לא, תודה</button>
            {offer.expiresAt && <p className="hint">ההצעה בתוקף עד {new Date(offer.expiresAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' })}</p>}
          </div>
        ) : <p className="mt24 mu">{offer.status === 'accepted' ? 'כבר קבעת את התור הזה ✓' : 'המקום כבר נתפס או שההצעה פגה. נעדכן בפעם הבאה.'}</p>}
      {err && <p className="err mt16" role="alert">{err}</p>}
    </BrandShell>
  );
}
