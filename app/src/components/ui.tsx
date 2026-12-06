'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public data: any) { super(message); }
}

export async function api<T = any>(url: string, opts: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, { method: opts.method || (opts.body ? 'POST' : 'GET'), headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined, cache: 'no-store' });
  } catch {
    throw new ApiError(0, 'offline', 'אין חיבור לאינטרנט', null);
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, data.error || 'error', data.message || 'משהו השתבש', data);
  return data as T;
}

/** טעינת נתונים עם שמירה מקומית: בלי אינטרנט מוצג המידע האחרון שנשמר */
export function useData<T = any>(url: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!url) return;
    setLoading(true);
    try {
      const d = await api<T>(url);
      setData(d); setError(null); setSavedAt(null);
      try { localStorage.setItem('cache:' + url, JSON.stringify({ at: new Date().toISOString(), d })); } catch {}
    } catch (e: any) {
      setError(e);
      if (e.code === 'offline') {
        try {
          const c = JSON.parse(localStorage.getItem('cache:' + url) || 'null');
          if (c) { setData(c.d); setSavedAt(c.at); }
        } catch {}
      }
    } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, ...deps]);
  useEffect(() => { load(); }, [load]);
  return { data, error, loading, reload: load, savedAt, setData };
}

export function Aura({ tone = 'teal', light = false }: { tone?: 'teal' | 'amber' | 'coral' | 'brand'; light?: boolean }) {
  return (
    <div className="aura" aria-hidden>
      <div className={`orb ${tone}`} style={{ width: 460, height: 460, insetInlineStart: -140, top: -180 }} />
      {!light && <div className={`orb ${tone === 'amber' ? 'coral' : 'teal'}`} style={{ width: 300, height: 300, insetInlineEnd: -120, bottom: -60, opacity: 0.18 }} />}
    </div>
  );
}

export function Sheet({ open, onClose, children, label }: { open: boolean; onClose: () => void; children: ReactNode; label: string }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <>
      <div className="sheet-bg" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-label={label}>
        <div className="grab" />
        {children}
      </div>
    </>
  );
}

type ToastT = { text: string; undo?: () => void; id: number };
const ToastCtx = createContext<(t: string, undo?: () => void) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [t, setT] = useState<ToastT | null>(null);
  const timer = useRef<any>(null);
  const show = useCallback((text: string, undo?: () => void) => {
    clearTimeout(timer.current);
    setT({ text, undo, id: Date.now() });
    timer.current = setTimeout(() => setT(null), 5000);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {t && (
        <div className="toast" role="status" aria-live="polite">
          <span>{t.text}</span>
          {t.undo && <button onClick={() => { t.undo!(); setT(null); }}>בטל</button>}
        </div>
      )}
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

export function OfflineBanner({ savedAt }: { savedAt?: string | null }) {
  const [off, setOff] = useState(false);
  useEffect(() => {
    const u = () => setOff(!navigator.onLine);
    u();
    window.addEventListener('online', u); window.addEventListener('offline', u);
    return () => { window.removeEventListener('online', u); window.removeEventListener('offline', u); };
  }, []);
  if (!off && !savedAt) return null;
  const t = savedAt ? new Date(savedAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }) : null;
  return <div className="offline" role="status">לא מחובר{t ? `, עודכן ב-${t}` : ''}. צפייה בלבד</div>;
}

export function ErrorLine({ error, onRetry }: { error: { message: string } | null; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="row err mt16" role="alert">
      <span>{error.message}</span>
      {onRetry && <button className="link" onClick={onRetry}>נסה שוב</button>}
    </div>
  );
}

export function Skeleton({ lines = 4 }: { lines?: number }) {
  return <div className="col mt16" aria-busy="true" aria-label="טוען">{Array.from({ length: lines }).map((_, i) => <div key={i} className="skeleton" style={{ height: 52 }} />)}</div>;
}

export const shekel = (agorot: number) => '₪' + (agorot / 100).toLocaleString('he-IL', { maximumFractionDigits: 2 });
export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' });
export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric', timeZone: 'Asia/Jerusalem' });
export const ilDate = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(d);

export function PhoneInput({ value, onChange, id = 'phone', autoFocus }: { value: string; onChange: (v: string) => void; id?: string; autoFocus?: boolean }) {
  return <input id={id} className="input ltr" style={{ display: 'block', textAlign: 'right' }} type="tel" inputMode="tel" autoComplete="tel" placeholder="050-000-0000" value={value} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus} />;
}
export const minToHHMM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
