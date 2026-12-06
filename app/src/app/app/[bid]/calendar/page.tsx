'use client';
import { useMemo, useRef, useState } from 'react';
import { useBiz, useLive, STATUS, PageHead, staffName } from '@/components/biz';
import { ApptSheet, NewApptSheet } from '@/components/appt';
import { Skeleton, ErrorLine, fmtTime, ilDate, api, useToast } from '@/components/ui';

const PX = 1.4; // פיקסלים לדקה
const DOW = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const addDays = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const ilStart = (d: string) => { const g = new Date(d + 'T00:00:00Z'); const off = new Date(g.toLocaleString('en-US', { timeZone: 'Asia/Jerusalem' })).getTime() - new Date(g.toLocaleString('en-US', { timeZone: 'UTC' })).getTime(); return new Date(g.getTime() - off); };
const minOfDay = (iso: string) => { const [h, m] = fmtTime(iso).split(':').map(Number); return h * 60 + m; };

export default function Calendar() {
  const { bid, cat } = useBiz();
  const [view, setView] = useState<'day' | 'week' | 'list'>(typeof window !== 'undefined' && window.innerWidth > 900 ? 'week' : 'day');
  const [date, setDate] = useState(ilDate(new Date()));
  const start = view === 'week' ? addDays(date, -new Date(date + 'T12:00:00Z').getUTCDay()) : date;
  const span = view === 'day' ? 1 : view === 'week' ? 7 : 30;
  const data = useLive(`/api/b/${bid}/appointments?from=${ilStart(start).toISOString()}&to=${ilStart(addDays(start, span)).toISOString()}`);
  const [open, setOpen] = useState<string | null>(null);
  const [neu, setNeu] = useState<{ start?: string; staffId?: string | null } | null>(null);
  const toast = useToast();
  const staff = cat.resources.filter((r: any) => r.kind === 'staff' && (cat.me.role !== 'staff' || r.id === cat.me.staffResourceId));
  const [only, setOnly] = useState<string | null>(null);
  const cols = only ? staff.filter((s: any) => s.id === only) : staff;
  const biz = cat.rules.filter((r: any) => !r.resource_id);
  const open0 = Math.min(...biz.map((r: any) => r.start_min), 8 * 60), close0 = Math.max(...biz.map((r: any) => r.end_min), 20 * 60);
  const appts = data.data?.appointments || [];
  const blocks = data.data?.blocks || [];
  const drag = useRef<{ id: string; y0: number; start: string; staffId: string; version: number } | null>(null);
  const [ghost, setGhost] = useState<{ id: string; dy: number } | null>(null);

  async function drop(dy: number) {
    const g = drag.current; drag.current = null; setGhost(null);
    if (!g) return;
    const deltaMin = Math.round(dy / PX / 15) * 15;
    if (!deltaMin) { setOpen(g.id); return; }
    const to = new Date(new Date(g.start).getTime() + deltaMin * 60000).toISOString();
    try { await api(`/api/b/${bid}/appointments/${g.id}`, { method: 'PATCH', body: { action: 'reschedule', start: to, staffId: g.staffId, version: g.version, notify: true } }); toast(`הוזז ל-${fmtTime(to)}`); data.reload(); }
    catch (e: any) { toast(e.message); }
  }

  const dayCols = (d: string) => (
    <div className="row" style={{ alignItems: 'stretch', gap: 0, minWidth: cols.length * 140 }}>
      {cols.map((s: any) => {
        const mine = appts.filter((a: any) => a.items.some((i: any) => i.staffId === s.id) && ilDate(new Date(a.starts_at)) === d);
        const bl = blocks.filter((b: any) => (!b.resource_id || b.resource_id === s.id) && ilDate(new Date(b.starts_at)) <= d && ilDate(new Date(b.ends_at)) >= d);
        return (
          <div key={s.id} style={{ flex: 1, minWidth: 140, borderInlineStart: '1px solid var(--ln)' }}>
            {cols.length > 1 && <div className="small mu" style={{ textAlign: 'center', padding: 6, position: 'sticky', top: 0 }}>{s.name}</div>}
            <div style={{ position: 'relative', height: (close0 - open0) * PX }} onClick={(e) => {
              if (e.target !== e.currentTarget) return;
              const y = e.nativeEvent.offsetY; const m = open0 + Math.floor(y / PX / 15) * 15;
              setNeu({ start: new Date(ilStart(d).getTime() + m * 60000).toISOString(), staffId: s.id });
            }} role="grid" aria-label={`יומן ${s.name}`}>
              {Array.from({ length: Math.ceil((close0 - open0) / 60) }).map((_, i) => <div key={i} aria-hidden style={{ position: 'absolute', top: i * 60 * PX, insetInline: 0, borderTop: '1px solid var(--ln)', pointerEvents: 'none' }}><span className="tiny dim" style={{ padding: 2 }}>{String(Math.floor(open0 / 60) + i).padStart(2, '0')}:00</span></div>)}
              {bl.map((b: any) => { const s0 = Math.max(open0, ilDate(new Date(b.starts_at)) < d ? open0 : minOfDay(b.starts_at)); const e0 = Math.min(close0, ilDate(new Date(b.ends_at)) > d ? close0 : minOfDay(b.ends_at)); return <div key={b.id} title={b.reason || 'חסום'} style={{ position: 'absolute', top: (s0 - open0) * PX, height: Math.max(8, (e0 - s0) * PX), insetInline: 2, background: 'repeating-linear-gradient(45deg,var(--bg3),var(--bg3) 6px,transparent 6px,transparent 12px)', borderRadius: 8, pointerEvents: 'none' }}><span className="tiny mu" style={{ padding: 4 }}>{b.reason || (b.source === 'google' ? 'יומן גוגל' : 'חסום')}</span></div>; })}
              {mine.map((a: any) => {
                const it = a.items.find((i: any) => i.staffId === s.id); const top = (minOfDay(it.start) - open0) * PX; const h = Math.max(22, (new Date(it.end).getTime() - new Date(it.start).getTime()) / 60000 * PX);
                const dy = ghost && ghost.id === a.id ? ghost.dy : 0;
                return (
                  <button key={a.id} className="small" aria-label={`${fmtTime(it.start)} ${a.customer_name} ${it.service}`}
                    onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); drag.current = { id: a.id, y0: e.clientY, start: a.starts_at, staffId: s.id, version: a.version }; }}
                    onPointerMove={(e) => { const g = drag.current; if (g && g.id === a.id) setGhost({ id: a.id, dy: e.clientY - g.y0 }); }}
                    onPointerUp={(e) => { const g = drag.current; if (g) drop(e.clientY - g.y0); }}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(a.id); } }}
                    style={{ position: 'absolute', top: top + dy, height: h, insetInline: 3, borderRadius: 10, padding: '4px 8px', textAlign: 'start', overflow: 'hidden', cursor: 'grab', touchAction: 'none', zIndex: dy ? 5 : 1,
                      background: `color-mix(in srgb, ${it.color || 'var(--accent)'} ${a.status === 'pending_approval' ? 12 : 24}%, var(--bg2))`, border: `1px ${a.status.startsWith('pending') ? 'dashed' : 'solid'} color-mix(in srgb, ${it.color || 'var(--accent)'} 60%, transparent)`, color: 'var(--tx)' }}>
                    <b className="num" style={{ fontWeight: 500 }}>{fmtTime(new Date(new Date(it.start).getTime() + Math.round(dy / PX / 15) * 15 * 60000).toISOString())}</b> {a.customer_name}
                    {h > 36 && <span className="mu" style={{ display: 'block' }}>{it.service}{a.status === 'confirmed' ? ' ✓' : ''}</span>}
                  </button>
                );
              })}
              {d === ilDate(new Date()) && (() => { const n = minOfDay(new Date().toISOString()); return n > open0 && n < close0 ? <div aria-hidden style={{ position: 'absolute', top: (n - open0) * PX, insetInline: 0, borderTop: '2px solid var(--coral)', pointerEvents: 'none', zIndex: 6 }} /> : null; })()}
            </div>
          </div>
        );
      })}
    </div>
  );

  const days = useMemo(() => Array.from({ length: span }, (_, i) => addDays(start, i)), [start, span]);
  return (
    <main className="page wide">
      <PageHead title="יומן" actions={<button className="btn accent sm" onClick={() => setNeu({})}>+ תור</button>} />
      <div className="row wrap between gap8">
        <div className="row gap8" role="tablist" aria-label="תצוגה">{([['day', 'יום'], ['week', 'שבוע'], ['list', 'רשימה']] as const).map(([k, t]) => <button key={k} role="tab" aria-selected={view === k} className={`chip ${view === k ? 'on' : ''}`} onClick={() => setView(k)}>{t}</button>)}</div>
        <div className="row gap8">
          <button className="iconbtn" aria-label="קודם" onClick={() => setDate(addDays(date, -(view === 'week' ? 7 : view === 'list' ? 30 : 1)))}>→</button>
          <button className="chip" onClick={() => setDate(ilDate(new Date()))}>היום</button>
          <button className="iconbtn" aria-label="הבא" onClick={() => setDate(addDays(date, view === 'week' ? 7 : view === 'list' ? 30 : 1))}>←</button>
          <input type="date" className="input" style={{ width: 150, minHeight: 40 }} aria-label="מעבר לתאריך" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </div>
      </div>
      {staff.length > 1 && <div className="row wrap gap8 mt8"><button className={`chip ${!only ? 'on' : ''}`} onClick={() => setOnly(null)}>כולם</button>{staff.map((s: any) => <button key={s.id} className={`chip ${only === s.id ? 'on' : ''}`} onClick={() => setOnly(s.id)}>{s.name}</button>)}</div>}
      <p className="mu mt16">{view === 'day' ? new Date(date + 'T12:00:00').toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' }) : `${new Date(start + 'T12:00:00').toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })}–${new Date(addDays(start, span - 1) + 'T12:00:00').toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })}`}</p>
      {data.loading && !data.data ? <Skeleton /> : data.error && !data.data ? <ErrorLine error={data.error} onRetry={data.reload} /> : view === 'day' ? (
        <div style={{ overflowX: 'auto' }} className="mt8">{dayCols(date)}</div>
      ) : view === 'week' ? (
        <div className="mt8" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(120px, 1fr))', gap: 0, overflowX: 'auto' }}>
          {days.map((d) => { const list = appts.filter((a: any) => ilDate(new Date(a.starts_at)) === d && (!only || a.items.some((i: any) => i.staffId === only))); const today = d === ilDate(new Date()); return (
            <div key={d} style={{ borderInlineStart: '1px solid var(--ln)', padding: '0 6px', minHeight: 240 }}>
              <button className={`chip ${today ? 'on' : ''}`} style={{ width: '100%', justifyContent: 'center' }} onClick={() => { setDate(d); setView('day'); }}>{DOW[new Date(d + 'T12:00:00Z').getUTCDay()]} {+d.slice(8)}/{+d.slice(5, 7)}</button>
              <div className="col gap4 mt8">{list.map((a: any) => <button key={a.id} className="small" onClick={() => setOpen(a.id)} style={{ textAlign: 'start', border: 0, borderInlineStart: `3px solid ${a.items[0]?.color || 'var(--accent)'}`, background: 'var(--bg2)', borderRadius: 8, padding: '6px 8px', cursor: 'pointer', opacity: a.status.startsWith('pending') ? 0.7 : 1 }}><b className="num" style={{ fontWeight: 500 }}>{fmtTime(a.starts_at)}</b> {a.customer_name}</button>)}</div>
              <span className="tiny dim">{list.length === 1 ? 'תור אחד' : list.length ? `${list.length} תורים` : ''}</span>
            </div>); })}
        </div>
      ) : (
        <div className="list mt8">{appts.length === 0 ? <p className="empty">אין תורים בטווח</p> : appts.map((a: any) => (
          <button key={a.id} className="item" style={{ background: 'none', border: 0, width: '100%', textAlign: 'start', cursor: 'pointer' }} onClick={() => setOpen(a.id)}>
            <span className="t" style={{ width: 96 }}>{new Date(a.starts_at).toLocaleDateString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'Asia/Jerusalem' })} {fmtTime(a.starts_at)}</span>
            <div className="w"><span>{a.customer_name}</span><small>{a.items.map((i: any) => i.service).join(' + ')} · {staffName(cat, a.items[0]?.staffId)}</small></div>
            <span className={`small ${STATUS[a.status]?.c}`}>{STATUS[a.status]?.t}</span>
          </button>))}</div>
      )}
      <p className="hint mt16">טיפ: לוחצים על משבצת ריקה לתור חדש, גוררים תור כדי להזיז אותו.</p>
      <ApptSheet id={open} onClose={() => setOpen(null)} onChanged={data.reload} />
      <NewApptSheet open={!!neu} preset={neu || undefined} onClose={() => setNeu(null)} onDone={data.reload} />
    </main>
  );
}
