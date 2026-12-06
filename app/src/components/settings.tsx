'use client';
import { useEffect, useState } from 'react';
import { useBiz } from './biz';
import { api, useData, Skeleton, Sheet, useToast, shekel, PhoneInput, minToHHMM } from './ui';
import { ShareKit, HomeScreenPreview } from './share';

const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const hh = (m: number) => minToHHMM(m);
const toMin = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + (m || 0); };
const Num = ({ id, label, value, onChange, hint, min = 0, max, step = 1 }: { id: string; label: string; value: number; onChange: (v: number) => void; hint?: string; min?: number; max?: number; step?: number }) => (
  <div className="field"><label htmlFor={id}>{label}</label><input id={id} className="input num" type="number" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />{hint && <span className="hint">{hint}</span>}</div>
);
const Toggle = ({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) => (
  <label className="check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{label}{hint && <span className="hint" style={{ display: 'block' }}>{hint}</span>}</span></label>
);

// ---------------- שירותים ----------------
function Services() {
  const { bid, cat, reloadCat } = useBiz();
  const toast = useToast();
  const [edit, setEdit] = useState<any>(null);
  const staff = cat.resources.filter((r: any) => r.kind === 'staff');
  const rooms = cat.resources.filter((r: any) => r.kind !== 'staff');
  const blank = { name: '', category: '', description: '', durationMin: 30, bufferAfterMin: 0, bufferBeforeMin: 0, price: 0, priceType: 'fixed', deposit: 0, visible: true, formId: null, performers: staff.map((s: any) => s.id), requirements: [] as string[] };
  const open = (s?: any) => setEdit(s ? { id: s.id, name: s.name, category: s.category || '', description: s.description || '', durationMin: s.duration_min, bufferAfterMin: s.buffer_after_min, bufferBeforeMin: s.buffer_before_min, price: s.price_agorot / 100, priceType: s.price_type, deposit: s.deposit_agorot / 100, visible: s.visible, formId: s.form_id, performers: s.performers.map((p: any) => p.resourceId), requirements: s.requirements } : blank);
  async function save() {
    const b = { name: edit.name, category: edit.category || null, description: edit.description || null, durationMin: edit.durationMin, bufferAfterMin: edit.bufferAfterMin, bufferBeforeMin: edit.bufferBeforeMin, priceAgorot: Math.round(edit.price * 100), priceType: edit.priceType, depositAgorot: Math.round(edit.deposit * 100), visible: edit.visible, formId: edit.formId || null, performers: edit.performers.map((id: string) => ({ resourceId: id })), requirements: edit.requirements };
    try { await api(`/api/b/${bid}/services${edit.id ? '/' + edit.id : ''}`, { method: edit.id ? 'PUT' : 'POST', body: b }); toast('נשמר ✓'); setEdit(null); reloadCat(); } catch (e: any) { toast(e.message); }
  }
  async function move(i: number, dir: number) { const ids = cat.services.map((s: any) => s.id); const j = i + dir; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; await api(`/api/b/${bid}/services/reorder`, { body: { ids } }); reloadCat(); }
  return (
    <div>
      <div className="list">{cat.services.map((s: any, i: number) => (
        <div key={s.id} className="item">
          <div className="col gap4"><button className="iconbtn" style={{ width: 32, height: 32 }} aria-label="למעלה" onClick={() => move(i, -1)}>↑</button></div>
          <button className="w" style={{ background: 'none', border: 0, textAlign: 'start', cursor: 'pointer' }} onClick={() => open(s)}><span>{s.name}{!s.visible && <span className="mu small"> · פנימי</span>}</span><small>{s.duration_min} דק׳ · {shekel(s.price_agorot)}{s.deposit_agorot ? ` · מקדמה ${shekel(s.deposit_agorot)}` : ''}</small></button>
          <button className="link" onClick={() => open(s)}>עריכה</button>
        </div>))}</div>
      <button className="btn accent mt16" onClick={() => open()}>+ שירות</button>
      <Sheet open={!!edit} onClose={() => setEdit(null)} label="שירות">
        {edit && <form className="col" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <h2>{edit.id ? 'עריכת שירות' : 'שירות חדש'}</h2>
          <div className="field"><label htmlFor="sn">שם</label><input id="sn" className="input" required value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
          <div className="row gap8"><div className="grow"><Num id="sd" label="משך (דקות)" min={5} max={720} step={5} value={edit.durationMin} onChange={(v) => setEdit({ ...edit, durationMin: v })} /></div><div className="grow"><Num id="sp" label="מחיר (₪)" value={edit.price} onChange={(v) => setEdit({ ...edit, price: v })} /></div></div>
          <div className="field"><label htmlFor="pt">סוג מחיר</label><select id="pt" className="input" value={edit.priceType} onChange={(e) => setEdit({ ...edit, priceType: e.target.value })}><option value="fixed">קבוע</option><option value="from">החל מ-</option></select></div>
          <Num id="sdep" label="מקדמה (₪)" value={edit.deposit} onChange={(v) => setEdit({ ...edit, deposit: v })} hint="0 = בלי מקדמה. הלקוח משלם בקישור והשעה נשמרת לו בינתיים." />
          <Num id="sba" label="זמן הפסקה אחרי (דקות)" max={240} step={5} value={edit.bufferAfterMin} onChange={(v) => setEdit({ ...edit, bufferAfterMin: v })} hint="ניקיון, ייבוש, התארגנות. לא מוצג ללקוח." />
          <div className="field"><label htmlFor="sdesc">תיאור (לא חובה)</label><input id="sdesc" className="input" value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></div>
          {staff.length > 1 && <div className="field"><span className="small mu">מי מבצע/ת</span><div className="row wrap gap8">{staff.map((r: any) => { const on = edit.performers.includes(r.id); return <button type="button" key={r.id} aria-pressed={on} className={`chip ${on ? 'on' : ''}`} onClick={() => setEdit({ ...edit, performers: on ? edit.performers.filter((x: string) => x !== r.id) : [...edit.performers, r.id] })}>{r.name}</button>; })}</div></div>}
          {rooms.length > 0 && <div className="field"><span className="small mu">צריך גם</span><div className="row wrap gap8">{rooms.map((r: any) => { const on = edit.requirements.includes(r.id); return <button type="button" key={r.id} aria-pressed={on} className={`chip ${on ? 'on' : ''}`} onClick={() => setEdit({ ...edit, requirements: on ? edit.requirements.filter((x: string) => x !== r.id) : [...edit.requirements, r.id] })}>{r.name}</button>; })}</div></div>}
          {cat.forms.length > 0 && <div className="field"><label htmlFor="sf">טופס לפני התור</label><select id="sf" className="input" value={edit.formId || ''} onChange={(e) => setEdit({ ...edit, formId: e.target.value || null })}><option value="">בלי</option>{cat.forms.map((f: any) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></div>}
          <Toggle label="מוצג ללקוחות להזמנה אונליין" checked={edit.visible} onChange={(v) => setEdit({ ...edit, visible: v })} />
          <button className="btn accent block">שמירה</button>
          {edit.id && <button type="button" className="btn danger" onClick={async () => { if (!confirm('למחוק את השירות? תורים קיימים לא ייפגעו.')) return; await api(`/api/b/${bid}/services/${edit.id}`, { method: 'DELETE' }); setEdit(null); reloadCat(); }}>מחיקה</button>}
        </form>}
      </Sheet>
      <Forms />
    </div>
  );
}

function Forms() {
  const { bid, cat, reloadCat } = useBiz();
  const toast = useToast();
  const [f, setF] = useState<any>(null);
  async function save() { try { await api(`/api/b/${bid}/forms${f.id ? '/' + f.id : ''}`, { method: f.id ? 'PUT' : 'POST', body: { name: f.name, isHealth: f.isHealth, fields: f.fields } }); toast('נשמר'); setF(null); reloadCat(); } catch (e: any) { toast(e.message); } }
  return (
    <section className="mt40"><h2>טפסים והצהרות</h2><p className="mu small">טופס שהלקוח ממלא בהזמנה (למשל הצהרת בריאות). הצהרות בריאות נשמרות מוצפנות, ורק הבעלים רואה.</p>
      <div className="list mt8">{cat.forms.map((x: any) => <button key={x.id} className="item" style={{ background: 'none', border: 0, width: '100%', textAlign: 'start', cursor: 'pointer' }} onClick={() => setF({ id: x.id, name: x.name, isHealth: x.is_health, fields: x.fields })}><div className="w"><span>{x.name}</span><small>{x.fields.length} שאלות{x.is_health ? ' · בריאות' : ''}</small></div></button>)}</div>
      <button className="btn mt16" onClick={() => setF({ name: '', isHealth: true, fields: [{ id: 'q1', label: '', type: 'yesno', required: true }] })}>+ טופס</button>
      <Sheet open={!!f} onClose={() => setF(null)} label="טופס">{f && <div className="col">
        <div className="field"><label htmlFor="fn">שם הטופס</label><input id="fn" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <Toggle label="הצהרת בריאות (מוצפן, גישה מוגבלת)" checked={f.isHealth} onChange={(v) => setF({ ...f, isHealth: v })} />
        {f.fields.map((q: any, i: number) => <div key={q.id} className="panel col gap8">
          <input className="input" aria-label={`שאלה ${i + 1}`} placeholder="השאלה" value={q.label} onChange={(e) => setF({ ...f, fields: f.fields.map((x: any, j: number) => j === i ? { ...x, label: e.target.value } : x) })} />
          <div className="row gap8"><select className="input" aria-label="סוג" value={q.type} onChange={(e) => setF({ ...f, fields: f.fields.map((x: any, j: number) => j === i ? { ...x, type: e.target.value } : x) })}><option value="yesno">כן / לא</option><option value="text">טקסט חופשי</option><option value="check">תיבת אישור</option></select>
            <Toggle label="חובה" checked={q.required} onChange={(v) => setF({ ...f, fields: f.fields.map((x: any, j: number) => j === i ? { ...x, required: v } : x) })} /><button className="link" onClick={() => setF({ ...f, fields: f.fields.filter((_: any, j: number) => j !== i) })}>הסרה</button></div>
        </div>)}
        <button className="btn sm" onClick={() => setF({ ...f, fields: [...f.fields, { id: 'q' + Date.now().toString(36), label: '', type: 'yesno', required: false }] })}>+ שאלה</button>
        <button className="btn accent block" disabled={!f.name || f.fields.some((q: any) => !q.label)} onClick={save}>שמירה</button>
      </div>}</Sheet>
    </section>
  );
}

// ---------------- צוות ----------------
const ROLE: Record<string, string> = { owner: 'בעלים', manager: 'מנהל/ת', reception: 'קבלה', staff: 'צוות' };
function Team() {
  const { bid, cat, reloadCat } = useBiz();
  const t = useData(`/api/b/${bid}/team`);
  const toast = useToast();
  const [add, setAdd] = useState(false);
  const [f, setF] = useState({ name: '', phone: '', role: 'staff', bookable: true, canSelfBook: true });
  const [room, setRoom] = useState({ name: '', quantity: 1 });
  const owner = cat.me.role === 'owner';
  const patch = async (id: string, b: any) => { try { await api(`/api/b/${bid}/team/${id}`, { method: 'PATCH', body: b }); t.reload(); reloadCat(); toast('עודכן'); } catch (e: any) { toast(e.message); } };
  async function invite() { try { const r = await api(`/api/b/${bid}/team`, { body: f }); toast('ההזמנה נשלחה ב-SMS'); setAdd(false); t.reload(); reloadCat(); try { await navigator.clipboard.writeText(r.inviteLink); } catch {} } catch (e: any) { toast(e.message); } }
  if (!t.data) return <Skeleton />;
  return (
    <div>
      <div className="list">{t.data.team.filter((m: any) => m.active).map((m: any) => (
        <div key={m.id} className="col gap8">
          <div className="row between"><div><span>{m.display_name}</span> <span className="mu small">· {ROLE[m.role]}{!m.joined ? ' · טרם הצטרף/ה' : ''}</span></div>
            {m.role !== 'owner' && <select className="input" style={{ width: 130, minHeight: 40 }} aria-label="תפקיד" value={m.role} onChange={(e) => patch(m.id, { role: e.target.value })}>{['manager', 'reception', 'staff'].filter((r) => owner || r !== 'manager').map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}</select>}</div>
          {m.role !== 'owner' && <div className="row wrap gap8">
            <button className={`chip ${m.can_self_book ? 'on' : ''}`} aria-pressed={m.can_self_book} onClick={() => patch(m.id, { canSelfBook: !m.can_self_book })}>יכול/ה לקבוע ולשנות תורים</button>
            {owner && <button className={`chip ${m.health_access ? 'on' : ''}`} aria-pressed={m.health_access} onClick={() => patch(m.id, { healthAccess: !m.health_access })}>גישה להצהרות בריאות</button>}
            {m.inviteLink && <button className="chip" onClick={async () => { try { await navigator.clipboard.writeText(m.inviteLink); toast('קישור ההזמנה הועתק'); } catch { toast(m.inviteLink); } }}>העתקת קישור הזמנה</button>}
            <button className="link" onClick={() => confirm(`להסיר את ${m.display_name}? הגישה תיחסם מיד.`) && patch(m.id, { active: false })}>הסרה</button>
          </div>}
        </div>))}</div>
      <p className="hint mt8">צוות רואה רק את התורים והלקוחות שלו. קבלה רואה את כל היומן בלי דוחות וכסף. מנהל רואה הכול חוץ מייצוא ויומן פעולות.</p>
      <button className="btn accent mt16" onClick={() => setAdd(true)}>+ הזמנת איש צוות</button>
      <h2 className="mt40">חדרים וציוד</h2>
      <p className="mu small">משאב משותף (חדר, מכשיר, מגרש). המערכת לא תקבע יותר תורים במקביל ממה שיש.</p>
      <div className="list mt8">{cat.resources.filter((r: any) => r.kind !== 'staff').map((r: any) => <div key={r.id} className="row between"><span>{r.name} · {r.quantity}</span><button className="link" onClick={async () => { await api(`/api/b/${bid}/resources/${r.id}`, { method: 'PATCH', body: { active: false } }); reloadCat(); }}>הסרה</button></div>)}</div>
      <form className="row gap8 mt8" onSubmit={async (e) => { e.preventDefault(); await api(`/api/b/${bid}/resources`, { body: { kind: 'room', name: room.name, quantity: room.quantity } }); setRoom({ name: '', quantity: 1 }); reloadCat(); }}>
        <input className="input grow" aria-label="שם" placeholder="למשל: חדר טיפולים" value={room.name} onChange={(e) => setRoom({ ...room, name: e.target.value })} />
        <input className="input" style={{ width: 80 }} type="number" min={1} max={100} aria-label="כמות" value={room.quantity} onChange={(e) => setRoom({ ...room, quantity: +e.target.value })} />
        <button className="btn" disabled={!room.name}>הוספה</button>
      </form>
      <Sheet open={add} onClose={() => setAdd(false)} label="הזמנת איש צוות"><div className="col">
        <h2>הזמנת איש צוות</h2>
        <div className="field"><label htmlFor="tn">שם</label><input id="tn" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div className="field"><label htmlFor="phone">טלפון</label><PhoneInput value={f.phone} onChange={(v) => setF({ ...f, phone: v })} /></div>
        <div className="row wrap gap8" role="radiogroup" aria-label="תפקיד">{['staff', 'reception', ...(owner ? ['manager'] : [])].map((r) => <button key={r} role="radio" aria-checked={f.role === r} className={`chip ${f.role === r ? 'on' : ''}`} onClick={() => setF({ ...f, role: r })}>{ROLE[r]}</button>)}</div>
        <Toggle label="מקבל/ת תורים (יומן משלו/ה)" checked={f.bookable} onChange={(v) => setF({ ...f, bookable: v })} />
        <Toggle label="יכול/ה לקבוע ולשנות תורים" checked={f.canSelfBook} onChange={(v) => setF({ ...f, canSelfBook: v })} />
        <button className="btn accent block" disabled={!f.name || !f.phone} onClick={invite}>שליחת הזמנה</button>
      </div></Sheet>
    </div>
  );
}

// ---------------- שעות ----------------
function Hours() {
  const { bid, cat, reloadCat, isAdmin } = useBiz();
  const toast = useToast();
  const staff = cat.resources.filter((r: any) => r.kind === 'staff');
  const [who, setWho] = useState<string | null>(isAdmin ? null : cat.me.staffResourceId);
  const own = cat.rules.filter((r: any) => (r.resource_id || null) === who);
  const [rules, setRules] = useState<{ weekday: number; startMin: number; endMin: number }[]>([]);
  const [custom, setCustom] = useState(false);
  useEffect(() => { setRules(own.map((r: any) => ({ weekday: r.weekday, startMin: r.start_min, endMin: r.end_min }))); setCustom(!who || own.length > 0); }, [who, cat.rules]); // eslint-disable-line
  async function save(list = rules) { try { await api(`/api/b/${bid}/hours`, { method: 'PUT', body: { resourceId: who, rules: list } }); toast('השעות נשמרו'); reloadCat(); } catch (e: any) { toast(e.message); } }
  return (
    <div>
      {isAdmin && staff.length > 0 && <div className="row wrap gap8"><button className={`chip ${!who ? 'on' : ''}`} onClick={() => setWho(null)}>שעות העסק</button>{staff.map((s: any) => <button key={s.id} className={`chip ${who === s.id ? 'on' : ''}`} onClick={() => setWho(s.id)}>{s.name}</button>)}</div>}
      {who && !custom ? (<div className="mt16"><p className="mu">עובד/ת לפי שעות העסק.</p><button className="btn mt8" onClick={() => { setCustom(true); setRules(cat.rules.filter((r: any) => !r.resource_id).map((r: any) => ({ weekday: r.weekday, startMin: r.start_min, endMin: r.end_min }))); }}>הגדרת שעות אישיות</button></div>) : (
        <div className="list mt16">{[0, 1, 2, 3, 4, 5, 6].map((wd) => {
          const day = rules.filter((r) => r.weekday === wd);
          return <div key={wd} className="row wrap gap8">
            <span style={{ width: 64 }}>{DAYS[wd]}</span>
            {day.length === 0 ? <span className="mu grow">סגור</span> : <div className="col gap8 grow">{day.map((r) => { const i = rules.indexOf(r); return <div key={i} className="row gap8">
              <input type="time" className="input" style={{ width: 120, minHeight: 40 }} aria-label={`${DAYS[wd]} פתיחה`} value={hh(r.startMin)} onChange={(e) => setRules(rules.map((x, j) => j === i ? { ...x, startMin: toMin(e.target.value) } : x))} />–
              <input type="time" className="input" style={{ width: 120, minHeight: 40 }} aria-label={`${DAYS[wd]} סגירה`} value={hh(r.endMin)} onChange={(e) => setRules(rules.map((x, j) => j === i ? { ...x, endMin: toMin(e.target.value) } : x))} />
              <button className="link" aria-label="הסרה" onClick={() => setRules(rules.filter((_, j) => j !== i))}>✕</button></div>; })}</div>}
            <button className="link" onClick={() => setRules([...rules, { weekday: wd, startMin: day.length ? day.at(-1)!.endMin + 60 : 540, endMin: day.length ? Math.min(1440, day.at(-1)!.endMin + 240) : 1080 }])}>{day.length ? '+ משמרת' : '+ פתוח'}</button>
          </div>;
        })}</div>
      )}
      {(custom || !who) && <div className="row gap8 mt16"><button className="btn accent" onClick={() => save()}>שמירה</button>{who && <button className="link" onClick={() => { setCustom(false); save([]); }}>לחזור לשעות העסק</button>}</div>}
      <p className="hint mt16">חופשה או יום חופש: ביומן ← &quot;+ תור&quot; ← חסימת זמן. חגים ושבת נסגרים אוטומטית (אפשר לשנות בכללי ההזמנה).</p>
    </div>
  );
}

// ---------------- כללים ומדיניות ----------------
function Policies() {
  const { bid } = useBiz();
  const s = useData(`/api/b/${bid}/settings`);
  const toast = useToast();
  const [x, setX] = useState<any>(null);
  useEffect(() => { if (s.data) setX(structuredClone(s.data.settings)); }, [s.data]);
  if (!x) return <Skeleton />;
  const up = (k: string, v: any) => setX({ ...x, [k]: typeof v === 'object' && !Array.isArray(v) ? { ...x[k], ...v } : v });
  async function save() { try { const r = await api(`/api/b/${bid}/settings`, { method: 'PATCH', body: { booking: x.booking, closedShabbat: x.closedShabbat, cancel: x.cancel, deposit: x.deposit, reminders: x.reminders, fill: x.fill } }); toast('נשמר ✓'); if (r.note) toast(r.note); s.reload(); } catch (e: any) { toast(e.message); } }
  return (
    <form className="col" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <h2>הזמנה אונליין</h2>
      <Toggle label="לקוחות יכולים לקבוע לבד (דף העסק ווואטסאפ)" checked={x.booking.selfBooking} onChange={(v) => up('booking', { selfBooking: v })} />
      <div className="field"><label htmlFor="ap">אישור תורים</label><select id="ap" className="input" value={x.booking.approval} onChange={(e) => up('booking', { approval: e.target.value })}><option value="none">נקבע מיד</option><option value="new">לקוחות חדשים צריכים אישור שלי</option><option value="all">כל תור צריך אישור שלי</option></select></div>
      <Toggle label="רק לקוחות קיימים יכולים לקבוע אונליין" checked={x.booking.existingOnly} onChange={(v) => up('booking', { existingOnly: v })} />
      <Num id="mn" label="הכי מאוחר לקבוע (דקות לפני התור)" value={x.booking.minNoticeMin} onChange={(v) => up('booking', { minNoticeMin: v })} />
      <Num id="ma" label="הכי רחוק קדימה (ימים)" min={1} max={365} value={x.booking.maxAdvanceDays} onChange={(v) => up('booking', { maxAdvanceDays: v })} />
      <div className="field"><label htmlFor="st">מרווח בין שעות מוצעות</label><select id="st" className="input" value={x.booking.slotStepMin} onChange={(e) => up('booking', { slotStepMin: +e.target.value })}>{[5, 10, 15, 20, 30, 60].map((m) => <option key={m} value={m}>{m} דקות</option>)}</select></div>
      <Toggle label="להמליץ על שעות שלא משאירות חורים ביומן" checked={x.booking.avoidGaps} onChange={(v) => up('booking', { avoidGaps: v })} />
      <Toggle label="סגור בשבת ובחגים (לפי זמני העיר)" checked={x.closedShabbat} onChange={(v) => up('closedShabbat', v)} />
      <h2 className="mt24">ביטולים</h2>
      <Num id="cw" label="ביטול ללא עלות עד (שעות לפני)" max={168} value={x.cancel.windowHours} onChange={(v) => up('cancel', { windowHours: v })} />
      <Num id="cf" label="דמי ביטול מאוחר (₪)" max={100} value={x.cancel.lateFeeAgorot / 100} onChange={(v) => up('cancel', { lateFeeAgorot: Math.round(v * 100) })} hint={s.data.maxLegalFeeNote} />
      <div className="field"><label htmlFor="pt2">נוסח המדיניות (לא חובה)</label><textarea id="pt2" className="input" value={x.cancel.policyText} placeholder={s.data.policyText} onChange={(e) => up('cancel', { policyText: e.target.value })} /></div>
      <h2 className="mt24">מקדמה</h2>
      <Num id="dh" label="כמה זמן לשמור שעה עד תשלום (דקות)" min={5} max={120} value={x.deposit.holdMinutes} onChange={(v) => up('deposit', { holdMinutes: v })} />
      <Toggle label="לבקש מקדמה מכל לקוח/ה חדש/ה" checked={x.deposit.requireForNew} onChange={(v) => up('deposit', { requireForNew: v })} hint="הסכום נקבע בכל שירות" />
      <h2 className="mt24">תזכורות</h2>
      <div className="field"><span className="small mu">מתי לשלוח</span><div className="row wrap gap8">{[48, 24, 12, 3, 2, 1].map((h) => { const on = x.reminders.hoursBefore.includes(h); return <button type="button" key={h} aria-pressed={on} className={`chip ${on ? 'on' : ''}`} onClick={() => up('reminders', { hoursBefore: on ? x.reminders.hoursBefore.filter((y: number) => y !== h) : [...x.reminders.hoursBefore, h].sort((a: number, b: number) => b - a).slice(0, 3) })}>{h} שעות לפני</button>; })}</div></div>
      <Num id="cd" label="לסמן לי מי שלא אישר/ה הגעה (שעות לפני)" min={1} max={48} value={x.reminders.confirmDeadlineHours} onChange={(v) => up('reminders', { confirmDeadlineHours: v })} />
      <Toggle label="לא לשלוח הודעות בשבת ובחג" checked={x.reminders.quietShabbat} onChange={(v) => up('reminders', { quietShabbat: v })} />
      <h2 className="mt24">מילוי חכם</h2>
      <div className="field"><label htmlFor="fm">איך להציע מקום שהתפנה</label><select id="fm" className="input" value={x.fill.mode} onChange={(e) => up('fill', { mode: e.target.value })}><option value="sequential">אחד-אחד לפי סדר (מומלץ)</option><option value="broadcast">לכולם יחד, הראשון שמאשר מקבל</option></select></div>
      <Num id="fo" label="כמה זמן לחכות לתשובה לפני הבא בתור (דקות)" min={5} max={120} value={x.fill.offerMinutes} onChange={(v) => up('fill', { offerMinutes: v })} />
      <Toggle label="להציע גם ללקוחות שרוצים להקדים" checked={x.fill.includeEarlier} onChange={(v) => up('fill', { includeEarlier: v })} />
      <Toggle label="להציע גם ללקוחות קבועים שאישרו דיוור" checked={x.fill.includeRegulars} onChange={(v) => up('fill', { includeRegulars: v })} />
      <button className="btn accent block mt16">שמירה</button>
    </form>
  );
}

// ---------------- בוט ----------------
function Bot() {
  const { bid } = useBiz();
  const b = useData(`/api/b/${bid}/bot`);
  const toast = useToast();
  const [kb, setKb] = useState({ question: '', answer: '' });
  if (!b.data) return <Skeleton />;
  const s = b.data.settings;
  const patch = async (body: any) => { await api(`/api/b/${bid}/bot`, { method: 'PATCH', body }); b.reload(); };
  return (
    <div className="col">
      <p className="mu">הבוט עונה ללקוחות בוואטסאפ: קובע, מזיז, מבטל, עונה על שאלות. כשמשהו לא ברור או רגיש הוא מעביר אליך.</p>
      <p className="small">{b.data.llm ? 'מנוע: בינה מלאכותית (Claude)' : 'מנוע: חוקים קבועים (יתחלף לבינה מלאכותית אחרי חיבור המפתח)'}</p>
      <Toggle label="הבוט פעיל" checked={s.enabled} onChange={(v) => patch({ enabled: v })} />
      <Toggle label="מותר לקבוע תורים" checked={s.can_book} onChange={(v) => patch({ canBook: v })} />
      <Toggle label="מותר להזיז תורים" checked={s.can_reschedule} onChange={(v) => patch({ canReschedule: v })} />
      <Toggle label="מותר לבטל תורים" checked={s.can_cancel} onChange={(v) => patch({ canCancel: v })} />
      <Toggle label="וואטסאפ אוטומטי אחרי שיחה שלא נענתה" checked={s.missed_call_message} onChange={(v) => patch({ missedCallMessage: v })} />
      <p className="hint">שימוש החודש: ${(s.used_micro_usd / 1e6).toFixed(2)} מתוך תקרה של ${(s.monthly_cap_micro_usd / 1e6).toFixed(0)}. בהגעה לתקרה הבוט עובר למנוע החוקים.</p>
      <h2 className="mt24">מה הבוט יודע לענות</h2>
      <p className="mu small">שאלות נפוצות: חניה, נגישות, מה להביא, תשלום. מחירים, שעות וכתובת הוא כבר יודע.</p>
      <div className="list">{b.data.knowledge.map((k: any) => <div key={k.id} className="row between"><div><b style={{ fontWeight: 400 }}>{k.question}</b><p className="mu small">{k.answer}</p></div><button className="link" onClick={async () => { await api(`/api/b/${bid}/knowledge/${k.id}`, { method: 'DELETE' }); b.reload(); }}>מחיקה</button></div>)}</div>
      <form className="col panel" onSubmit={async (e) => { e.preventDefault(); try { await api(`/api/b/${bid}/knowledge`, { body: kb }); setKb({ question: '', answer: '' }); b.reload(); toast('נוסף'); } catch (er: any) { toast(er.message); } }}>
        <input className="input" aria-label="שאלה" placeholder="שאלה (למשל: יש חניה?)" value={kb.question} onChange={(e) => setKb({ ...kb, question: e.target.value })} />
        <textarea className="input" aria-label="תשובה" placeholder="התשובה" value={kb.answer} onChange={(e) => setKb({ ...kb, answer: e.target.value })} />
        <button className="btn" disabled={kb.question.length < 2 || !kb.answer}>הוספה</button>
      </form>
    </div>
  );
}

// ---------------- מיתוג ----------------
function Branding() {
  const { bid } = useBiz();
  const s = useData(`/api/b/${bid}/settings`);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!s.data) return <Skeleton />;
  const b = s.data.branding;
  const patch = async (body: any) => { try { await api(`/api/b/${bid}/branding`, { method: 'PATCH', body }); s.reload(); } catch (e: any) { toast(e.message); } };
  async function upload(file: File) {
    setBusy(true); const fd = new FormData(); fd.append('logo', file);
    const r = await fetch(`/api/b/${bid}/branding/logo`, { method: 'POST', body: fd }); const d = await r.json(); setBusy(false);
    toast(r.ok ? 'הלוגו עודכן, והצבעים נגזרו ממנו' : d.message); s.reload();
  }
  return (
    <div className="col">
      <p className="mu">הלקוחות מתקינים את העסק שלך כאפליקציה במסך הבית: עם הלוגו, השם והצבעים שלך.</p>
      <HomeScreenPreview icon={b.icons?.['icon-192'] ? `/api/a/${b.icons['icon-192']}` : null} shortName={b.short_name} bg={b.bg} />
      <label className="btn" style={{ cursor: 'pointer', alignSelf: 'flex-start' }}>{busy ? 'מעבד…' : b.logo_path ? 'החלפת לוגו' : 'העלאת לוגו'}<input type="file" className="sr" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} /></label>
      <p className="hint">PNG רבוע, לפחות 512 פיקסלים. רקע שקוף עובד הכי טוב.</p>
      <div className="field"><label htmlFor="sn2">שם קצר מתחת לאייקון (עד 12 תווים)</label><input id="sn2" className="input" maxLength={12} defaultValue={b.short_name} onBlur={(e) => e.target.value && e.target.value !== b.short_name && patch({ shortName: e.target.value })} /></div>
      <div className="field"><label htmlFor="pc">צבע המותג</label>
        <div className="row gap8"><input id="pc" type="color" value={b.primary_color} onChange={(e) => patch({ primaryColor: e.target.value })} style={{ width: 56, height: 44, border: 0, background: 'none' }} />
          <span className="small mu">{b.primary_auto ? 'נלקח אוטומטית מהלוגו' : 'נבחר ידנית'} · בשימוש: <span className="ltr">{b.accent}</span>{b.accent.toLowerCase() !== b.primary_color.toLowerCase() ? ' (הותאם לקריאות)' : ''}</span></div></div>
      <div className="row gap8" role="radiogroup" aria-label="רקע"><button role="radio" aria-checked={b.theme === 'dark'} className={`chip ${b.theme === 'dark' ? 'on' : ''}`} onClick={() => patch({ theme: 'dark' })}>כהה</button><button role="radio" aria-checked={b.theme === 'light'} className={`chip ${b.theme === 'light' ? 'on' : ''}`} onClick={() => patch({ theme: 'light' })}>בהיר</button></div>
      <div className="panel mt8" style={{ background: b.bg, color: b.theme === 'light' ? '#1A1816' : '#F4EFE6' }}><p className="small">כך ייראה כפתור בדף שלך:</p><button className="btn mt8" style={{ background: b.accent, color: b.ink, border: 0 }}>קביעת תור</button></div>
    </div>
  );
}

// ---------------- דף העסק ----------------
function Page() {
  const { bid, reloadCat } = useBiz();
  const s = useData(`/api/b/${bid}/settings`);
  const toast = useToast();
  const [p, setP] = useState<any>(null);
  useEffect(() => { if (s.data) setP(s.data.page); }, [s.data]);
  if (!p) return <Skeleton />;
  async function save() { try { await api(`/api/b/${bid}/page`, { method: 'PATCH', body: { name: p.name, about: p.about || null, pinnedNote: p.pinnedNote || null, address: p.address || null, city: p.city || null, phone: p.phone || null, instagram: p.instagram || null, wazeUrl: p.wazeUrl || null } }); toast('נשמר ✓'); reloadCat(); } catch (e: any) { toast(e.message); } }
  const F = (k: string, label: string, o: any = {}) => <div className="field"><label htmlFor={'p' + k}>{label}</label>{o.area ? <textarea id={'p' + k} className="input" value={p[k] || ''} onChange={(e) => setP({ ...p, [k]: e.target.value })} /> : <input id={'p' + k} className={`input ${o.ltr ? 'ltr' : ''}`} value={p[k] || ''} onChange={(e) => setP({ ...p, [k]: e.target.value })} />}{o.hint && <span className="hint">{o.hint}</span>}</div>;
  return (
    <div className="col">
      <ShareKit url={s.data.links.page} name={p.name} />
      <div className="field"><label htmlFor="emb">להטמעה באתר שלך</label><textarea id="emb" readOnly className="input ltr small" value={s.data.links.embed} onFocus={(e) => e.target.select()} /></div>
      <form className="col mt16" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {F('name', 'שם העסק')}{F('about', 'על העסק', { area: true })}{F('pinnedNote', 'הודעה נעוצה', { hint: 'למשל: "בחודש אוגוסט סגור"' })}
        {F('address', 'כתובת')}{F('city', 'עיר', { hint: 'משפיע על זמני כניסת שבת' })}{F('phone', 'טלפון', { ltr: true })}{F('instagram', 'אינסטגרם', { ltr: true })}{F('wazeUrl', 'קישור Waze', { ltr: true })}
        <button className="btn accent block">שמירה</button>
      </form>
      <Photos />
    </div>
  );
}
function Photos() {
  const { bid } = useBiz();
  const s = useData(`/api/b/${bid}/settings`);
  const toast = useToast();
  const photos: string[] = s.data?.page.photos || [];
  return (
    <section className="mt24"><h2 style={{ fontSize: 18 }}>תמונות</h2>
      <div className="row wrap gap8 mt8">{photos.map((id) => <div key={id} style={{ position: 'relative' }}><img src={`/api/a/${id}`} alt="" height={90} style={{ borderRadius: 10 }} /><button className="iconbtn" aria-label="מחיקת תמונה" style={{ position: 'absolute', top: 4, insetInlineEnd: 4, width: 32, height: 32, background: 'var(--bg)' }} onClick={async () => { await api(`/api/b/${bid}/photos/${id}`, { method: 'DELETE' }); s.reload(); }}>✕</button></div>)}</div>
      <label className="btn sm mt8" style={{ cursor: 'pointer' }}>+ תמונה<input type="file" className="sr" accept="image/*" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const fd = new FormData(); fd.append('photo', f); const r = await fetch(`/api/b/${bid}/photos`, { method: 'POST', body: fd }); if (!r.ok) toast((await r.json()).message); s.reload(); }} /></label>
    </section>
  );
}

