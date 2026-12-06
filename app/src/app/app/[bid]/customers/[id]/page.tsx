'use client';
import { use, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useBiz, STATUS } from '@/components/biz';
import { ApptSheet, NewApptSheet } from '@/components/appt';
import { useData, Skeleton, ErrorLine, api, shekel, fmtTime, useToast } from '@/components/ui';

export default function Customer({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { bid, isAdmin, cat } = useBiz();
  const c = useData(`/api/b/${bid}/customers/${id}`, [id]);
  const [open, setOpen] = useState<string | null>(null);
  const [neu, setNeu] = useState(false);
  const [edit, setEdit] = useState(false);
  const [notes, setNotes] = useState<string | null>(null);
  const toast = useToast(); const r = useRouter();
  if (c.loading && !c.data) return <main className="page"><Skeleton /></main>;
  if (c.error) return <main className="page"><ErrorLine error={c.error} /></main>;
  const cu = c.data.customer;
  const patch = async (body: any, ok = 'נשמר') => { try { await api(`/api/b/${bid}/customers/${id}`, { method: 'PATCH', body }); toast(ok); c.reload(); } catch (e: any) { toast(e.message); } };
  const upcoming = c.data.appointments.filter((a: any) => new Date(a.starts_at) > new Date() && !['cancelled'].includes(a.status));
  const past = c.data.appointments.filter((a: any) => !upcoming.includes(a));
  const visits = past.filter((a: any) => a.status === 'completed');
  const spent = visits.reduce((s: number, a: any) => s + a.paid, 0);
  return (
    <main className="page wide">
      <button className="link" onClick={() => r.back()}>→ חזרה</button>
      <div className="row between wrap">
        <div><h1>{cu.name}</h1><p className="mu ltr">{cu.phone.replace('+972', '0')}</p></div>
        <div className="row gap8 wrap">
          <a className="btn sm" href={`tel:${cu.phone}`}>התקשרות</a>
          <a className="btn sm" href={`https://wa.me/${cu.phone.replace('+', '')}`} target="_blank" rel="noreferrer">וואטסאפ</a>
          {(cat.me.role !== 'staff' || cat.me.canSelfBook) && <button className="btn accent sm" onClick={() => setNeu(true)}>+ תור</button>}
        </div>
      </div>
      <div className="row gap24 wrap mt24">
        <div><div className="big" style={{ fontSize: 48 }}>{visits.length}</div><p className="mu small">ביקורים</p></div>
        <div><div className="big" style={{ fontSize: 48 }}>{shekel(spent)}</div><p className="mu small">שולם</p></div>
        {c.data.debt > 0 && <div><div className="big amber" style={{ fontSize: 48 }}>{shekel(c.data.debt)}</div><p className="mu small">חוב פתוח</p></div>}
        {cu.no_show_count > 0 && <div><div className="big coral" style={{ fontSize: 48 }}>{cu.no_show_count}</div><p className="mu small">לא הגיע/ה</p></div>}
      </div>
      <div className="row wrap gap8 mt16">
        {cu.tags.map((t: string) => <span key={t} className="chip">{t}</span>)}
        {cu.marketing_consent ? <span className="chip teal">מאשר/ת דיוור</span> : <span className="chip">בלי דיוור</span>}
        {cu.flag && <span className={`chip ${cu.flag === 'blocked' ? 'coral' : 'amber'}`}>{cu.flag === 'blocked' ? 'חסום/ה' : 'מקדמה תמיד'}</span>}
      </div>
      <div className="field mt24"><label htmlFor="ni">הערות (רק הצוות רואה)</label><textarea id="ni" className="input" value={notes ?? cu.notes_internal ?? ''} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== null && notes !== (cu.notes_internal || '') && patch({ notes })} /></div>

      {upcoming.length > 0 && <><h2 className="mt24">תורים קרובים</h2><div className="list mt8">{upcoming.map((a: any) => <button key={a.id} className="item" style={{ background: 'none', border: 0, width: '100%', textAlign: 'start', cursor: 'pointer' }} onClick={() => setOpen(a.id)}><span className="t" style={{ width: 90 }}>{new Date(a.starts_at).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })} {fmtTime(a.starts_at)}</span><div className="w"><span>{a.services}</span></div><span className={`small ${STATUS[a.status]?.c}`}>{STATUS[a.status]?.t}</span></button>)}</div></>}
      <h2 className="mt24">היסטוריה</h2>
      <div className="list mt8">{past.length === 0 ? <p className="empty">אין עדיין</p> : past.map((a: any) => <button key={a.id} className="item" style={{ background: 'none', border: 0, width: '100%', textAlign: 'start', cursor: 'pointer' }} onClick={() => setOpen(a.id)}><span className="t" style={{ width: 90 }}>{new Date(a.starts_at).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit' })}</span><div className="w"><span>{a.services}</span><small>{a.notes}</small></div><span className={`small ${STATUS[a.status]?.c}`}>{a.status === 'completed' ? (a.paid < a.price_agorot ? `חוב ${shekel(a.price_agorot - a.paid)}` : shekel(a.paid)) : STATUS[a.status]?.t}</span></button>)}</div>

      {c.data.forms.length > 0 && <><h2 className="mt24">טפסים</h2><div className="list mt8">{c.data.forms.map((f: any) => <details key={f.id}><summary style={{ cursor: 'pointer', minHeight: 44 }}>{f.name} · {new Date(f.acceptedAt).toLocaleDateString('he-IL')}{f.locked ? ' 🔒' : ''}</summary>{f.locked ? <p className="mu small">הצהרת בריאות: רק בעל/ת העסק או מי שקיבל/ה הרשאה רואים.</p> : <div className="list small">{Object.entries(f.answers || {}).map(([k, v]) => <div key={k} className="row between"><span className="mu">{k}</span><span>{String(v)}</span></div>)}</div>}</details>)}</div></>}
      {c.data.files.length > 0 && <><h2 className="mt24">קבצים</h2><div className="list mt8">{c.data.files.map((f: any) => <a key={f.id} className="item" href={`/api/b/${bid}/files/${f.id}`} target="_blank" rel="noreferrer"><div className="w"><span>{f.name}</span><small>{new Date(f.created_at).toLocaleDateString('he-IL')}</small></div></a>)}</div></>}
      <label className="btn sm mt16" style={{ cursor: 'pointer' }}>+ קובץ / תמונה<input type="file" className="sr" onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; const fd = new FormData(); fd.append('file', file); const res = await fetch(`/api/b/${bid}/customers/${id}/files`, { method: 'POST', body: fd }); const d = await res.json(); toast(res.ok ? 'הקובץ נשמר' : d.message); c.reload(); }} /></label>

      <details className="mt24" open={edit} onToggle={(e) => setEdit((e.target as HTMLDetailsElement).open)}>
        <summary className="mu" style={{ cursor: 'pointer', minHeight: 44 }}>פרטים והגדרות</summary>
        <EditCustomer cu={cu} onSave={patch} isAdmin={isAdmin} staffOnly={cat.me.role === 'staff'} />
        <h3 className="mt24">הסכמות</h3>
        <div className="list small">{c.data.consents.map((x: any, i: number) => <div key={i} className="row between"><span>{x.kind === 'marketing' ? 'דיוור' : x.kind === 'cancellation_policy' ? 'מדיניות ביטול' : x.kind} · {x.granted ? 'אישר/ה' : 'ביטל/ה'}</span><span className="mu tiny">{x.channel} · {new Date(x.created_at).toLocaleString('he-IL')}</span></div>)}</div>
        {isAdmin && <button className="btn danger sm mt24" onClick={async () => { if (!confirm('למחוק את הלקוח/ה? הפרטים האישיים יימחקו, היסטוריית התורים נשמרת בעילום שם.')) return; await api(`/api/b/${bid}/customers/${id}`, { method: 'DELETE' }); r.replace(`/app/${bid}/customers`); }}>מחיקת לקוח/ה</button>}
      </details>
      <ApptSheet id={open} onClose={() => setOpen(null)} onChanged={c.reload} />
      <NewApptSheet open={neu} onClose={() => setNeu(false)} onDone={c.reload} preset={{ customerId: id, customerName: cu.name }} />
    </main>
  );
}

