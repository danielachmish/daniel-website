'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useData, Skeleton, ErrorLine, api } from '@/components/ui';

export default function Admin() {
  const a = useData('/api/admin');
  const r = useRouter();
  useEffect(() => { if (a.error?.status === 401) r.replace('/login?next=/admin'); }, [a.error]); // eslint-disable-line
  if (a.loading) return <main className="page wide"><Skeleton /></main>;
  if (a.error) return <main className="page"><ErrorLine error={a.error} /></main>;
  const t = a.data.totals;
  return (
    <main className="page wide">
      <h1>ניהול ביומן</h1>
      <div className="row gap24 wrap mt16">
        <div><div className="big" style={{ fontSize: 48 }}>{t.active}</div><p className="mu small">עסקים פעילים</p></div>
        <div><div className="big" style={{ fontSize: 48 }}>${(t.cost_month / 1e6).toFixed(2)}</div><p className="mu small">עלות הודעות ו-AI החודש</p></div>
        <div><div className={`big ${t.failed_24h ? 'coral' : ''}`} style={{ fontSize: 48 }}>{t.failed_24h}</div><p className="mu small">הודעות שנכשלו (24 ש׳)</p></div>
        <div><div className={`big ${t.stuck ? 'amber' : ''}`} style={{ fontSize: 48 }}>{t.stuck}</div><p className="mu small">תקועות בתור שליחה</p></div>
      </div>
      <div style={{ overflowX: 'auto' }}><table className="t mt24"><thead><tr><th>עסק</th><th>סוג</th><th>נפתח</th><th>תורים 30 י׳</th><th>לקוחות</th><th>עלות החודש</th><th>וואטסאפ</th><th>מנוי</th><th>מצב</th></tr></thead>
        <tbody>{a.data.businesses.map((b: any) => <tr key={b.id}>
          <td><a href={`/b/${b.slug}`} target="_blank" rel="noreferrer">{b.name}</a><div className="tiny dim">{b.city}</div></td><td>{b.business_type}</td><td className="num">{new Date(b.created_at).toLocaleDateString('he-IL')}</td>
          <td className="num">{b.appts_30d}</td><td className="num">{b.customers}</td><td className="num">${(b.cost_month / 1e6).toFixed(2)}</td><td>{b.whatsapp_status}{b.whatsapp_phone ? <div className="tiny dim num">{b.whatsapp_phone}</div> : null}
            {b.wa_requested && <button className="chip teal mt8" title={`Phone Number ID ${b.wa_requested}: לאשר רק אחרי אימות ב-Meta Business Manager שהמספר שייך לעסק`} onClick={async () => { try { await api('/api/admin', { method: 'PATCH', body: { id: b.id, whatsapp: 'approve' } }); a.reload(); } catch (e: any) { alert(e.message); } }}>לאשר {b.wa_requested}</button>}
            {b.whatsapp_status === 'connected' && <button className="chip mt8" onClick={async () => { if (confirm('לנתק את המספר של העסק?')) { await api('/api/admin', { method: 'PATCH', body: { id: b.id, whatsapp: 'disconnect' } }); a.reload(); } }}>ניתוק</button>}</td>
          <td>{b.sub_status}{b.trial_ends_at ? <div className="tiny dim">עד {new Date(b.trial_ends_at).toLocaleDateString('he-IL')}</div> : null}</td>
          <td><button className="chip" onClick={async () => { await api('/api/admin', { method: 'PATCH', body: { id: b.id, status: b.status === 'active' ? 'paused' : 'active' } }); a.reload(); }}>{b.status === 'active' ? 'פעיל' : 'מושהה'}</button></td>
        </tr>)}</tbody></table></div>
      <p className="hint mt16">גישה לנתוני עסק לצורך תמיכה: רק באישור הבעלים, לזמן מוגבל, ונרשמת ביומן הפעולות של העסק.</p>
    </main>
  );
}