// ---------------- חיבורים ----------------
function Integrations() {
  const { bid, cat } = useBiz();
  const s = useData(`/api/b/${bid}/settings`);
  const toast = useToast();
  const [wa, setWa] = useState({ phone: '', phoneNumberId: '' });
  const [inv, setInv] = useState<any>(null);
  useEffect(() => { if (s.data) setInv(s.data.settings.invoices); }, [s.data]);
  if (!s.data || !inv) return <Skeleton />;
  const owner = cat.me.role === 'owner';
  const copy = async (t: string) => { try { await navigator.clipboard.writeText(t); toast('הועתק'); } catch { toast(t); } };
  return (
    <div className="col">
      <section><h2>וואטסאפ</h2>
        <p className="mu small">{s.data.page.whatsappStatus === 'connected' ? 'מחובר למספר של העסק ✓' : s.data.page.whatsappStatus === 'pending' ? 'בתהליך אישור אצל Meta' : 'כרגע ההודעות יוצאות מהמספר המשותף של ביומן, בשם העסק שלך.'}</p>
        {owner && <form className="col mt8" onSubmit={async (e) => { e.preventDefault(); try { const r = await api(`/api/b/${bid}/whatsapp`, { body: { phone: wa.phone, phoneNumberId: wa.phoneNumberId || undefined } }); toast(r.status === 'connected' ? 'מחובר ✓' : 'נשמר, ממתין לאישור'); s.reload(); } catch (er: any) { toast(er.message); } }}>
          <div className="field"><label htmlFor="phone">מספר הוואטסאפ של העסק</label><PhoneInput value={wa.phone} onChange={(v) => setWa({ ...wa, phone: v })} /></div>
          <div className="field"><label htmlFor="pnid">Phone number ID (מ-Meta)</label><input id="pnid" className="input ltr" value={wa.phoneNumberId} onChange={(e) => setWa({ ...wa, phoneNumberId: e.target.value })} /><span className="hint">חיבור בלחיצה (Embedded Signup) יופעל אחרי אימות החברה ב-Meta.</span></div>
          <button className="btn">שמירה</button></form>}
      </section>
      <section className="mt24"><h2>שיחות שלא נענו</h2>
        <p className="mu small">כשמישהו מתקשר ולא עונים, הוא מקבל מיד וואטסאפ עם קישור לקביעת תור. כדי להפעיל, מגדירים אצל ספק הטלפוניה (מרכזייה וירטואלית / העברת שיחות) שליחה של מספר המתקשר לכתובת הזו:</p>
        {s.data.callsWebhook && <div className="panel row between mt8"><span className="ltr tiny" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.data.callsWebhook}&amp;caller=…</span><button className="btn sm" onClick={() => copy(s.data.callsWebhook)}>העתקה</button></div>}
        <p className="hint">הכתובת סודית. אם דלפה, פנו אלינו להחלפה.</p>
      </section>
      <section className="mt24"><h2>חשבוניות וקבלות</h2>
        <p className="mu small">ביומן עובד עם ספק החשבוניות שלך. בכל תשלום שנרשם תופק קבלה אצל הספק.</p>
        <div className="field mt8"><label htmlFor="ip">הספק שלי</label><select id="ip" className="input" value={inv.provider} onChange={(e) => setInv({ ...inv, provider: e.target.value })}><option value="none">אין / אני מפיק/ה לבד</option><option value="morning">חשבונית ירוקה (morning)</option><option value="icount">iCount</option><option value="ezcount">EZcount</option><option value="rivhit">רווחית</option><option value="other">אחר</option></select></div>
        {inv.provider !== 'none' && <div className="field"><label htmlFor="iu">קישור להפקה ידנית (עד שיחובר חיבור אוטומטי)</label><input id="iu" className="input ltr" value={inv.url || ''} onChange={(e) => setInv({ ...inv, url: e.target.value })} /></div>}
        <button className="btn mt8" onClick={async () => { try { await api(`/api/b/${bid}/settings`, { method: 'PATCH', body: { invoices: { provider: inv.provider, ...(inv.url ? { url: inv.url } : {}) } } }); toast('נשמר'); } catch (e: any) { toast(e.message); } }}>שמירה</button>
      </section>
      <section className="mt24"><h2>יומן גוגל</h2>
        <p className="mu small">סנכרון דו-כיווני: תורים מופיעים ביומן גוגל, ואירועים פרטיים חוסמים זמן. יופעל אחרי אישור האפליקציה אצל Google.</p>
        <button className="btn mt8" disabled>חיבור יומן גוגל (בקרוב)</button>
      </section>
    </div>
  );
}

