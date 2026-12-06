'use client';
import { use } from 'react';
import Link from 'next/link';
import { useBiz, PageHead } from '@/components/biz';
import { SECTIONS } from '@/components/settings';

export default function Section({ params }: { params: Promise<{ section: string }> }) {
  const { section } = use(params);
  const { bid, isAdmin, cat } = useBiz();
  const S = SECTIONS[section];
  const allowed = S && (!S.admin || isAdmin) && (!S.owner || cat.me.role === 'owner');
  return (
    <main className="page">
      <Link className="link" href={`/app/${bid}/more`}>→ עוד</Link>
      {!allowed ? <p className="empty">אין גישה לעמוד הזה</p> : <><PageHead title={S.title} /><S.C /></>}
    </main>
  );
}
