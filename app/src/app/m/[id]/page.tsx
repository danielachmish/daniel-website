'use client';
// ניהול תור מהקישור בהודעה: אישור הגעה, הזזה, ביטול (בלי התחברות, הקישור חתום)
import { use, useEffect, useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, useData, Skeleton, ErrorLine, fmtTime, ilDate } from '@/components/ui';
import { BrandShell } from '@/components/brand';

const ST: Record<string, string> = { booked: 'נקבע', confirmed: 'אישרת הגעה ✓', pending_approval: 'ממתין לאישור העסק', pending_deposit: 'ממתין לתשלום מקדמה', arrived: 'הגעת', completed: 'הסתיים', cancelled: 'בוטל', no_show: 'לא הגעת' };
const DAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];

function Manage({ id }: { id: string }) {
  const s = useSearchParams().get('s') || '';
  const q = `?s=${encodeURIComponent(s)}`;
  const m = useData(`/api/manage/${id}${q}`);
  const [mode, setMode] = useState<'view' | 'move' | 'cancel'>('view');
  const [days, setDays] = useState<any[] | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const a = m.data?.appointment, b = m.data?.business;
  useEffect(() => {
    if (mode !== 'move' || !a) return;
    api(`/api/public/${b.slug}/availability?services=${a.serviceIds.join(',')}&days=21${a.staffId ? `&staff=${a.staffId}` : ''}`)
      .then((r) => { setDays(r.days); setDay(r.days.find((x: any) => x.slots.length)?.date || null); }).catch((e) => setErr(e.message));
  }, [mode]); // eslint-disable-line
  async function act(body: any, ok: string) {
    setBusy(true); setErr(null);
    try { const r = await api(`/api/manage/${id}${q}`, { body }); setMsg(ok + (r.fee ? ` (לפי המדיניות ייתכן חיוב של ${r.fee})` : '')); setMode('view'); m.reload(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  if (m.loading) return <BrandShell><Skeleton /></BrandShell>;
  if (m.error) return <BrandShell><h1>הקישור לא תקין</h1><ErrorLine error={m.error} /></BrandShell>;
  return (
    <BrandShell b={b}>
      <p className="mu">{b.name}</p>
      <h1 className="mt8">{a.when}</h1>
      <p className="mu mt8">{a.services}{a.staff ? ` · ${a.staff}` : ''}</p>
      <p className={`mt8 ${a.status === 'cancelled' ? 'coral' : 'teal'}`}>{ST[a.status] || a.status}</p>
      {msg && <p className="panel mt16" role="status">{msg}</p>}
      {err && <p className="err mt16" role="alert">{err}</p>}
      {a.payUrl && <a className="btn accent block mt24" href={a.payUrl}>תשלום מקדמה</a>}
      {mode === 'view' && m.data.canChange && (
        <div className="col mt24">
          {a.status === 'booked' && <button className="btn accent block" disabled={busy} onClick={() => act({ action: 'confirm' }, 'תודה! נתראה ✓')}>מגיע/ה ✓</button>}
          <button className="btn block" onClick={() => setMode('move')}>להזיז לשעה אחרת</button>
          <button className="btn danger block" onClick={() => setMode('cancel')}>ביטול התור</button>
        </div>
      )}
      {mode === 'cancel' && (
        <div className="col mt24">
          <p>לבטל את התור?</p>
          {m.data.lateFee && <p className="amber small">הביטול קרוב לתור: לפי המדיניות ייתכן חיוב של עד {m.data.lateFee}.</p>}
          <button className="btn danger block" disabled={busy} onClick={() => act({ action: 'cancel' }, 'התור בוטל. מקווים לראות אותך בקרוב')}>כן, לבטל</button>
          <button className="link" onClick={() => setMode('view')}>לא, להשאיר</button>
        </div>
      )}
      {mode === 'move' && (
        <div className="mt24">
          <h2>לאיזו שעה?</h2>
          {!days ? <Skeleton lines={2} /> : (<>
            <div className="row gap8 mt16" style={{ overflowX: 'auto' }}>{days.map((x) => { const dt = new Date(x.date + 'T12:00:00'); return <button key={x.date} className={`chip ${day === x.date ? 'on' : ''}`} style={{ flexDirection: 'column', minWidth: 54, opacity: x.slots.length ? 1 : 0.4 }} onClick={() => setDay(x.date)} aria-pressed={day === x.date}><span className="tiny">{x.date === ilDate(new Date()) ? 'היום' : DAYS[dt.getDay()]}</span><span className="num">{dt.getDate()}/{dt.getMonth() + 1}</span></button>; })}</div>
            <div className="row wrap gap8 mt16">{(days.find((x) => x.date === day)?.slots || []).map((sl: any) => <button key={sl.start} className="chip num" disabled={busy} onClick={() => act({ action: 'reschedule', start: sl.start, staffId: a.staffId }, 'הזזנו ✓')}>{fmtTime(sl.start)}</button>)}</div>
            {day && !days.find((x) => x.date === day)?.slots.length && <p className="empty">אין מקום ביום הזה</p>}
          </>)}
          <button className="link mt16" onClick={() => setMode('view')}>חזרה</button>
        </div>
      )}
      <div className="row wrap gap8 mt40">
        {b.wazeUrl && <a className="btn sm" href={b.wazeUrl}>ניווט</a>}
        {b.phone && <a className="btn sm" href={`tel:${b.phone}`}>התקשרות</a>}
        <a className="btn sm" href={`/b/${b.slug}`}>דף העסק</a>
      </div>
      <p className="hint mt24">{m.data.policy}</p>
    </BrandShell>
  );
}
export default function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = use(params); return <Suspense><Manage id={id} /></Suspense>; }