// ---------------- ייבוא וייצוא ----------------
function Data() {
  const { bid, cat } = useBiz();
  const toast = useToast();
  const [kind, setKind] = useState<'customers' | 'appointments'>('customers');
  const [csv, setCsv] = useState<string | null>(null);
  const [fname, setFname] = useState('');
  const [prev, setPrev] = useState<any>(null);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  async function run(commit: boolean) {
    setBusy(true);
    try { const r = await api(`/api/b/${bid}/import`, { body: { kind, csv, commit, mapping: Object.keys(mapping).length ? mapping : undefined } }); if (commit) { toast(`יובאו ${r.created}${r.updated ? `, עודכנו ${r.updated}` : ''}${r.failed.length ? `, ${r.failed.length} נכשלו` : ''}`); setPrev({ ...r, done: true }); } else setPrev(r); }
    catch (e: any) { toast(e.message); } finally { setBusy(false); }
  }
  const FIELDS: [string, string][] = kind === 'customers' ? [['name', 'שם'], ['phone', 'טלפון'], ['email', 'אימייל'], ['notes', 'הערות']] : [['date', 'תאריך'], ['time', 'שעה'], ['name', 'שם'], ['phone', 'טלפון'], ['service', 'שירות'], ['staff', 'עובד/ת']];
  return (
    <div className="col">
      <h2>ייבוא</h2>
      <p className="mu small">מקובץ CSV (באקסל: קובץ ← שמירה בשם ← CSV UTF-8), מאנשי הקשר בגוגל (ייצוא ל-Google CSV), או מייצוא של מערכת תורים אחרת. קודם רואים תצוגה מקדימה, ורק אז מייבאים.</p>
      <div className="row gap8"><button className={`chip ${kind === 'customers' ? 'on' : ''}`} onClick={() => { setKind('customers'); setPrev(null); }}>לקוחות</button><button className={`chip ${kind === 'appointments' ? 'on' : ''}`} onClick={() => { setKind('appointments'); setPrev(null); }}>תורים עתידיים</button></div>
      <label className="btn" style={{ cursor: 'pointer', alignSelf: 'flex-start' }}>{fname || 'בחירת קובץ'}<input type="file" className="sr" accept=".csv,text/csv,.txt" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; if (/\.xlsx?$/i.test(f.name)) { toast('צריך לשמור את קובץ האקסל כ-CSV UTF-8'); return; } setFname(f.name); setCsv(await f.text()); setPrev(null); setMapping({}); }} /></label>
      {csv && !prev && <button className="btn accent" disabled={busy} onClick={() => run(false)}>תצוגה מקדימה</button>}
      {prev?.needMapping && <div className="panel col"><p>לא זיהינו את העמודות. מה כל עמודה?</p>
        {FIELDS.map(([k, t]) => <div key={k} className="row gap8"><span style={{ width: 80 }}>{t}</span><select className="input" aria-label={t} value={mapping[k] ?? ''} onChange={(e) => setMapping({ ...mapping, [k]: +e.target.value })}><option value="">—</option>{prev.header.map((h: string, i: number) => <option key={i} value={i}>{h || `עמודה ${i + 1}`}</option>)}</select></div>)}
        <button className="btn" onClick={() => run(false)}>המשך</button></div>}
      {prev?.preview && <div className="panel col">
        <p>{prev.total} שורות · <span className="teal">{prev.valid} תקינות</span>{prev.duplicates.length ? ` · ${prev.duplicates.length} כפולות` : ''}{prev.failed.length ? <span className="coral"> · {prev.failed.length} עם בעיה</span> : ''}</p>
        {prev.sample.length > 0 && <table className="t small"><tbody>{prev.sample.slice(0, 5).map((x: any) => <tr key={x.row}><td>{x.name}</td><td className="ltr">{x.phone.replace('+972', '0')}</td><td>{x.serviceName || x.email || ''}</td><td className="num">{x.date ? `${x.date} ${minToHHMM(x.timeMin)}` : ''}</td></tr>)}</tbody></table>}
        {prev.failed.length > 0 && <details><summary className="small" style={{ cursor: 'pointer' }}>שורות עם בעיה</summary><div className="list small">{prev.failed.map((f: any) => <div key={f.row}>שורה {f.row}: {f.reason}</div>)}</div></details>}
        {prev.duplicates.length > 0 && <details><summary className="small" style={{ cursor: 'pointer' }}>כפולות</summary><div className="list small">{prev.duplicates.map((f: any, i: number) => <div key={i}>שורה {f.row}: {f.name} · {f.reason}</div>)}</div></details>}
        <button className="btn accent" disabled={busy || !prev.valid} onClick={() => run(true)}>ייבוא {prev.valid} {kind === 'customers' ? 'לקוחות' : 'תורים'}</button>
      </div>}
      {prev?.done && prev.failed.length > 0 && <div className="list small">{prev.failed.map((f: any) => <div key={f.row}>שורה {f.row}: {f.reason}</div>)}</div>}
      {cat.me.role === 'owner' && (<>
        <h2 className="mt40">ייצוא</h2>
        <p className="mu small">הנתונים שלך שייכים לך. אפשר להוריד הכול בכל רגע, גם אם תעזוב/י.</p>
        <div className="row wrap gap8">
          <a className="btn" href={`/api/b/${bid}/export`}>הכול (JSON)</a>
          {[['customers', 'לקוחות'], ['appointments', 'תורים'], ['payments', 'תשלומים'], ['services', 'שירותים']].map(([t, l]) => <a key={t} className="btn sm" href={`/api/b/${bid}/export?format=csv&table=${t}`}>{l} (CSV)</a>)}
        </div>
      </>)}
    </div>
  );
}

