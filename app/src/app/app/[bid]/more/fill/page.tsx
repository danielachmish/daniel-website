'use client';
import { useState } from 'react';
import { useBiz, useLive, PageHead } from '@/components/biz';
import { useData, Skeleton, api, useToast, fmtTime, shekel, Sheet, minToHHMM } from '@/components/ui';

const REASON: Record<string, string> = { waitlist: 'ברשימת המתנה', earlier: 'רוצה להקדים', regular: 'לקוח/ה קבוע/ה' };
const OST: Record<string, string> = { queued: 'בתור', sent: 'נשלחה הצעה', accepted: 'קבע/ה ✓', declined: 'סירב/ה', expired: 'לא ענה/תה', cancelled: '—' };

export default function Fill() {
  const { bid, cat } = useBiz();
  const freed = useLive(`/api/b/${bid}/freed`);
  const wl = useLive(`/api/b/${bid}/waitlist`);
  const mc = useData(`/api/b/${bid}/missed-calls`);
  const [hole, setHole] = useState(false);
  const [h, setH] = useState({ serviceId: '', staffId: '', start: '' });
  const toast = useToast();
  async function openHole() {
    try { await api(`/api/b/${bid}/freed`, { body: { serviceId: h.serviceId, staffId: h.staffId || null, start: new Date(h.start).toISOString() } }); toast('ההצעה יצאה לממתינים'); setHole(false); freed.reload(); } catch (e: any) { toast(e.message); }
  }
  const staff = cat.resources.filter((r: any) => r.kind === 'staff');
  return (
    <main className="page wide">
      <PageHead title="מקומות פנויים" sub="ביטול? המערכת מציעה את השעה לבא בתור. הראשון שמאשר מקבל." actions={<button className="btn accent sm" onClick={() => setHole(true)}>יש לי חור ביומן</button>} />
      {freed.loading && !freed.data ? <Skeleton /> : (
        <div className="list">{freed.data?.slots.length === 0 ? <p className="empty">אין כרגע מקומות שהתפנו</p> : freed.data?.slots.map((f: any) => (
          <div key={f.id} className="col gap8">
            <div className="row between wrap">
              <div><span className="num">{new Date(f.starts_at).toLocaleDateString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric' })} {fmtTime(f.starts_at)}</span> · {f.service_name || 'שירות'}{f.staff_name ? ` · ${f.staff_name}` : ''}</div>
              <span className={`chip ${f.status === 'filled' ? 'teal' : f.status === 'open' ? 'amber' : ''}`}>{f.status === 'filled' ? `התמלא ✓ ${shekel(f.value_agorot)}` : f.status === 'open' ? 'פתוח' : f.status === 'expired' ? 'עבר' : 'בוטל'}</span>
            </div>
            {f.offers?.length > 0 && <div className="row wrap gap8 small">{f.offers.map((o: any, i: number) => <span key={i} className={`chip tiny ${o.status === 'accepted' ? 'teal' : o.status === 'sent' ? 'amber' : ''}`}>{o.customer} · {REASON[o.reason]} · {OST[o.status]}</span>)}</div>}
            {f.status === 'open' && <div className="row gap8">{!f.offers?.length && <button className="btn sm" onClick={async () => { await api(`/api/b/${bid}/freed/${f.id}/offer`, { method: 'POST' }); freed.reload(); }}>להציע עכשיו</button>}<button className="link" onClick={async () => { await api(`/api/b/${bid}/freed/${f.id}`, { method: 'DELETE' }); freed.reload(); }}>לסגור</button></div>}
            {f.status === 'open' && !f.offers?.length && <p className="hint">אין כרגע ממתינים מתאימים. אפשר לפרסם בסטטוס.</p>}
          </div>))}</div>
      )}
      <h2 className="mt40">רשימת המתנה</h2>
      {wl.data?.entries.length === 0 ? <p className="empty">אין ממתינים. לקוחות נרשמים מדף העסק כשאין מקום.</p> : (
        <div className="list mt8">{wl.data?.entries.map((w: any) => (
          <div key={w.id} className="item"><div className="w"><span>{w.customer_name} · {w.service_name}</span><small>{new Date(w.day + 'T12:00:00').toLocaleDateString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric' })}{w.from_min > 0 || w.to_min < 1440 ? ` · ${minToHHMM(w.from_min)}–${minToHHMM(w.to_min)}` : ''}{w.staff_name ? ` · ${w.staff_name}` : ''}</small></div>
            <a className="btn sm" href={`tel:${w.customer_phone}`}>להתקשר</a><button className="link" onClick={async () => { await api(`/api/b/${bid}/waitlist/${w.id}`, { method: 'DELETE' }); wl.reload(); }}>הסרה</button></div>))}</div>
      )}
      <h2 className="mt40">שיחות שלא נענו</h2>
      <p className="mu small">כל שיחה שלא נענתה מקבלת מיד הודעת וואטסאפ עם קישור לקביעת תור.</p>
      {mc.data?.calls.length === 0 ? <p className="empty">אין שיחות שלא נענו. כדי להפעיל: הגדרות ← חיבורים.</p> : (
        <div className="list mt8">{mc.data?.calls.map((c: any) => (
          <div key={c.id} className="item"><div className="w"><span>{c.customer_name || <span className="ltr">{c.caller_phone.replace('+972', '0')}</span>}</span><small>{new Date(c.called_at).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })} · {c.whatsapp_sent ? 'נשלח וואטסאפ' : 'לא נשלח'}</small></div>
            {c.converted_appointment_id ? <span className="teal small">קבע/ה תור ✓ {c.converted_value ? shekel(c.converted_value) : ''}</span> : <a className="btn sm" href={`tel:${c.caller_phone}`}>לחזור</a>}</div>))}</div>
      )}
      <Sheet open={hole} onClose={() => setHole(false)} label="מקום פנוי">
        <div className="col">
          <h2>יש לי חור ביומן</h2>
          <div className="field"><label htmlFor="hs">שירות</label><select id="hs" className="input" value={h.serviceId} onChange={(e) => setH({ ...h, serviceId: e.target.value })}><option value="">בחירה…</option>{cat.services.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
          {staff.length > 1 && <div className="field"><label htmlFor="hst">אצל</label><select id="hst" className="input" value={h.staffId} onChange={(e) => setH({ ...h, staffId: e.target.value })}><option value="">כל אחד</option>{staff.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>}
          <div className="field"><label htmlFor="ht">מתי</label><input id="ht" type="datetime-local" className="input" value={h.start} onChange={(e) => setH({ ...h, start: e.target.value })} /></div>
          <button className="btn accent block" disabled={!h.serviceId || !h.start} onClick={openHole}>להציע לממתינים</button>
        </div>
      </Sheet>
    </main>
  );
}
