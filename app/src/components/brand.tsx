'use client';
import type { ReactNode } from 'react';
import { Aura } from './ui';
export function BrandShell({ b, children }: { b?: { accent: string; ink: string; theme?: string } | null; children: ReactNode }) {
  const st = b ? ({ '--accent': b.accent, '--accent-ink': b.ink, background: 'var(--bg)', color: 'var(--tx)', minHeight: '100dvh' } as React.CSSProperties) : undefined;
  return <div className={b?.theme === 'light' ? 'light' : ''} style={st}><main className="page"><Aura tone="brand" light={b?.theme === 'light'} /><div style={{ position: 'relative' }}>{children}</div></main></div>;
}