// ---------------- יומן פעולות ----------------
const ACT: Record<string, string> = { 'appointment.create': 'תור נקבע', 'appointment.reschedule': 'תור הוזז', 'appointment.cancel': 'תור בוטל', 'appointment.status': 'סטטוס תור', 'payment.create': 'תשלום', 'payment.refund': 'זיכוי', 'customer.create': 'לקוח נוסף', 'customer.update': 'לקוח עודכן', 'customer.delete': 'לקוח נמחק', 'customer.merge': 'לקוחות אוחדו', 'health.view': 'צפייה בהצהרת בריאות', export: 'ייצוא נתונים', 'settings.update': 'הגדרות', 'team.invite': 'הזמנת צוות', 'team.update': 'עדכון צוות', 'team.join': 'הצטרפות לצוות' };
function Audit() {
  const { bid } = useBiz();
  const a = useData(`/api/b/${bid}/audit`);
  if (!a.data) return <Skeleton />;
  return <div><p className="mu small">כל פעולה במערכת נרשמת כאן ולא ניתנת למחיקה.</p><div className="list mt8 small">{a.data.entries.map((e: any) => <div key={e.id} className="row between"><span>{ACT[e.action] || e.action}{e.actor_name ? ` · ${e.actor_name}` : ` · ${e.actor_kind === 'customer' ? 'לקוח' : e.actor_kind === 'bot' ? 'בוט' : e.actor_kind === 'system' ? 'מערכת' : ''}`}</span><span className="mu tiny">{new Date(e.created_at).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}</span></div>)}</div></div>;
}
function Subscription() {
  const { bid } = useBiz();
  const s = useData(`/api/b/${bid}/settings`);
  if (!s.data) return <Skeleton />;
  const sub = s.data.subscription;
  return <div className="col"><SupportAccess /><div className="panel"><p>מסלול {sub?.plan === 'pilot' ? 'פיילוט' : sub?.plan}</p><p className="mu">{sub?.status === 'trial' ? `תקופת ניסיון עד ${new Date(sub.trial_ends_at).toLocaleDateString('he-IL')}` : sub?.status}</p></div><p className="mu small">לשאלות על המנוי: פנו אלינו בוואטסאפ.</p></div>;
}

