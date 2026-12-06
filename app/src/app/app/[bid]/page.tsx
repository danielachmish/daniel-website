'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useBiz, useLive, STATUS, staffName } from '@/components/biz';
import { ApptSheet, NewApptSheet } from '@/components/appt';
import { Skeleton, ErrorLine, shekel, fmtTime, api, useToast, Aura } from '@/components/ui';

export default function Today() {
  const { bid, cat, isFront } = useBiz();
  const t = useLive(`/api/b/${bid}/today`);
  const [open, setOpen] = useState<string | null>(null);
  const [neu, setNeu] = useState(false);
  const [late, setLate] = useState(false);
  const toast = useToast();
  const d = t.data;
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'בוקר טוב' : hour < 17 ? 'צהריים טובים' : 'ערב טוב';
  async function runningLate(min: number) {
    try { const r = await api(`/api/b/${bid}/running-late`, { body: { minutes: min } }); toast(`נשלחה הודעה ל-${r.notified ?? r.count ?? 0} לקוחות`); setLate(false); } catch (e: any) { toast(e.message); }
  }
  return (
    <main className="page wide">
      <Aura />
      <div style={{ position: 'relative' }}>
        <p className="mu">{hello}{cat.me.name ? `, ${cat.me.name.split(' ')[0]}` : ''}</p>
        <h1>{new Date().toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' })}</h1>
        {t.loading && !d ? <Skeleton /> : t.error && !d ? <ErrorLine error={t.error} onRetry={t.reload} /> : (
          <>
            <div className="row gap24 wrap mt24">
              <div><div className="big">{d.stats.count}</div><p className="mu small">תורים היום · {d.stats.confirmed} אישרו</p></div>
              {d.stats.revenueToday !== null && <div><div className="big" style={{ fontSize: 56 }}>{shekel(d.stats.revenueExpected)}</div><p className="mu small">צפי היום · נגבה {shekel(d.stats.revenueToday)}</p></div>}
              {d.stats.filled > 0 && <div><div className="big teal" style={{ fontSize: 56 }}>{d.stats.filled}</div><p className="mu small">מקומות שהתמלאו לבד · {shekel(d.stats.filledValue)}</p></div>}
            </div>
            {d.next && (
              <button className="panel mt24 row between" style={{ width: '100%', cursor: 'pointer', textAlign: 'start' }} onClick={() => setOpen(d.next.id)}>
                <div><p className="mu small">הבא בתור</p><p style={{ fontSize: 20 }}>{fmtTime(d.next.starts_at)} · {d.next.customer_name}</p><p className="mu small">{d.next.items.map((i: any) => i.service).join(' + ')}</p></div>
                <span className={`chip ${STATUS[d.next.status]?.c}`}>{STATUS[d.next.status]?.t}</span>
              </button>
            )}
            {d.attention.length > 0 && (
              <section className="mt24" aria-labelledby="att"><h2 id="att">דורש את תשומת לבך</h2>
                <div className="list mt8">{d.attention.map((x: any, i: number) => (
                  <div key={i} className="item">
                    <span className="dot" style={{ background: 'var(--amber)' }} />
                    <div className="w"><span>{x.title}</span><small>{x.sub}</small></div>
                    {x.action === 'call' && <a className="btn sm" href={`tel:${x.phone}`}>להתקשר</a>}
                    {x.action === 'reply' && <Link className="btn sm" href={`/app/${bid}/inbox?c=${x.conversationId}`}>לענות</Link>}
                    {(x.action === 'approve' || x.action === 'open') && <button className="btn sm" onClick={() => setOpen(x.appointmentId)}>{x.action === 'approve' ? 'לאשר' : 'פתיחה'}</button>}
                    {x.action === 'debts' && <Link className="btn sm" href={`/app/${bid}/customers?debt=1`}>לרשימה</Link>}
                  </div>
                ))}</div>
              </section>
            )}
            <section className="mt24" aria-labelledby="ls"><div className="row between"><h2 id="ls">היום</h2><span className="mu small">מחר: {d.stats.tomorrow === 1 ? 'תור אחד' : `${d.stats.tomorrow} תורים`}</span></div>
              {d.appointments.length === 0 ? <p className="empty">אין תורים היום. {isFront && <Link href={`/app/${bid}/more/fill`}>רשימת המתנה ←</Link>}</p> : (
                <div className="list mt8">{d.appointments.map((a: any) => (
                  <button key={a.id} className="item" style={{ background: 'none', border: 0, width: '100%', textAlign: 'start', cursor: 'pointer', opacity: ['cancelled', 'no_show'].includes(a.status) ? 0.5 : 1 }} onClick={() => setOpen(a.id)}>
                    <span className="t">{fmtTime(a.starts_at)}</span>
                    <div className="w"><span>{a.customer_name}</span><small>{a.items.map((i: any) => i.service).join(' + ')}{cat.resources.filter((r: any) => r.kind === 'staff').length > 1 ? ` · ${staffName(cat, a.items[0]?.staffId)}` : ''}</small></div>
                    <span className={`small ${STATUS[a.status]?.c}`}>{STATUS[a.status]?.t}</span>
                  </button>
                ))}</div>
              )}
            </section>
            <div className="row wrap gap8 mt24">
              <button className="btn accent" onClick={() => setNeu(true)}>+ תור</button>
              <button className="btn" onClick={() => setLate(!late)}>אני מאחר/ת</button>
              <Link className="btn" href={`/b/${cat.business.slug}`} target="_blank">הדף שלי</Link>
            </div>
            {late && <div className="row wrap gap8 mt16" role="group" aria-label="כמה דקות">{[10, 15, 20, 30, 45].map((m) => <button key={m} className="chip" onClick={() => runningLate(m)}>{m} דק׳</button>)}</div>}
          </>
        )}
      </div>
      <ApptSheet id={open} onClose={() => setOpen(null)} onChanged={t.reload} />
      <NewApptSheet open={neu} onClose={() => setNeu(false)} onDone={t.reload} />
    </main>
  );
}
