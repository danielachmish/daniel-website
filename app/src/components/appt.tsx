'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, useData, Sheet, Skeleton, shekel, fmtTime, ilDate, useToast, PhoneInput } from './ui';
import { useBiz, STATUS, staffName } from './biz';

const METHODS = [['cash', 'מזומן'], ['bit', 'ביט'], ['card_link', 'אשראי'], ['transfer', 'העברה'], ['other', 'אחר'], ['unpaid', 'עוד לא שולם']] as const;
const waLink = (phone: string) => `https://wa.me/${phone.replace('+', '')}`;

export function SlotPicker({ services, staffId, ignore, override, onPick, days = 14 }: { services: string[]; staffId?: string | null; ignore?: string; override?: boolean; onPick: (s: { start: string; staffId: string | null }) => void; days?: number }) {
  const { bid } = useBiz();
  const [from, setFrom] = useState(ilDate(new Date()));
  const q = services.length ? `/api/b/${bid}/availability?services=${services.join(',')}&from=${from}&days=${days}${staffId ? `&staff=${staffId}` : ''}${ignore ? `&ignore=${ignore}` : ''}${override ? '&override=1' : ''}` : null;
  const av = useData(q, [q]);
  const [day, setDay] = useState<string | null>(null);
  useEffect(() => { if (av.data) setDay(av.data.days.find((x: any) => x.slots.length)?.date || av.data.days[0]?.date); }, [av.data]);
  if (!services.length) return <p className="hint">בחרו שירות</p>;
  if (av.loading && !av.data) return <Skeleton lines={2} />;
  const cur = av.data?.days.find((x: any) => x.date === day);
  return (
    <div>
      <div className="row gap8" style={{ overflowX: 'auto', paddingBottom: 4 }}>
        <input type="date" className="input" style={{ width: 160, minHeight: 40 }} aria-label="מתאריך" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        {av.data?.days.map((x: any) => { const dt = new Date(x.date + 'T12:00:00'); return <button type="button" key={x.date} className={`chip ${day === x.date ? 'on' : ''}`} style={{ opacity: x.slots.length ? 1 : 0.4 }} onClick={() => setDay(x.date)} aria-pressed={day === x.date}>{dt.toLocaleDateString('he-IL', { weekday: 'short' })} {dt.getDate()}/{dt.getMonth() + 1}</button>; })}
      </div>
      <div className="row wrap gap8 mt8">{(cur?.slots || []).map((s: any) => <button type="button" key={s.start + s.staffId} className="chip num" onClick={() => onPick({ start: s.start, staffId: s.staffId })}>{fmtTime(s.start)}{s.best ? ' ✦' : ''}</button>)}</div>
      {cur && !cur.slots.length && <p className="hint mt8">אין מקום ביום הזה{override ? '' : ' לפי כללי ההזמנה'}</p>}
    </div>
  );
}

