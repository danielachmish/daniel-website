'use client';
import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Aura } from '@/components/ui';
import { PhoneOtp } from '@/components/otp';

function Login() {
  const r = useRouter(); const sp = useSearchParams();
  const next = sp.get('next');
  return (
    <main className="page">
      <Aura />
      <div style={{ position: 'relative' }}>
        <h1>כניסה</h1>
        <p className="mu mt8">לבעלי עסקים ולצוות.</p>
        <div className="mt24"><PhoneOtp kind="user" onDone={() => r.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : '/app')} /></div>
      </div>
    </main>
  );
}
export default function Page() { return <Suspense><Login /></Suspense>; }