function EditCustomer({ cu, onSave, isAdmin, staffOnly }: { cu: any; onSave: (b: any) => void; isAdmin: boolean; staffOnly: boolean }) {
  const [f, setF] = useState({ name: cu.name, phone: cu.phone.replace('+972', '0'), email: cu.email || '', tags: cu.tags.join(', '), lang: cu.lang });
  return (
    <form className="col mt16" onSubmit={(e) => { e.preventDefault(); onSave({ name: f.name, ...(staffOnly ? {} : { phone: f.phone }), email: f.email || null, tags: f.tags.split(',').map((t: string) => t.trim()).filter(Boolean), lang: f.lang }); }}>
      <div className="field"><label htmlFor="en">שם</label><input id="en" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
      {!staffOnly && <div className="field"><label htmlFor="ep">טלפון</label><input id="ep" className="input ltr" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>}
      <div className="field"><label htmlFor="ee">אימייל</label><input id="ee" type="email" className="input ltr" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
      <div className="field"><label htmlFor="et">תגיות (מופרדות בפסיק)</label><input id="et" className="input" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} /></div>
      <div className="field"><label htmlFor="el">שפת הודעות</label><select id="el" className="input" value={f.lang} onChange={(e) => setF({ ...f, lang: e.target.value })}><option value="he">עברית</option><option value="ar">ערבית</option><option value="en">אנגלית</option><option value="ru">רוסית</option></select></div>
      <button className="btn">שמירה</button>
      {isAdmin && <div className="row wrap gap8">
        <button type="button" className={`chip ${cu.flag === 'require_deposit' ? 'on' : ''}`} onClick={() => onSave({ flag: cu.flag === 'require_deposit' ? null : 'require_deposit' })}>תמיד לבקש מקדמה</button>
        <button type="button" className={`chip ${cu.flag === 'blocked' ? 'on' : ''}`} onClick={() => onSave({ flag: cu.flag === 'blocked' ? null : 'blocked' })}>חסימה מהזמנה אונליין</button>
        <button type="button" className={`chip ${cu.marketing_consent ? 'on' : ''}`} onClick={() => onSave({ marketingConsent: !cu.marketing_consent })}>מאשר/ת דיוור</button>
      </div>}
    </form>
  );
}
