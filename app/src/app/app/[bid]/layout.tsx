'use client';
import { use } from 'react';
import { BizShell } from '@/components/biz';
export default function L({ children, params }: { children: React.ReactNode; params: Promise<{ bid: string }> }) {
  const { bid } = use(params);
  return <BizShell bid={bid}>{children}</BizShell>;
}
