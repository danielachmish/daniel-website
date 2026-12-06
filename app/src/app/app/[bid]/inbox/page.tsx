'use client';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useBiz, useLive, PageHead } from '@/components/biz';
import { Skeleton, ErrorLine, api, useToast } from '@/components/ui';

const when = (iso: string) => { const d = new Date(iso); const today = d.toDateString() === new Date().toDateString(); return today ? d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' }); };

function Inbox() {
  const { bid } = useBiz();
  const sp = useSearchParams(); const r = useRouter();
  const cid = sp.get('c');
  const [filter, setFilter] = useState<'' | 'attention' | 'human'>('');
  const list = useLive(`/api/b/${bid}/inbox${filter ? `?filter=${filter}` : ''}`);
  return (
    <main className="page wide">
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 380px) minmax(0, 1fr)', gap: 24 }} className="inbox-grid">
        <section style={{ display: cid ? undefined : 'block' }} className={cid ? 'hide-mobile' : ''}>
          <PageHead title="הודעות" sub="הבוט עונה. כאן רואים הכול ונכנסים כשצריך." />
          <div className="row gap8">{([['', 'הכול'], ['attention', 'דורש מענה'], ['human', 'אצלי']] as const).map(([k, t]) => <button key={k} className={`chip ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>{t}</button>)}</div>
          {list.loading && !list.data ? <Skeleton /> : list.error && !list.data ? <ErrorLine error={list.error} onRetry={list.reload} /> : (
            <div className="list mt16">{list.data.conversations.length === 0 ? <p className="empty">אין שיחות עדיין</p> : list.data.conversations.map((c: any) => (
              <Link key={c.id} className="item" href={`?c=${c.id}`} aria-current={cid === c.id ? 'true' : undefined} style={{ background: cid === c.id ? 'var(--bg2)' : undefined, borderRadius: 12, paddingInline: 8 }}>
                {c.needs_attention ? <span className="dot" style={{ background: 'var(--amber)' }} aria-label="דורש מענה" /> : <span className="dot" />}
                <div className="w"><span>{c.customer_name || c.peer_phone.replace('+972', '0')}</span><small style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.last_dir === 'out' ? '↩ ' : ''}{c.last_body}</small></div>
                <span className="tiny dim">{when(c.last_message_at)}{c.mode === 'human' ? ' · אצלך' : ''}</span>
              </Link>))}</div>
          )}
        </section>
        <section>{cid ? <Thread id={cid} onBack={() => r.push('?')} onChanged={list.reload} /> : <p className="empty hide-mobile">בחרו שיחה</p>}</section>
      </div>
      <style>{`@media (max-width: 860px){ .inbox-grid{ grid-template-columns: 1fr !important } .hide-mobile{ display:none } }`}</style>
    </main>
  );
}

function Thread({ id, onBack, onChanged }: { id: string; onBack: () => void; onChanged: () => void }) {
  const { bid } = useBiz();
  const t = useLive(`/api/b/${bid}/inbox/${id}`);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [t.data?.messages?.length]);
  async function send(e: React.FormEvent) {
    e.preventDefault(); if (!text.trim()) return;
    setBusy(true);
    try { await api(`/api/b/${bid}/inbox/${id}/reply`, { body: { text } }); setText(''); t.reload(); onChanged(); } catch (e: any) { toast(e.message); } finally { setBusy(false); }
  }
  async function mode(m: 'bot' | 'human') { await api(`/api/b/${bid}/inbox/${id}`, { method: 'PATCH', body: { mode: m, resolved: true } }); toast(m === 'bot' ? 'הבוט חזר לענות בשיחה' : 'השיחה אצלך'); t.reload(); onChanged(); }
  if (!t.data) return <Skeleton />;
  const c = t.data.conversation;
  return (
    <div className="col" style={{ minHeight: '70dvh' }}>
      <div className="row between wrap">
        <div className="row gap8"><button className="iconbtn" aria-label="חזרה לרשימה" onClick={onBack}>→</button><div><h2>{c.customer_name || c.peer_phone.replace('+972', '0')}</h2><p className="mu small ltr">{c.peer_phone.replace('+972', '0')}</p></div></div>
        <div className="row gap8">
          {c.customer_id && <Link className="btn sm" href={`/app/${bid}/customers/${c.customer_id}`}>כרטיס לקוח</Link>}
          {c.mode === 'human' ? <button className="btn sm" onClick={() => mode('bot')}>להחזיר לבוט</button> : <button className="btn sm" onClick={() => mode('human')}>לקחת את השיחה</button>}
        </div>
      </div>
      {c.needs_attention && <p className="panel amber small">{c.attention_reason || 'הבוט העביר אליך'}</p>}
      <div className="col gap8 grow" role="log" aria-live="polite" style={{ overflowY: 'auto', maxHeight: '60dvh', padding: '8px 0' }}>
        {t.data.messages.map((m: any) => (
          <div key={m.id} style={{ alignSelf: m.direction === 'in' ? 'flex-start' : 'flex-end', maxWidth: '80%', background: m.direction === 'in' ? 'var(--bg2)' : m.author === 'staff' ? 'var(--accent-soft)' : 'var(--bg3)', borderRadius: 16, padding: '8px 12px' }}>
            <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
            {m.buttons?.length > 0 && <div className="row wrap gap4 mt8">{m.buttons.map((b: any) => <span key={b.id} className="chip tiny">{b.title}</span>)}</div>}
            <div className="tiny dim mt8">{m.direction === 'out' ? (m.author === 'bot' ? 'בוט' : m.author === 'staff' ? 'את/ה' : 'מערכת') + ' · ' : ''}{when(m.created_at)}{m.status === 'failed' ? ' · לא נשלח' : ''}</div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <form className="row gap8" onSubmit={send}>
        <input className="input grow" aria-label="הודעה" placeholder={c.mode === 'bot' ? 'כתיבה כאן תעביר את השיחה אליך' : 'הודעה…'} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn accent" disabled={busy || !text.trim()}>שליחה</button>
      </form>
    </div>
  );
}
export default function Page() { return <Suspense><Inbox /></Suspense>; }
