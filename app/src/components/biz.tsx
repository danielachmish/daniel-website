'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { api, useData, Skeleton, ToastProvider, OfflineBanner } from './ui';

type Cat = { services: any[]; resources: any[]; rules: any[]; forms: any[]; business: { id: string; name: string; slug: string; timezone: string }; me: { role: 'owner' | 'manager' | 'reception' | 'staff'; staffResourceId: string | null; canSelfBook: boolean; name: string | null } };
type Ctx = { bid: string; cat: Cat; reloadCat: () => void; pulse: { v: string; attention: number; approvals: number; openSlots: number } | null; isAdmin: boolean; isFront: boolean };
const BizCtx = createContext<Ctx>(null as any);
export const useBiz = () => useContext(BizCtx);

/** נתונים שמתרעננים לבד כשמשהו השתנה (polling קל כל 15 שניות) */
export function useLive<T = any>(url: string | null) {
  const { pulse } = useBiz();
  const d = useData<T>(url);
  const [v, setV] = useState<string | null>(null);
  useEffect(() => { if (pulse && v !== null && pulse.v !== v) d.reload(); if (pulse) setV(pulse.v); }, [pulse?.v]); // eslint-disable-line
  return d;
}

export function BizShell({ bid, children }: { bid: string; children: ReactNode }) {
  const cat = useData<Cat>(`/api/b/${bid}/catalog`);
  const [pulse, setPulse] = useState<Ctx['pulse']>(null);
  const r = useRouter();
  const path = usePathname();
  useEffect(() => {
    let alive = true;
    const tick = () => { if (document.visibilityState === 'visible') api(`/api/b/${bid}/pulse`).then((p) => alive && setPulse(p)).catch(() => {}); };
    tick(); const t = setInterval(tick, 15000);
    document.addEventListener('visibilitychange', tick);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', tick); };
  }, [bid]);
  useEffect(() => { if (cat.error?.status === 401) r.replace(`/login?next=${encodeURIComponent(path)}`); }, [cat.error]); // eslint-disable-line
  if (cat.error && cat.error.status !== 401) return <main className="page"><h1>אין גישה</h1><p className="mu mt8">{cat.error.message}</p><Link className="btn mt24" href="/app">לעסקים שלי</Link></main>;
  if (!cat.data) return <main className="page"><Skeleton lines={6} /></main>;
  const role = cat.data.me.role;
  const isAdmin = role === 'owner' || role === 'manager';
  const isFront = isAdmin || role === 'reception';
  const tabs = [
    { href: `/app/${bid}`, label: 'היום' },
    { href: `/app/${bid}/calendar`, label: 'יומן' },
    ...(isFront ? [{ href: `/app/${bid}/inbox`, label: 'הודעות', badge: pulse?.attention }] : []),
    { href: `/app/${bid}/customers`, label: 'לקוחות' },
    { href: `/app/${bid}/more`, label: 'עוד', badge: isFront ? pulse?.openSlots : 0 },
  ];
  const on = (h: string) => (h === `/app/${bid}` ? path === h : path.startsWith(h));
  return (
    <BizCtx.Provider value={{ bid, cat: cat.data, reloadCat: cat.reload, pulse, isAdmin, isFront }}>
      <ToastProvider>
        <OfflineBanner savedAt={cat.savedAt} />
        <div className="with-rail">{children}</div>
        <nav className="tabbar glass" aria-label="ניווט ראשי">
          {tabs.map((t) => <Link key={t.href} href={t.href} className={on(t.href) ? 'on' : ''} aria-current={on(t.href) ? 'page' : undefined}><i />{t.label}{t.badge ? <b aria-label={`${t.badge} חדשים`}>{t.badge}</b> : null}</Link>)}
        </nav>
      </ToastProvider>
    </BizCtx.Provider>
  );
}

export const staffName = (cat: Cat, id: string | null) => cat.resources.find((r) => r.id === id)?.name || '';
export const STATUS: Record<string, { t: string; c: string }> = {
  pending_approval: { t: 'ממתין לאישור', c: 'amber' }, pending_deposit: { t: 'ממתין למקדמה', c: 'amber' }, booked: { t: 'נקבע', c: '' },
  confirmed: { t: 'אישר/ה הגעה', c: 'teal' }, arrived: { t: 'הגיע/ה', c: 'teal' }, completed: { t: 'הסתיים', c: 'mu' }, cancelled: { t: 'בוטל', c: 'coral' }, no_show: { t: 'לא הגיע/ה', c: 'coral' },
};
export function PageHead({ title, sub, actions }: { title: string; sub?: string; actions?: ReactNode }) {
  return <header className="row between wrap" style={{ marginBottom: 16 }}><div><h1>{title}</h1>{sub && <p className="mu">{sub}</p>}</div>{actions && <div className="row gap8">{actions}</div>}</header>;
}
