'use client';
import { useEffect, useMemo, useState } from 'react';
import { api, shekel, fmtTime, ilDate, Skeleton } from './ui';
import { PhoneOtp } from './otp';

type Svc = { id: string; name: string; category: string | null; description: string | null; durationMin: number; price: number; priceType: string; priceMax: number | null; deposit: number; formId: string | null; performers: string[] };
export type PageData = {
  business: { id: string; slug: string; name: string; about: string | null; pinnedNote: string | null; address: string | null; city: string | null; phone: string | null; instagram: string | null; wazeUrl: string | null; photos: string[]; closedShabbat: boolean };
  brand: { shortName: string; logo: string | null; theme: 'dark' | 'light'; accent: string; ink: string; bg: string; iconVersion: number };
  services: Svc[]; staff: { id: string; name: string }[]; hours: { weekday: number; from: string; to: string }[];
  forms: { id: string; name: string; isHealth: boolean; fields: { id: string; label: string; type: string; required?: boolean; options?: string[] }[] }[];
  policy: string; booking: { selfBooking: boolean; existingOnly: boolean; approval: string; maxAdvanceDays: number };
};
type Slot = { start: string; end: string; best: boolean; staffId: string | null };
const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const price = (s: Svc) => (s.price === 0 ? '' : s.priceType === 'from' ? `מ-${shekel(s.price)}` : s.priceType === 'range' && s.priceMax ? `${shekel(s.price)}–${shekel(s.priceMax)}` : shekel(s.price));
const part = (iso: string) => { const h = +fmtTime(iso).split(':')[0]; return h < 12 ? 'בוקר' : h < 17 ? 'צהריים' : 'ערב'; };

function ics(title: string, start: string, end: string, loc: string) {
  const f = (d: string) => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const body = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//beyoman//he', 'BEGIN:VEVENT', `UID:${f(start)}-${Math.random().toString(36).slice(2)}@beyoman`, `DTSTAMP:${f(new Date().toISOString())}`, `DTSTART:${f(start)}`, `DTEND:${f(end)}`, `SUMMARY:${title}`, `LOCATION:${loc}`, 'BEGIN:VALARM', 'TRIGGER:-PT2H', 'ACTION:DISPLAY', `DESCRIPTION:${title}`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  return URL.createObjectURL(new Blob([body], { type: 'text/calendar' }));
}

export function InstallButton({ name, slug }: { name: string; slug: string }) {
  const [evt, setEvt] = useState<any>(null);
  const [ios, setIos] = useState(false);
  const [show, setShow] = useState(false);
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js', { scope: `/b/${slug}/` }).catch(() => {});
    setInstalled(window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone);
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent));
    const h = (e: any) => { e.preventDefault(); setEvt(e); };
    window.addEventListener('beforeinstallprompt', h);
    return () => window.removeEventListener('beforeinstallprompt', h);
  }, [slug]);
  if (installed || (!evt && !ios)) return null;
  return (
    <div className="mt16">
      <button className="btn block" onClick={async () => { if (evt) { evt.prompt(); await evt.userChoice; setEvt(null); } else setShow(!show); }}>להוסיף את {name} למסך הבית</button>
      {show && <p className="hint mt8">באייפון: לוחצים על כפתור השיתוף <span aria-hidden>⎋</span> בתחתית ספארי, ואז &quot;הוספה למסך הבית&quot;.</p>}
    </div>
  );
}

