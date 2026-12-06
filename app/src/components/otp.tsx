'use client';
import { useState } from 'react';
import { api, PhoneInput, ApiError } from './ui';

/** אימות טלפון בקוד SMS. kind=user לבעלי עסקים וצוות, customer ללקוחות */
export function PhoneOtp({ kind, onDone, title = 'מה מספר הנייד?', cta = 'שלחו לי קוד' }: { kind: 'user' | 'customer'; onDone: (phone: string) => void; title?: string; cta?: string }) {
  const [phone, setPhone] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [dev, setDev] = useState<string | null>(null);

  async function send(e?: React.FormEvent) {
    e?.preventDefault(); setErr(null); setBusy(true);
    try { const r = await api('/api/auth/otp', { body: { phone } }); setSent(r.phone); setDev(r.devCode || null); setCode(''); }
    catch (e: any) { setErr((e as ApiError).message); } finally { setBusy(false); }
  }
  async function verify(v: string) {
    setErr(null); setBusy(true);
    try { await api('/api/auth/verify', { body: { phone: sent, code: v, kind } }); onDone(sent!); }
    catch (e: any) { setErr(e.message); setCode(''); } finally { setBusy(false); }
  }
  if (!sent) return (
    <form className="col" onSubmit={send}>
      <div className="field"><label htmlFor="phone">{title}</label><PhoneInput value={phone} onChange={setPhone} autoFocus /></div>
      {err && <p className="err" role="alert">{err}</p>}
      <button className="btn accent block" disabled={busy || phone.replace(/\D/g, '').length < 9}>{busy ? 'שולח…' : cta}</button>
      <p className="hint">נשלח קוד בן 6 ספרות ב-SMS. בלי סיסמאות.</p>
    </form>
  );
  return (
    <div className="col">
      <div className="field">
        <label htmlFor="code">הקוד שנשלח ל-<span className="ltr">{sent.replace('+972', '0')}</span></label>
        <input id="code" className="input code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} autoFocus
          onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 6); setCode(v); if (v.length === 6) verify(v); }} />
      </div>
      {dev && <p className="hint">מצב פיתוח: הקוד הוא <b className="ltr">{dev}</b></p>}
      {err && <p className="err" role="alert">{err}</p>}
      <div className="row between">
        <button className="link" onClick={() => setSent(null)}>מספר אחר</button>
        <button className="link" onClick={() => send()} disabled={busy}>שלחו שוב</button>
      </div>
    </div>
  );
}
