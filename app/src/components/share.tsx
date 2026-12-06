'use client';
import { useEffect, useState } from 'react';
import { useToast } from './ui';

/** קישור לדף העסק, QR להדפסה, טקסט לביו באינסטגרם ושיתוף בוואטסאפ */
export function ShareKit({ url, name }: { url: string; name: string }) {
  const [qr, setQr] = useState<string | null>(null);
  const toast = useToast();
  useEffect(() => { import('qrcode').then((Q) => Q.toDataURL(url, { margin: 1, width: 480 }).then(setQr)).catch(() => {}); }, [url]);
  const bio = `לקביעת תור ב${name} 👇\n${url}`;
  const copy = async (t: string, what: string) => { try { await navigator.clipboard.writeText(t); toast(`${what} הועתק`); } catch { toast('לא הצלחנו להעתיק. אפשר לסמן ולהעתיק ידנית'); } };
  return (
    <div className="col">
      <div className="panel row between">
        <span className="ltr small" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{url.replace(/^https?:\/\//, '')}</span>
        <button className="btn sm" onClick={() => copy(url, 'הקישור')}>העתקה</button>
      </div>
      <div className="row wrap gap8">
        <a className="btn sm" href={`https://wa.me/?text=${encodeURIComponent(bio)}`} target="_blank" rel="noreferrer">שיתוף בוואטסאפ</a>
        <button className="btn sm" onClick={() => copy(bio, 'הטקסט לביו')}>טקסט לביו באינסטגרם</button>
        {qr && <a className="btn sm" href={qr} download={`qr-${name}.png`}>הורדת QR להדפסה</a>}
      </div>
      {qr && <img src={qr} alt={`קוד QR לדף של ${name}`} width={160} height={160} style={{ borderRadius: 12, background: '#fff', padding: 6 }} />}
    </div>
  );
}

/** תצוגה של האייקון על מסך הבית של הלקוח */
export function HomeScreenPreview({ icon, shortName, bg = '#0B0B0C' }: { icon: string | null; shortName: string; bg?: string }) {
  const apps = ['#3A3A3C', '#2C2C2E', '#48484A'];
  return (
    <div aria-label="כך זה ייראה במסך הבית של הלקוח" role="img" style={{ width: 240, padding: 18, borderRadius: 28, background: 'linear-gradient(160deg,#1b2735,#090a0f)', display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 14, direction: 'ltr' }}>
      {[0, 1, 2].map((i) => <div key={i} style={{ textAlign: 'center' }}><div style={{ width: 44, height: 44, borderRadius: 11, background: apps[i], margin: '0 auto' }} /><div style={{ fontSize: 9, color: '#ccc', marginTop: 4 }}>App</div></div>)}
      <div style={{ textAlign: 'center' }}>
        {icon ? <img src={icon} alt="" width={44} height={44} style={{ borderRadius: 11, display: 'block', margin: '0 auto', background: bg }} /> : <div style={{ width: 44, height: 44, borderRadius: 11, background: bg, margin: '0 auto' }} />}
        <div style={{ fontSize: 9, color: '#fff', marginTop: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', direction: 'rtl' }}>{shortName}</div>
      </div>
    </div>
  );
}
