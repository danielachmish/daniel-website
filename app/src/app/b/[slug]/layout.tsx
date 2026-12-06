// כל דפי העסק: המותג של העסק (צבעים מהלוגו, אייקון, מניפסט נפרד לכל עסק)
import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { pageData } from '@/server/public';

async function load(slug: string) { try { return await pageData(slug); } catch { return null; } }

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const d = await load(slug);
  if (!d) return { title: 'לא נמצא' };
  return {
    title: { absolute: d.business.name },
    description: d.business.about?.slice(0, 160) || `קביעת תור ב${d.business.name}`,
    manifest: `/b/${slug}/manifest.webmanifest`,
    applicationName: d.brand.shortName,
    appleWebApp: { capable: true, title: d.brand.shortName, statusBarStyle: d.brand.theme === 'dark' ? 'black-translucent' : 'default' },
    icons: { icon: `/b/${slug}/icon/192?v=${d.brand.iconVersion}`, apple: `/b/${slug}/icon/apple?v=${d.brand.iconVersion}` },
    openGraph: { title: d.business.name, description: d.business.about || undefined, images: d.brand.logo ? [d.brand.logo] : undefined },
  };
}
export async function generateViewport({ params }: { params: Promise<{ slug: string }> }): Promise<Viewport> {
  const { slug } = await params;
  const d = await load(slug);
  return { themeColor: d?.brand.bg || '#0B0B0C', width: 'device-width', initialScale: 1, viewportFit: 'cover' };
}

export default async function BizLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const d = await load(slug);
  if (!d) notFound();
  const vars = { '--accent': d.brand.accent, '--accent-ink': d.brand.ink, '--accent-soft': `color-mix(in srgb, ${d.brand.accent} 14%, transparent)` } as React.CSSProperties;
  return <div className={d.brand.theme === 'light' ? 'light' : ''} style={{ ...vars, background: 'var(--bg)', color: 'var(--tx)', minHeight: '100dvh' }}>{children}</div>;
}