export function Booking({ d, embed = false }: { d: PageData; embed?: boolean }) {
  const [step, setStep] = useState<'home' | 'service' | 'time' | 'verify' | 'details' | 'done'>(embed ? 'service' : 'home');
  const [sel, setSel] = useState<string[]>([]);
  const [staff, setStaff] = useState<string | null>(null);
  const [days, setDays] = useState<{ date: string; slots: Slot[] }[] | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [me, setMe] = useState<any>(null);
  const [name, setName] = useState('');
  const [policy, setPolicy] = useState(false);
  const [mkt, setMkt] = useState(false);
  const [notes, setNotes] = useState('');
  const [forms, setForms] = useState<Record<string, Record<string, unknown>>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [alts, setAlts] = useState<Slot[] | null>(null);
  const [res, setRes] = useState<any>(null);
  const [wl, setWl] = useState<'idle' | 'done'>('idle');
  const svcs = d.services.filter((s) => sel.includes(s.id));
  const total = svcs.reduce((a, s) => a + s.durationMin, 0);
  const needForms = d.forms.filter((f) => svcs.some((s) => s.formId === f.id));
  const staffOptions = useMemo(() => d.staff.filter((st) => svcs.every((s) => s.performers.includes(st.id))), [d.staff, svcs]);

  useEffect(() => { if (new URLSearchParams(location.search).get('book') === '1') setStep('service'); }, []);
  const loadMe = () => api(`/api/public/${d.business.slug}/me`).then((m) => { setMe(m); if (m.customer?.name && !name) setName(m.customer.name); }).catch(() => setMe({ loggedIn: false }));
  useEffect(() => { loadMe(); }, []); // eslint-disable-line
  useEffect(() => { if (step === 'time' && days === null) loadTimes(); }, [step, days]); // eslint-disable-line

  async function loadTimes() {
    setDays(null); setErr(null); setSlot(null);
    try {
      const r = await api(`/api/public/${d.business.slug}/availability?services=${sel.join(',')}&days=21${staff ? `&staff=${staff}` : ''}`);
      setDays(r.days);
      setDay(r.days.find((x: any) => x.slots.length)?.date || r.days[0]?.date || null);
    } catch (e: any) { setErr(e.message); setDays([]); }
  }
  async function book() {
    setBusy(true); setErr(null); setAlts(null);
    try {
      const r = await api(`/api/public/${d.business.slug}/book`, { body: { serviceIds: sel, staffId: staff || slot!.staffId, start: slot!.start, name: name.trim(), policyAccepted: policy, marketingConsent: mkt, notes: notes || undefined, forms: needForms.length ? forms : undefined } });
      setRes(r); setStep('done');
    } catch (e: any) {
      if (e.status === 401) { setStep('verify'); return; }
      if (e.code === 'slot_taken') { setAlts(e.data.alternatives || []); setErr('השעה נתפסה הרגע. אלה הכי קרובות:'); }
      else setErr(e.message);
    } finally { setBusy(false); }
  }
  async function joinWaitlist() {
    setBusy(true); setErr(null);
    try { await api(`/api/public/${d.business.slug}/waitlist`, { body: { serviceId: sel[0], staffId: staff, day, name: name.trim() || me?.customer?.name || 'לקוח/ה' } }); setWl('done'); }
    catch (e: any) { if (e.status === 401) setStep('verify'); else setErr(e.message); } finally { setBusy(false); }
  }

  const head = (title: string, back?: () => void) => (
    <div className="row between" style={{ minHeight: 44 }}>
      {back ? <button className="link" onClick={back} aria-label="חזרה">→ חזרה</button> : <span />}
      <span className="mu small">{title}</span>
    </div>
  );
  const B = d.business;

  if (step === 'home') return (
    <div>
      <div className="row gap16">
        {d.brand.logo ? <img src={d.brand.logo} alt="" width={64} height={64} style={{ borderRadius: 16, objectFit: 'cover', background: 'var(--bg2)' }} /> : <div aria-hidden style={{ width: 64, height: 64, borderRadius: 16, background: 'var(--accent)', color: 'var(--accent-ink)', display: 'grid', placeItems: 'center', fontSize: 30, fontFamily: 'var(--serif)' }}>{B.name[0]}</div>}
        <div><h1 style={{ fontSize: 32 }}>{B.name}</h1>{(B.address || B.city) && <p className="mu small">{[B.address, B.city].filter(Boolean).join(', ')}</p>}</div>
      </div>
      {B.pinnedNote && <p className="panel mt16" style={{ borderColor: 'color-mix(in srgb,var(--accent) 40%,transparent)' }}>{B.pinnedNote}</p>}
      {B.about && <p className="mu mt16" style={{ whiteSpace: 'pre-line' }}>{B.about}</p>}
      {d.booking.selfBooking ? <button className="btn accent block mt24" onClick={() => setStep('service')}>קביעת תור</button>
        : <p className="panel mt24">כרגע לא ניתן לקבוע אונליין. {B.phone && <a href={`tel:${B.phone}`}>להתקשר</a>}</p>}
      {me?.upcoming?.length > 0 && (
        <a className="panel row between mt16" href={`/b/${B.slug}/me`} style={{ textDecoration: 'none' }}>
          <span>התור הבא שלך: {me.upcoming[0].when}</span><span className="mu">←</span>
        </a>
      )}
      <InstallButton name={d.brand.shortName} slug={B.slug} />
      {B.photos.length > 0 && <div className="row gap8 mt24" style={{ overflowX: 'auto' }}>{B.photos.map((p) => <img key={p} src={p} alt="" height={140} style={{ borderRadius: 14 }} loading="lazy" />)}</div>}
      <h2 className="mt40">שירותים</h2>
      <div className="list mt8">{d.services.map((s) => <button key={s.id} className="item" style={{ background: 'none', border: 0, width: '100%', textAlign: 'start', cursor: 'pointer' }} onClick={() => { setSel([s.id]); setDays(null); setStep(d.staff.length > 1 ? 'service' : 'time'); }}>
        <div className="w"><span>{s.name}</span><small>{s.durationMin} דק׳{s.deposit ? ` · מקדמה ${shekel(s.deposit)}` : ''}</small></div><span className="mu num">{price(s)}</span></button>)}</div>
      <h2 className="mt40">שעות</h2>
      <div className="list mt8 small">{[0, 1, 2, 3, 4, 5, 6].map((wd) => { const h = d.hours.filter((x) => x.weekday === wd); return <div key={wd} className="row between"><span>{DAYS[wd]}</span><span className="mu num">{h.length ? h.map((x) => `${x.from}–${x.to}`).join(', ') : 'סגור'}</span></div>; })}</div>
      <div className="row wrap gap8 mt24">
        {B.wazeUrl && <a className="btn sm" href={B.wazeUrl} target="_blank" rel="noreferrer">ניווט</a>}
        {B.phone && <a className="btn sm" href={`tel:${B.phone}`}>התקשרות</a>}
        {B.instagram && <a className="btn sm" href={`https://instagram.com/${B.instagram.replace('@', '')}`} target="_blank" rel="noreferrer">אינסטגרם</a>}
        <a className="btn sm" href={`/b/${B.slug}/me`}>התורים שלי</a>
      </div>
      <p className="hint mt24">{d.policy}</p>
    </div>
  );

  if (step === 'service') return (
    <div>
      {head('שלב 1 מתוך 3', embed ? undefined : () => setStep('home'))}
      <h1 className="mt8" style={{ fontSize: 28 }}>מה עושים?</h1>
      <p className="hint">אפשר לבחור יותר משירות אחד</p>
      <div className="list mt16">{d.services.map((s) => {
        const on = sel.includes(s.id);
        return <label key={s.id} className="check item" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={on} onChange={() => setSel(on ? sel.filter((x) => x !== s.id) : [...sel, s.id].slice(0, 5))} />
          <div className="w"><span>{s.name}</span><small>{s.durationMin} דק׳{s.description ? ` · ${s.description}` : ''}</small></div><span className="mu num">{price(s)}</span>
        </label>;
      })}</div>
      {sel.length > 0 && staffOptions.length > 1 && (
        <div className="mt24"><h2 style={{ fontSize: 18 }}>אצל מי?</h2>
          <div className="row wrap gap8 mt8" role="radiogroup" aria-label="איש צוות">
            <button role="radio" aria-checked={!staff} className={`chip ${!staff ? 'on' : ''}`} onClick={() => setStaff(null)}>לא משנה (הכי מוקדם)</button>
            {staffOptions.map((st) => <button key={st.id} role="radio" aria-checked={staff === st.id} className={`chip ${staff === st.id ? 'on' : ''}`} onClick={() => setStaff(st.id)}>{st.name}</button>)}
          </div></div>
      )}
      <div className="glass" style={{ position: 'sticky', bottom: 0, padding: '14px 0' }}>
        <button className="btn accent block" disabled={!sel.length} onClick={() => { setDays(null); setStep('time'); }}>
          {sel.length ? `המשך · ${total} דק׳` : 'בחרו שירות'}
        </button>
      </div>
    </div>
  );

  if (step === 'time') {
    const cur = days?.find((x) => x.date === day);
    const groups = ['בוקר', 'צהריים', 'ערב'].map((g) => ({ g, s: (cur?.slots || []).filter((x) => part(x.start) === g) })).filter((x) => x.s.length);
    return (
      <div>
        {head('שלב 2 מתוך 3', () => setStep('service'))}
        <h1 className="mt8" style={{ fontSize: 28 }}>מתי נוח?</h1>
        <p className="mu small">{svcs.map((s) => s.name).join(' + ')} · {total} דק׳</p>
        {!days ? <Skeleton lines={3} /> : (<>
          <div className="row gap8 mt16" style={{ overflowX: 'auto', paddingBottom: 6 }} role="tablist" aria-label="ימים">
            {days.map((x) => {
              const dt = new Date(x.date + 'T12:00:00'); const on = x.date === day; const has = x.slots.length > 0;
              return <button key={x.date} role="tab" aria-selected={on} onClick={() => { setDay(x.date); setSlot(null); setWl('idle'); }} className={`chip ${on ? 'on' : ''}`} style={{ flexDirection: 'column', minWidth: 58, padding: '8px 10px', opacity: has ? 1 : 0.72, borderStyle: has ? 'solid' : 'dashed', borderRadius: 16 }}>
                <span className="tiny">{x.date === ilDate(new Date()) ? 'היום' : DAYS[dt.getDay()]}</span><span className="num">{dt.getDate()}/{dt.getMonth() + 1}</span>
              </button>;
            })}
          </div>
          {cur && cur.slots.length === 0 ? (
            <div className="empty">
              <p>אין מקום פנוי ביום הזה.</p>
              {wl === 'done' ? <p className="teal mt8">נרשמת לרשימת ההמתנה ✓ נשלח הודעה אם יתפנה מקום.</p>
                : <button className="btn mt16" disabled={busy} onClick={joinWaitlist}>להודיע לי אם מתפנה מקום</button>}
            </div>
          ) : groups.map(({ g, s }) => (
            <div key={g} className="mt24"><h2 className="mu small" style={{ fontSize: 14, fontWeight: 400 }}>{g}</h2>
              <div className="row wrap gap8 mt8">{s.map((x) => <button key={x.start} className={`chip num ${slot?.start === x.start ? 'on' : ''}`} style={{ minWidth: 76, justifyContent: 'center', minHeight: 44 }} aria-pressed={slot?.start === x.start} onClick={() => setSlot(x)}>{fmtTime(x.start)}{x.best && slot?.start !== x.start ? <span aria-label="מומלץ" style={{ color: 'var(--accent)' }}> ✦</span> : null}</button>)}</div>
            </div>
          ))}
          {err && <p className="err mt16" role="alert">{err}</p>}
        </>)}
        <div className="glass" style={{ position: 'sticky', bottom: 0, padding: '14px 0', marginTop: 24 }}>
          <button className="btn accent block" disabled={!slot} onClick={() => setStep(me?.loggedIn ? 'details' : 'verify')}>{slot ? `${DAYS[new Date(slot.start).getDay()]} ${fmtTime(slot.start)} · המשך` : 'בחרו שעה'}</button>
        </div>
      </div>
    );
  }

  if (step === 'verify') return (
    <div>
      {head('שלב 3 מתוך 3', () => setStep('time'))}
      <h1 className="mt8" style={{ fontSize: 28 }}>רק לוודא שזה את/ה</h1>
      <p className="mu small mt8">כדי שנוכל לשלוח אישור ותזכורת, ושאף אחד לא יקבע תור על השם שלך.</p>
      <div className="mt24"><PhoneOtp kind="customer" cta="שלחו קוד" onDone={async () => { await loadMe(); setStep(slot ? 'details' : 'time'); }} /></div>
    </div>
  );

  if (step === 'details') return (
    <div>
      {head('שלב 3 מתוך 3', () => setStep('time'))}
      <h1 className="mt8" style={{ fontSize: 28 }}>כמעט סיימנו</h1>
      <div className="panel mt16">
        <p>{svcs.map((s) => s.name).join(' + ')}</p>
        <p className="mu num">{new Date(slot!.start).toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric', timeZone: 'Asia/Jerusalem' })} · {fmtTime(slot!.start)}</p>
        {svcs.some((s) => s.deposit) && <p className="amber small mt8">נדרשת מקדמה של {shekel(svcs.reduce((a, s) => a + s.deposit, 0))} כדי לשמור את השעה</p>}
      </div>
      <form className="col mt16" onSubmit={(e) => { e.preventDefault(); book(); }}>
        <div className="field"><label htmlFor="nm">שם מלא</label><input id="nm" className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoComplete="name" /></div>
        {needForms.map((f) => (
          <fieldset key={f.id} className="col panel" style={{ border: '1px solid var(--ln)' }}>
            <legend className="small mu">{f.name}{f.isHealth ? ' · נשמר מוצפן, רק בעל/ת העסק רואה' : ''}</legend>
            {f.fields.map((fl) => fl.type === 'check' ? (
              <label key={fl.id} className="check"><input type="checkbox" required={fl.required} checked={!!forms[f.id]?.[fl.id]} onChange={(e) => setForms({ ...forms, [f.id]: { ...forms[f.id], [fl.id]: e.target.checked } })} /><span>{fl.label}</span></label>
            ) : (
              <div key={fl.id} className="field"><label htmlFor={`${f.id}-${fl.id}`}>{fl.label}{fl.required ? '' : ' (לא חובה)'}</label>
                {fl.type === 'yesno' ? <select id={`${f.id}-${fl.id}`} className="input" required={fl.required} value={String(forms[f.id]?.[fl.id] ?? '')} onChange={(e) => setForms({ ...forms, [f.id]: { ...forms[f.id], [fl.id]: e.target.value } })}><option value="">בחירה…</option><option>כן</option><option>לא</option></select>
                  : <textarea id={`${f.id}-${fl.id}`} className="input" required={fl.required} value={String(forms[f.id]?.[fl.id] ?? '')} onChange={(e) => setForms({ ...forms, [f.id]: { ...forms[f.id], [fl.id]: e.target.value } })} />}
              </div>
            ))}
          </fieldset>
        ))}
        <div className="field"><label htmlFor="nt">הערה לעסק (לא חובה)</label><input id="nt" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} /></div>
        <label className="check"><input type="checkbox" checked={policy} onChange={(e) => setPolicy(e.target.checked)} required /><span className="small">קראתי ומאשר/ת את מדיניות הביטול: <span className="mu">{d.policy}</span></span></label>
        <label className="check"><input type="checkbox" checked={mkt} onChange={(e) => setMkt(e.target.checked)} /><span className="small">אשמח לקבל עדכונים ומבצעים מ{B.name} (לא חובה)</span></label>
        {err && <p className="err" role="alert">{err}</p>}
        {alts && <div className="row wrap gap8">{alts.map((a) => <button type="button" key={a.start} className="chip num" onClick={() => { setSlot(a); setAlts(null); setErr(null); }}>{new Date(a.start).toLocaleDateString('he-IL', { weekday: 'short', timeZone: 'Asia/Jerusalem' })} {fmtTime(a.start)}</button>)}</div>}
        <button className="btn accent block" disabled={busy || !policy || !name.trim()}>{busy ? 'קובע…' : 'קביעת התור'}</button>
      </form>
    </div>
  );

  // done
  const pending = res.status === 'pending_deposit', approval = res.status === 'pending_approval';
  return (
    <div className="col" role="status">
      <h1 className="mt24">{pending ? 'עוד צעד קטן' : approval ? 'הבקשה נשלחה' : 'נקבע ✓'}</h1>
      <p style={{ fontSize: 20 }}>{res.when}</p>
      <p className="mu">{svcs.map((s) => s.name).join(' + ')} · {B.name}</p>
      {pending && <><p className="amber">השעה שמורה לך ל-{res.holdMinutes} דקות. אחרי תשלום המקדמה התור מאושר.</p><a className="btn accent block" href={res.payUrl}>תשלום מקדמה {shekel(res.deposit)}</a></>}
      {approval && <p className="mu">{B.name} יאשרו בקרוב ונשלח לך הודעה בוואטסאפ.</p>}
      {!pending && !approval && <p className="mu">שלחנו אישור בוואטסאפ, ותגיע תזכורת לפני התור.</p>}
      <div className="row wrap gap8 mt16">
        <a className="btn sm" href={ics(`${svcs.map((s) => s.name).join(' + ')} · ${B.name}`, res.start, new Date(+new Date(res.start) + total * 60000).toISOString(), [B.address, B.city].filter(Boolean).join(', '))} download="appointment.ics">הוספה ליומן</a>
        <a className="btn sm" href={res.manage}>שינוי או ביטול</a>
      </div>
      {!embed && <InstallButton name={d.brand.shortName} slug={B.slug} />}
      {!embed && <button className="link mt16" onClick={() => { setStep('home'); setSel([]); setSlot(null); setRes(null); loadMe(); }}>חזרה לדף העסק</button>}
    </div>
  );
}
