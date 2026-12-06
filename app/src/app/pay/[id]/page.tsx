'use client';
// דף תשלום מדומה (עד חיבור ספק סליקה אמיתי). בייצור הקישור מוביל לדף של ספק הסליקה
import { use, useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, useData, Skeleton, ErrorLine, Aura } from '@/components/ui';

function Pay({ id }: { id: string }) {
  const s = useSearchParams().get('s') || '';
  const p = useData(`/api/pay/${id}?s=${encodeURIComponent(s)}`);
  const [done, setDone] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  if (p.loading) return <Skeleton />;
  if (p.error) return <ErrorLine error={p.error} />;
  const d = p.data;
  if (done || d.status === 'succeeded') return <div role="status"><h1>שולם ✓</h1><p className="mu mt8">התור {d.when} מאושר.</p>{(done?.manage || d.manage) && <a className="btn block mt24" href={done?.manage || d.manage}>פרטי התור</a>}</div>;
  if (d.apptStatus === 'cancelled') return <div><h1>הזמן לתשלום עבר</h1><p className="mu mt8">השעה שוחררה. אפשר לקבוע מחדש.</p></div>;
  return (
    <div>
      <p className="mu">{d.business}</p>
      <h1 className="mt8">מקדמה {d.amount}</h1>
      <p className="mu mt8">לתור {d.when}</p>
      {d.mock && <p className="panel mt16 amber small">סביבת הדגמה: לא נגבה כסף אמיתי.</p>}
      {err && <p className="err mt16" role="alert">{err}</p>}
      <button className="btn accent block mt24" onClick={async () => { try { setDone(await api(`/api/pay/${id}?s=${encodeURIComponent(s)}`, { method: 'POST' })); } catch (e: any) { setErr(e.message); } }}>תשלום</button>
    </div>
  );
}
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <main className="page"><Aura /><div style={{ position: 'relative' }}><Suspense><Pay id={id} /></Suspense></div></main>;
}