export function ApptSheet({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged?: () => void }) {
  const { bid, cat, isAdmin } = useBiz();
  const a = useData(id ? `/api/b/${bid}/appointments/${id}` : null, [id]);
  const [mode, setMode] = useState<'view' | 'pay' | 'move' | 'cancel'>('view');
  const [price, setPrice] = useState('');
  const [method, setMethod] = useState<string>('cash');
  const [notify, setNotify] = useState(true);
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const x = a.data?.appointment;
  useEffect(() => { setMode('view'); setErr(null); }, [id]);
  useEffect(() => { if (x) { setPrice(String((x.price_agorot - x.paid_agorot) / 100)); setNotes(x.notes || ''); } }, [x?.id, x?.version]); // eslint-disable-line
  const patch = async (body: any, ok: string, undo?: () => Promise<any>) => {
    setBusy(true); setErr(null);
    try { await api(`/api/b/${bid}/appointments/${id}`, { method: 'PATCH', body: { ...body, version: x.version } }); toast(ok, undo ? async () => { await undo(); a.reload(); onChanged?.(); } : undefined); setMode('view'); a.reload(); onChanged?.(); }
    catch (e: any) { setErr(e.message); if (e.code === 'stale') a.reload(); } finally { setBusy(false); }
  };
  const status = (s: string) => { const prev = x.status; return patch({ action: 'status', status: s }, STATUS[s].t + ' ✓', prev !== s && ['booked', 'confirmed', 'arrived'].includes(prev) ? () => api(`/api/b/${bid}/appointments/${id}`, { method: 'PATCH', body: { action: 'status', status: prev } }) : undefined); };
  async function pay() {
    setBusy(true); setErr(null);
    try {
      const amount = Math.round(parseFloat(price || '0') * 100);
      const r = await api(`/api/b/${bid}/appointments/${id}/pay`, { body: { amount, method, complete: true } });
      toast(r.invoice?.url ? 'נרשם ✓ · קבלה הופקה' : 'נרשם ✓'); setMode('view'); a.reload(); onChanged?.();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  const editable = x && !['cancelled', 'completed', 'no_show'].includes(x.status);
  const past = x && new Date(x.starts_at) < new Date();
  return (
    <Sheet open={!!id} onClose={onClose} label="פרטי תור">
      {!x ? <Skeleton /> : (
        <div className="col">
          <div className="row between">
            <div><h2>{x.customer_name}</h2><p className="mu num">{new Date(x.starts_at).toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric', timeZone: 'Asia/Jerusalem' })} · {fmtTime(x.starts_at)}–{fmtTime(x.ends_at)}</p></div>
            <span className={`chip ${STATUS[x.status]?.c}`}>{STATUS[x.status]?.t}</span>
          </div>
          <p>{x.items.map((i: any) => i.service).join(' + ')}<span className="mu"> · {staffName(cat, x.items[0]?.staffId)}</span></p>
          {x.flag === 'blocked' && <p className="coral small">לקוח/ה חסום/ה</p>}
          {x.no_show_count > 0 && <p className="amber small">לא הגיע/ה {x.no_show_count} פעמים בעבר</p>}
          {x.attention && <p className="amber small">דורש טיפול: {x.attention.startsWith('late_cancel_fee') ? `ביטול מאוחר — אפשר לגבות עד ${shekel(+x.attention.split(':')[1])}` : x.attention === 'unconfirmed' ? 'לא אישר/ה הגעה' : x.attention === 'deposit_after_release' ? 'מקדמה התקבלה אחרי שהשעה שוחררה — צריך להחזיר או לקבוע מחדש' : x.attention}</p>}
          <div className="row wrap gap8">
            <a className="btn sm" href={`tel:${x.customer_phone}`}>התקשרות</a>
            <a className="btn sm" href={waLink(x.customer_phone)} target="_blank" rel="noreferrer">וואטסאפ</a>
            <Link className="btn sm" href={`/app/${bid}/customers/${x.customer_id}`}>כרטיס לקוח</Link>
          </div>
          <div className="row between panel"><span>מחיר {shekel(x.price_agorot)}</span><span className={x.payment_status === 'paid' ? 'teal' : 'mu'}>{x.payment_status === 'paid' ? 'שולם' : x.paid_agorot ? `שולם ${shekel(x.paid_agorot)}` : 'לא שולם'}</span></div>
          {err && <p className="err" role="alert">{err}</p>}

          {mode === 'view' && (<>
            {x.status === 'pending_approval' && <div className="row gap8"><button className="btn accent grow" disabled={busy} onClick={() => status('booked')}>אישור הבקשה</button><button className="btn danger" disabled={busy} onClick={() => setMode('cancel')}>דחייה</button></div>}
            {editable && x.status !== 'pending_approval' && (
              <div className="row wrap gap8">
                {x.status === 'booked' && <button className="btn sm" disabled={busy} onClick={() => status('confirmed')}>אישר/ה הגעה</button>}
                {['booked', 'confirmed'].includes(x.status) && <button className="btn sm" disabled={busy} onClick={() => status('arrived')}>הגיע/ה</button>}
                {past && ['booked', 'confirmed'].includes(x.status) && <button className="btn sm danger" disabled={busy} onClick={() => status('no_show')}>לא הגיע/ה</button>}
              </div>
            )}
            {(editable || (x.status === 'completed' && x.payment_status !== 'paid')) && <button className="btn accent block" onClick={() => setMode('pay')}>סיום ותשלום</button>}
            {editable && <div className="row gap8"><button className="btn grow" onClick={() => setMode('move')}>הזזה</button><button className="btn danger grow" onClick={() => setMode('cancel')}>ביטול</button></div>}
            <div className="field"><label htmlFor="an">הערה פנימית</label><textarea id="an" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== (x.notes || '') && patch({ action: 'notes', notes }, 'נשמר')} /></div>
            {a.data.payments.length > 0 && <div className="list small">{a.data.payments.map((p: any) => <div key={p.id} className="row between"><span>{p.kind === 'deposit' ? 'מקדמה' : p.kind === 'refund' ? 'זיכוי' : 'תשלום'} · {METHODS.find((m) => m[0] === p.method)?.[1] || p.method}</span><span className="num">{shekel(p.amount_agorot)} {p.status !== 'succeeded' && <span className="amber">({p.status === 'pending' ? 'ממתין' : 'נכשל'})</span>} {p.invoice_url && <a href={p.invoice_url} target="_blank" rel="noreferrer">קבלה</a>}</span></div>)}</div>}
            <details><summary className="mu small" style={{ cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center' }}>היסטוריה והודעות</summary>
              <div className="list small">{[...a.data.history.map((h: any) => ({ at: h.created_at, t: h.action, who: h.actor_kind })), ...a.data.messages.map((m: any) => ({ at: m.created_at, t: `הודעה: ${m.kind}`, who: `${m.channel} · ${m.status}` }))].sort((p, q) => +new Date(p.at) - +new Date(q.at)).map((h, i) => <div key={i} className="row between"><span>{h.t}</span><span className="mu tiny">{h.who} · {new Date(h.at).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}</span></div>)}</div>
            </details>
          </>)}

          {mode === 'pay' && (
            <div className="col">
              <div className="field"><label htmlFor="pr">סכום לתשלום (₪)</label><input id="pr" className="input num" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))} /></div>
              <div className="row wrap gap8" role="radiogroup" aria-label="אמצעי תשלום">{METHODS.map(([k, t]) => <button key={k} role="radio" aria-checked={method === k} className={`chip ${method === k ? 'on' : ''}`} onClick={() => setMethod(k)}>{t}</button>)}</div>
              {isAdmin && Math.round(parseFloat(price || '0') * 100) + x.paid_agorot !== x.price_agorot && <button className="link" onClick={() => patch({ action: 'price', price: Math.round(parseFloat(price || '0') * 100) + x.paid_agorot }, 'המחיר עודכן')}>לעדכן את מחיר התור ל-{shekel(Math.round(parseFloat(price || '0') * 100) + x.paid_agorot)}</button>}
              <button className="btn accent block" disabled={busy} onClick={pay}>{method === 'unpaid' ? 'סיום (נשאר חוב)' : 'סיום ותשלום'}</button>
              <button className="link" onClick={() => setMode('view')}>חזרה</button>
            </div>
          )}
          {mode === 'move' && (
            <div className="col">
              <h3>שעה חדשה</h3>
              <SlotPicker services={x.items.map((i: any) => i.serviceId)} staffId={x.items[0]?.staffId} ignore={x.id} override onPick={(s) => patch({ action: 'reschedule', start: s.start, staffId: s.staffId, notify }, `הוזז ל-${fmtTime(s.start)}`)} />
              <label className="check"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /><span>לשלוח ללקוח/ה הודעה</span></label>
              <button className="link" onClick={() => setMode('view')}>חזרה</button>
            </div>
          )}
          {mode === 'cancel' && (
            <div className="col">
              <div className="field"><label htmlFor="rs">סיבה (לא חובה)</label><input id="rs" className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
              <label className="check"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /><span>לשלוח ללקוח/ה הודעה עם קישור לקביעה מחדש</span></label>
              <p className="hint">השעה תוצע אוטומטית לממתינים.</p>
              <button className="btn danger block" disabled={busy} onClick={() => patch({ action: 'cancel', reason: reason || undefined, notify }, 'התור בוטל')}>ביטול התור</button>
              <button className="link" onClick={() => setMode('view')}>חזרה</button>
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}

export function NewApptSheet({ open, onClose, onDone, preset }: { open: boolean; onClose: () => void; onDone: () => void; preset?: { start?: string; staffId?: string | null; customerId?: string; customerName?: string } }) {
  const { bid, cat } = useBiz();
  const toast = useToast();
  const [tab, setTab] = useState<'appt' | 'block'>('appt');
  const [q, setQ] = useState('');
  const [cust, setCust] = useState<{ id?: string; name: string; phone?: string } | null>(null);
  const [newPhone, setNewPhone] = useState('');
  const [svcs, setSvcs] = useState<string[]>([]);
  const [staff, setStaff] = useState<string | null>(null);
  const [slot, setSlot] = useState<{ start: string; staffId: string | null } | null>(null);
  const [override, setOverride] = useState(true);
  const [blockEnd, setBlockEnd] = useState('');
  const [blockStart, setBlockStart] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const found = useData(q.length >= 2 && !cust ? `/api/b/${bid}/customers?q=${encodeURIComponent(q)}` : null, [q]);
  const staffOnly = cat.me.role === 'staff';
  useEffect(() => {
    if (!open) return;
    setErr(null); setSvcs([]); setSlot(preset?.start ? { start: preset.start, staffId: preset.staffId || null } : null);
    setStaff(staffOnly ? cat.me.staffResourceId : preset?.staffId || null);
    setCust(preset?.customerId ? { id: preset.customerId, name: preset.customerName || '' } : null); setQ(''); setNewPhone('');
    const s = preset?.start ? new Date(preset.start) : new Date(); const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    setBlockStart(local(s)); setBlockEnd(local(new Date(s.getTime() + 3600000)));
  }, [open]); // eslint-disable-line
  async function save() {
    setBusy(true); setErr(null);
    try {
      await api(`/api/b/${bid}/appointments`, { body: { customerId: cust?.id, newCustomer: cust?.id ? undefined : { name: cust!.name, phone: newPhone }, serviceIds: svcs, staffId: slot!.staffId || staff, start: slot!.start } });
      toast('התור נקבע ✓'); onDone(); onClose();
    } catch (e: any) { setErr(e.message + (e.data?.alternatives?.length ? ` · פנוי: ${e.data.alternatives.map((a: any) => fmtTime(a.start)).join(', ')}` : '')); } finally { setBusy(false); }
  }
  async function block() {
    setBusy(true); setErr(null);
    try { await api(`/api/b/${bid}/blocks`, { body: { resourceId: staff, start: new Date(blockStart).toISOString(), end: new Date(blockEnd).toISOString(), reason: reason || undefined } }); toast('הזמן נחסם'); onDone(); onClose(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  const staffList = cat.resources.filter((r) => r.kind === 'staff');
  return (
    <Sheet open={open} onClose={onClose} label="תור חדש">
      <div className="row gap8" role="tablist">
        <button role="tab" aria-selected={tab === 'appt'} className={`chip ${tab === 'appt' ? 'on' : ''}`} onClick={() => setTab('appt')}>תור</button>
        <button role="tab" aria-selected={tab === 'block'} className={`chip ${tab === 'block' ? 'on' : ''}`} onClick={() => setTab('block')}>חסימת זמן</button>
      </div>
      {!staffOnly && staffList.length > 1 && (
        <div className="row wrap gap8 mt16" role="radiogroup" aria-label="איש צוות">
          <button role="radio" aria-checked={!staff} className={`chip ${!staff ? 'on' : ''}`} onClick={() => { setStaff(null); setSlot(null); }}>{tab === 'block' ? 'כל העסק' : 'כל אחד'}</button>
          {staffList.map((r) => <button key={r.id} role="radio" aria-checked={staff === r.id} className={`chip ${staff === r.id ? 'on' : ''}`} onClick={() => { setStaff(r.id); setSlot(null); }}>{r.name}</button>)}
        </div>
      )}
      {tab === 'block' ? (
        <div className="col mt16">
          <div className="field"><label htmlFor="bs">מ-</label><input id="bs" type="datetime-local" className="input" value={blockStart} onChange={(e) => setBlockStart(e.target.value)} /></div>
          <div className="field"><label htmlFor="be">עד</label><input id="be" type="datetime-local" className="input" value={blockEnd} onChange={(e) => setBlockEnd(e.target.value)} /></div>
          <div className="field"><label htmlFor="br">סיבה</label><input id="br" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="הפסקה, סידורים…" /></div>
          {err && <p className="err" role="alert">{err}</p>}
          <button className="btn accent block" disabled={busy} onClick={block}>חסימה</button>
        </div>
      ) : (
        <div className="col mt16">
          {cust ? (
            <div className="row between panel"><span>{cust.name || 'לקוח/ה חדש/ה'}</span>{!preset?.customerId && <button className="link" onClick={() => setCust(null)}>החלפה</button>}</div>
          ) : (<>
            <div className="field"><label htmlFor="cq">לקוח/ה</label><input id="cq" className="input" placeholder="שם או טלפון" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></div>
            <div className="list">{(found.data?.customers || []).slice(0, 6).map((c: any) => <button key={c.id} className="item" style={{ background: 'none', border: 0, width: '100%', textAlign: 'start', cursor: 'pointer' }} onClick={() => setCust({ id: c.id, name: c.name })}><div className="w"><span>{c.name}</span><small className="ltr">{c.phone.replace('+972', '0')}</small></div></button>)}</div>
            {q.length >= 2 && <button className="link" onClick={() => setCust({ name: /\d/.test(q) ? '' : q })}>+ לקוח/ה חדש/ה{/\d/.test(q) ? '' : `: ${q}`}</button>}
          </>)}
          {cust && !cust.id && (<>
            <div className="field"><label htmlFor="nn">שם</label><input id="nn" className="input" value={cust.name} onChange={(e) => setCust({ ...cust, name: e.target.value })} /></div>
            <div className="field"><label htmlFor="phone">טלפון</label><PhoneInput value={newPhone} onChange={setNewPhone} /></div>
          </>)}
          <div className="field"><span className="small mu">שירות</span>
            <div className="row wrap gap8">{cat.services.filter((s) => !staff || s.performers.some((p: any) => p.resourceId === staff)).map((s) => <button key={s.id} className={`chip ${svcs.includes(s.id) ? 'on' : ''}`} aria-pressed={svcs.includes(s.id)} onClick={() => { setSvcs(svcs.includes(s.id) ? svcs.filter((x) => x !== s.id) : [...svcs, s.id]); }}>{s.name}</button>)}</div>
          </div>
          {slot ? <div className="row between panel"><span className="num">{new Date(slot.start).toLocaleDateString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'Asia/Jerusalem' })} · {fmtTime(slot.start)}</span><button className="link" onClick={() => setSlot(null)}>שינוי</button></div>
            : <><SlotPicker services={svcs} staffId={staff} override={override} onPick={setSlot} /><label className="check"><input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} /><span className="small">להציג גם שעות מחוץ לכללי ההזמנה האונליין</span></label></>}
          {err && <p className="err" role="alert">{err}</p>}
          <button className="btn accent block" disabled={busy || !svcs.length || !slot || !cust || (!cust.id && (!cust.name || !newPhone))} onClick={save}>קביעה</button>
        </div>
      )}
    </Sheet>
  );
}
