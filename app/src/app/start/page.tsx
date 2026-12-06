'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Aura, api, useData, ToastProvider } from '@/components/ui';
import { PhoneOtp } from '@/components/otp';
import { ShareKit, HomeScreenPreview } from '@/components/share';
import { TEMPLATES } from '@/server/templates';

type F = { type: string; name: string; ownerName: string; city: string; address: string; team: string[]; rooms: number };
export default function Start() { return <ToastProvider><Wizard /></ToastProvider>; }

function Wizard() {
  const me = useData('/api/auth/me');
  const [step, setStep] = useState(0);
  const [f, setF] = useState<F>({ type: '', name: '', ownerName: '', city: 'תל אביב', address: '', team: [], rooms: 0 });
  const [member, setMember] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [biz, setBiz] = useState<{ id: string; slug: string } | null>(null);
  const [brand, setBrand] = useState<any>(null);
  const tpl = f.type ? TEMPLATES[f.type] : null;
  useEffect(() => { if (me.data?.user?.name && !f.ownerName) setF((x) => ({ ...x, ownerName: me.data.user.name })); }, [me.data]); // eslint-disable-line

  async function create() {
    setBusy(true); setErr(null);
    try {
      const r = await api('/api/businesses', { body: { ...f, address: f.address || undefined } });
      setBiz(r);
      const s = await api(`/api/b/${r.id}/settings`); setBrand(s.branding);
      setStep(5);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  async function upload(file: File) {
    setBusy(true); setErr(null);
    const fd = new FormData(); fd.append('logo', file);
    try {
      const res = await fetch(`/api/b/${biz!.id}/branding/logo`, { method: 'POST', body: fd });
      const d = await res.json(); if (!res.ok) throw new Error(d.message);
      const s = await api(`/api/b/${biz!.id}/settings`); setBrand(s.branding);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  if (me.loading) return null;
  const url = biz ? `${location.origin}/b/${biz.slug}` : '';
  return (
    <main className="page"><Aura />
      <div style={{ position: 'relative' }}>
        <p className="mu small">פתיחת עסק · שלב {Math.min(step + 1, 6)} מתוך 6</p>
        {!me.data?.user ? (<><h1 className="mt8">נתחיל במספר שלך</h1><div className="mt24"><PhoneOtp kind="user" onDone={() => me.reload()} /></div></>)
        : step === 0 ? (
          <><h1 className="mt8">איזה עסק?</h1>
            <p className="mu mt8">נכין שירותים, משכים ושעות מוכנים. הכול ניתן לשינוי.</p>
            <div className="row wrap gap8 mt24" role="radiogroup" aria-label="סוג העסק">
              {Object.entries(TEMPLATES).map(([k, t]) => <button key={k} role="radio" aria-checked={f.type === k} className={`chip ${f.type === k ? 'on' : ''}`} onClick={() => setF({ ...f, type: k })}>{t.label}</button>)}
            </div>
            {tpl && <div className="list mt24 small">{tpl.services.slice(0, 5).map((s) => <div key={s.name} className="row between"><span>{s.name}</span><span className="mu">{s.min} דק׳ · ₪{s.price}</span></div>)}</div>}
            <button className="btn accent block mt24" disabled={!f.type} onClick={() => setStep(1)}>המשך</button></>
        ) : step === 1 ? (
          <form className="col mt8" onSubmit={(e) => { e.preventDefault(); setStep(2); }}>
            <h1>פרטי העסק</h1>
            <div className="field"><label htmlFor="n">שם העסק</label><input id="n" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} maxLength={80} autoFocus /></div>
            <div className="field"><label htmlFor="o">השם שלך</label><input id="o" className="input" value={f.ownerName} onChange={(e) => setF({ ...f, ownerName: e.target.value })} required maxLength={60} /></div>
            <div className="field"><label htmlFor="c">עיר</label><input id="c" className="input" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /><span className="hint">לפי העיר נחשבים זמני כניסת ויציאת שבת</span></div>
            <div className="field"><label htmlFor="a">כתובת (לא חובה)</label><input id="a" className="input" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></div>
            <button className="btn accent block" disabled={f.name.trim().length < 2 || !f.ownerName.trim()}>המשך</button>
            <button type="button" className="link" onClick={() => setStep(0)}>חזרה</button>
          </form>
        ) : step === 2 ? (
          <div className="col mt8">
            <h1>מי עובד איתך?</h1>
            <p className="mu">אפשר לדלג ולהוסיף אחר כך. כל אחד יקבל יומן משלו.</p>
            <form className="row" onSubmit={(e) => { e.preventDefault(); if (member.trim()) { setF({ ...f, team: [...f.team, member.trim()] }); setMember(''); } }}>
              <input className="input grow" aria-label="שם איש צוות" placeholder="שם" value={member} onChange={(e) => setMember(e.target.value)} />
              <button className="btn">הוספה</button>
            </form>
            <div className="list">{[f.ownerName, ...f.team].map((t, i) => <div key={i} className="row between"><span>{t}{i === 0 && <span className="mu small"> (את/ה)</span>}</span>{i > 0 && <button className="link" onClick={() => setF({ ...f, team: f.team.filter((_, j) => j !== i - 1) })}>הסרה</button>}</div>)}</div>
            {tpl?.roomLabel && (
              <div className="field mt16"><label htmlFor="r">כמה {tpl.roomLabel}ים יש?</label>
                <input id="r" className="input" type="number" min={0} max={30} value={f.rooms} onChange={(e) => setF({ ...f, rooms: Math.max(0, Math.min(30, +e.target.value || 0)) })} />
                <span className="hint">כך לא ייקבעו יותר טיפולים במקביל ממה שיש מקום</span></div>
            )}
            <button className="btn accent block mt16" onClick={() => setStep(3)}>המשך</button>
            <button className="link" onClick={() => setStep(1)}>חזרה</button>
          </div>
        ) : step === 3 ? (
          <div className="col mt8">
            <h1>שעות פעילות</h1>
            <p className="mu">הצעה לפי סוג העסק. משנים בהגדרות בכל רגע.</p>
            <div className="panel">
              <p>{['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'].filter((_, i) => tpl!.hours.days.includes(i)).map((d) => `${d}׳`).join(' ')}</p>
              <p className="mu num">{tpl!.hours.from}–{tpl!.hours.to}{tpl!.hours.friTo ? ` · שישי עד ${tpl!.hours.friTo}` : ''}</p>
            </div>
            <p className="hint">ביטול ללא עלות עד {tpl!.cancelHours} שעות לפני התור.</p>
            <button className="btn accent block mt16" onClick={() => setStep(4)}>המשך</button>
            <button className="link" onClick={() => setStep(2)}>חזרה</button>
          </div>
        ) : step === 4 ? (
          <div className="col mt8">
            <h1>הכול מוכן</h1>
            <div className="list">
              <div className="row between"><span className="mu">עסק</span><span>{f.name}</span></div>
              <div className="row between"><span className="mu">סוג</span><span>{tpl!.label}</span></div>
              <div className="row between"><span className="mu">צוות</span><span>{1 + f.team.length}</span></div>
              <div className="row between"><span className="mu">שירותים</span><span>{tpl!.services.length}</span></div>
            </div>
            {err && <p className="err" role="alert">{err}</p>}
            <button className="btn accent block mt16" disabled={busy} onClick={create}>{busy ? 'יוצר…' : 'פתיחת העסק'}</button>
            <button className="link" onClick={() => setStep(3)}>חזרה</button>
          </div>
        ) : step === 5 ? (
          <div className="col mt8">
            <h1>הלוגו שלך</h1>
            <p className="mu">הלקוחות יתקינו את העסק שלך למסך הבית, עם הלוגו והצבעים שלך. הצבעים נלקחים מהלוגו.</p>
            {brand && <HomeScreenPreview icon={brand.icons?.['icon-192'] ? `/api/a/${brand.icons['icon-192']}` : null} shortName={brand.short_name} bg={brand.bg} />}
            <label className="btn block mt16" style={{ cursor: 'pointer' }}>
              {busy ? 'מעבד…' : 'העלאת לוגו'}
              <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="sr" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            </label>
            {brand && <div className="row gap8 small"><span className="dot" style={{ background: brand.accent, width: 16, height: 16 }} /><span className="mu">צבע המותג: <span className="ltr">{brand.accent}</span></span></div>}
            {err && <p className="err" role="alert">{err}</p>}
            <button className="btn accent block mt16" onClick={() => setStep(6)}>{brand?.logo_path ? 'המשך' : 'דילוג (נשתמש באות הראשונה)'}</button>
          </div>
        ) : (
          <div className="col mt8">
            <h1>העסק באוויר 🎉</h1>
            <p className="mu">זה הקישור שהלקוחות שלך קובעים בו תור. כדאי לשים אותו בביו באינסטגרם ובסטטוס בוואטסאפ.</p>
            <ShareKit url={url} name={f.name} />
            <Link className="btn accent block mt24" href={`/app/${biz!.id}`}>ליומן שלי</Link>
          </div>
        )}
      </div>
    </main>
  );
}