function SupportAccess() {
  const { bid } = useBiz();
  const g = useData(`/api/b/${bid}/support-access`);
  const grant = g.data?.grant;
  return <div className="panel col"><p>גישת תמיכה</p><p className="mu small">{grant ? `לצוות התמיכה של ביומן יש גישה עד ${new Date(grant.expires_at).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}. כל פעולה נרשמת ביומן הפעולות.` : 'לצוות התמיכה אין גישה לנתונים שלך. אם ביקשנו לעזור, אפשר לפתוח גישה זמנית.'}</p>
    {grant ? <button className="btn danger sm" onClick={async () => { await api(`/api/b/${bid}/support-access`, { method: 'DELETE' }); g.reload(); }}>סגירת הגישה עכשיו</button>
      : <button className="btn sm" onClick={async () => { await api(`/api/b/${bid}/support-access`, { body: { hours: 24 } }); g.reload(); }}>פתיחת גישה ל-24 שעות</button>}</div>;
}

export const SECTIONS: Record<string, { title: string; C: () => React.ReactNode; admin?: boolean; owner?: boolean }> = {
  services: { title: 'שירותים ומחירים', C: Services, admin: true }, team: { title: 'צוות והרשאות', C: Team, admin: true }, hours: { title: 'שעות פעילות', C: Hours },
  policies: { title: 'כללי הזמנה, ביטול ומקדמה', C: Policies, admin: true }, bot: { title: 'בוט וואטסאפ', C: Bot, admin: true }, branding: { title: 'לוגו, צבעים ואפליקציה', C: Branding, admin: true },
  page: { title: 'דף העסק ושיתוף', C: Page, admin: true }, integrations: { title: 'חיבורים', C: Integrations, admin: true }, data: { title: 'ייבוא וייצוא', C: Data, admin: true },
  audit: { title: 'יומן פעולות', C: Audit, owner: true }, subscription: { title: 'מנוי', C: Subscription, owner: true },
};
