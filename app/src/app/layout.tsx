import type { Metadata, Viewport } from 'next';
import '@fontsource/rubik/300.css';
import '@fontsource/rubik/400.css';
import '@fontsource/rubik/500.css';
import '@fontsource/frank-ruhl-libre/300.css';
import '@fontsource/frank-ruhl-libre/400.css';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'ביומן', template: '%s · ביומן' },
  description: 'ניהול תורים שעובד בשבילך: וואטסאפ חכם, מילוי מקומות פנויים ותזכורות.',
  applicationName: 'ביומן',
};
export const viewport: Viewport = { themeColor: '#0B0B0C', width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="he" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
