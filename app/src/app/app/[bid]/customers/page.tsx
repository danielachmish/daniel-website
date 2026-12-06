'use client';
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useBiz, PageHead } from '@/components/biz';
import { useData, Skeleton, ErrorLine, Sheet, api, PhoneInput, useToast } from '@/components/ui';

function Customers() {
  const { bid, isFront } = useBiz();
  const debt = useSearchParams().get('debt') === '1';
  const [q, setQ] = useState('');
  const list = useData(`/api/b/${bid}/customers?q=${encodeURIComponent(q)}${debt ? '&debt=1' : ''}`, [q, debt]);
  const [add, setAdd] = useState(false);
  const [f, setF] = useState({ name: '', phone: '', marketing: false });
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  async function save() {
    setErr(null);
    try { await api(`/api/b/${bid}/customers`, { body: { name: f.name, phone: f.phone, marketingConsent: f.marketing } }); toast('נוסף ✓'); setAdd(false); setF({ name: '', phone: '', marketing: false }); list.reload(); } catch (e: any) { setErr(e.message); }
  }
  return (
    <main className="page wide">
      <PageHead title={debt ? 'לקוחות עם חוב' : 'לקוחות'} actions={isFront ? <button className="btn accent sm" onClick={() => setAdd(true)}>+ לקוח/ה</button> : undefined} />
      <input className="input" type="search" aria-label="חיפוש" placeholder="חיפוש לפי שם או טלפון" value={q} onChange={(e) => setQ(e.target.value)} />
      {list.loading && !list.data ? <Skeleton /> : list.error ? <ErrorLine error={list.error} onRetry={list.reload} /> : (
        <div className="list mt16">{list.data.customers.length === 0 ? <p className="empty">{q ? 'לא נמצאו לקוחות' : 'עוד אין לקוחות. אפשר לייבא מקובץ בהגדרות.'}</p> : list.data.customers.map((c: any) => (
          <Link key={c.id} className="item" href={`/app/${bid}/customers/${c.id}`}>
            <div className="w"><span>{c.name}{c.flag === 'blocked' ? <span className="coral small"> · חסום</span> : c.flag === 'require_deposit' ? <span className="amber small"> · מקדמה</span> : null}</span>
              <small><span className="ltr">{c.phone.replace('+972', '0')}</span>{c.next_visit ? ` · תור הבא ${new Date(c.next_visit).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })}` : c.last_visit ? ` · ביקור אחרון ${new Date(c.last_visit).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit' })}` : ''}{c.tags?.length ? ` · ${c.tags.join(', ')}` : ''}</small></div>
            <span className="mu">←</span>
          </Link>))}</div>
      )}
      <Sheet open={add} onClose={() => setAdd(false)} label="לקוח/ה חדש/ה">
        <div className="col">
          <h2>לקוח/ה חדש/ה</h2>
          <div className="field"><label htmlFor="cn">שם</label><input id="cn" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="field"><label htmlFor="phone">טלפון</label><PhoneInput value={f.phone} onChange={(v) => setF({ ...f, phone: v })} /></div>
          <label className="check"><input type="checkbox" checked={f.marketing} onChange={(e) => setF({ ...f, marketing: e.target.checked })} /><span className="small">הלקוח/ה הסכים/ה לקבל עדכונים ומבצעים</span></label>
          {err && <p className="err" role="alert">{err}</p>}
          <button className="btn accent block" disabled={!f.name || !f.phone} onClick={save}>שמירה</button>
        </div>
      </Sheet>
    </main>
  );
}
export default function Page() { return <Suspense><Customers /></Suspense>; }
