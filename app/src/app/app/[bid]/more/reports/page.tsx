'use client';
import { useState } from 'react';
import { useBiz, PageHead } from '@/components/biz';
import { useData, Skeleton, ErrorLine, shekel, ilDate } from '@/components/ui';

const add = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const plural = (n: number) => (n === 1 ? 'תור אחד' : `${n} תורים`);
const fillDays = (rows: { day: string; n: number; revenue: number }[], from: string, to: string) => {
  const by = new Map(rows.map((r) => [r.day, r]));
  const out = [];
  for (let d = from; d <= to && out.length < 400; d = add(d, 1)) out.push(by.get(d) || { day: d, n: 0, revenue: 0 });
  return out;
};
const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);

function Bars({ rows }: { rows: { day: string; n: number; revenue: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  if (!rows.some((r) => r.n || r.revenue)) return <p className="empty">אין נתונים בטווח</p>;
  const max = Math.max(...rows.map((r) => r.revenue), 1);
  const H = 160;
  return (
    <figure className="mt8">
      <figcaption className="row between"><h2 style={{ fontSize: 18 }}>הכנסות לפי יום</h2><button className="link small" onClick={() => setTable(!table)}>{table ? 'גרף' : 'טבלה'}</button></figcaption>
      {table ? (
        <table className="t mt8"><thead><tr><th>יום</th><th>תורים</th><th>הכנסות</th></tr></thead><tbody>{rows.map((r) => <tr key={r.day}><td className="num">{r.day.slice(8)}/{r.day.slice(5, 7)}</td><td className="num">{r.n}</td><td className="num">{shekel(r.revenue)}</td></tr>)}</tbody></table>
      ) : (
        <div style={{ position: 'relative', marginTop: 12 }}>
          <div className="tiny dim" style={{ position: 'absolute', insetInlineEnd: 0, top: -4 }}>{shekel(max)}</div>
          <div role="list" aria-label={`הכנסות לפי יום, שיא ${shekel(max)}`} style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: H, borderBottom: '1px solid var(--ln2)', direction: 'ltr' }} onMouseLeave={() => setHover(null)}>
            {rows.map((r, i) => (
              <div key={r.day} role="listitem" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0} aria-label={`${r.day}: ${shekel(r.revenue)}, ${plural(r.n)}`} style={{ flex: 1, height: '100%', display: 'flex', alignItems: 'flex-end', cursor: 'default' }}>
                <div style={{ width: '100%', height: Math.max(r.revenue ? 2 : 0, (r.revenue / max) * H), background: 'var(--accent)', opacity: hover === null || hover === i ? 1 : 0.45, borderRadius: '4px 4px 0 0' }} />
              </div>
            ))}
          </div>
          {hover !== null && <div className="panel small" role="status" style={{ position: 'absolute', top: 8, insetInlineStart: 0, padding: '8px 12px', pointerEvents: 'none' }}>{new Date(rows[hover].day + 'T12:00:00').toLocaleDateString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric' })} · <b className="num">{shekel(rows[hover].revenue)}</b> · {plural(rows[hover].n)}</div>}
          <div className="row between tiny dim mt8" style={{ direction: 'ltr' }}><span>{rows[0].day.slice(8)}/{rows[0].day.slice(5, 7)}</span><span>{rows.at(-1)!.day.slice(8)}/{rows.at(-1)!.day.slice(5, 7)}</span></div>
        </div>
      )}
    </figure>
  );
}

export default function Reports() {
  const { bid } = useBiz();
  const today = ilDate(new Date());
  const [range, setRange] = useState<[string, string]>([add(today, -29), today]);
  const r = useData(`/api/b/${bid}/reports?from=${range[0]}&to=${range[1]}`, [range[0], range[1]]);
  const d = r.data;
  const presets: [string, [string, string]][] = [['7 ימים', [add(today, -6), today]], ['30 יום', [add(today, -29), today]], ['החודש', [today.slice(0, 8) + '01', today]], ['שנה', [add(today, -364), today]]];
  return (
    <main className="page wide">
      <PageHead title="דוחות" />
      <div className="row wrap gap8" role="group" aria-label="טווח">
        {presets.map(([t, v]) => <button key={t} className={`chip ${range[0] === v[0] && range[1] === v[1] ? 'on' : ''}`} onClick={() => setRange(v)}>{t}</button>)}
        <input type="date" className="input" style={{ width: 150, minHeight: 40 }} aria-label="מתאריך" value={range[0]} onChange={(e) => e.target.value && setRange([e.target.value, range[1]])} />
        <input type="date" className="input" style={{ width: 150, minHeight: 40 }} aria-label="עד תאריך" value={range[1]} onChange={(e) => e.target.value && setRange([range[0], e.target.value])} />
      </div>
      {r.loading && !d ? <Skeleton /> : r.error ? <ErrorLine error={r.error} onRetry={r.reload} /> : d && (
        <>
          <section className="panel mt24" style={{ borderColor: 'color-mix(in srgb,var(--teal) 40%,transparent)' }}>
            <p className="mu">כמה המערכת החזירה לך</p>
            <div className="big teal" style={{ fontSize: 64 }}>{shekel(d.saved.total)}</div>
            <p className="mu small">{d.saved.filled} מתוך {d.saved.freed} מקומות שהתפנו התמלאו ({shekel(d.saved.filledValue)}) · {d.saved.missedConverted} מתוך {d.saved.missedCalls} שיחות שלא נענו הפכו לתור ({shekel(d.saved.missedValue)}){d.saved.keptDeposits ? ` · מקדמות שנשמרו ${shekel(d.saved.keptDeposits)}` : ''}</p>
          </section>
          <div className="row wrap gap24 mt24">
            {[['הכנסות (נגבה)', shekel(d.money.collected)], ['חויב', shekel(d.money.billed)], ['חוב פתוח', shekel(d.money.openDebt)], ['תורים', d.appointments.total], ['לא הגיעו', `${d.appointments.noShows} · ${pct(d.rates.noShow)}`], ['ביטולים', `${d.appointments.cancelled} · ${pct(d.rates.cancel)}`], ['ניצולת', pct(d.rates.utilization)]].map(([t, v]) => (
              <div key={t as string} style={{ minWidth: 130 }}><div className="serif num" style={{ fontSize: 34 }}>{v}</div><p className="mu small">{t}</p></div>
            ))}
          </div>
          <Bars rows={fillDays(d.byDay, range[0], range[1] > today ? today : range[1])} />
          <p className="mu small mt16">מקור התורים: וואטסאפ {d.appointments.bySource.bot} · דף העסק {d.appointments.bySource.page} · מילוי חכם {d.appointments.bySource.fill} · ידני {d.appointments.bySource.staff}</p>
          <div className="row wrap gap24 mt24" style={{ alignItems: 'flex-start' }}>
            <div className="grow" style={{ minWidth: 280 }}><h3>לפי שירות</h3><table className="t mt8"><thead><tr><th>שירות</th><th>תורים</th><th>הכנסות</th></tr></thead><tbody>{d.byService.map((s: any) => <tr key={s.name}><td>{s.name}</td><td className="num">{s.n}</td><td className="num">{shekel(s.revenue)}</td></tr>)}</tbody></table></div>
            {d.byStaff.length > 1 && <div className="grow" style={{ minWidth: 280 }}><h3>לפי איש צוות</h3><table className="t mt8"><thead><tr><th>שם</th><th>תורים</th><th>הכנסות</th></tr></thead><tbody>{d.byStaff.map((s: any) => <tr key={s.name}><td>{s.name}</td><td className="num">{s.n}</td><td className="num">{shekel(s.revenue)}</td></tr>)}</tbody></table></div>}
          </div>
        </>
      )}
    </main>
  );
}
