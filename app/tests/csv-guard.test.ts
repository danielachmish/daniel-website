import { it, expect } from 'vitest';
import { toCsv } from '@/lib/csv';
it('x', () => {
  const o = (v: string) => toCsv([{ a: v }]).split('\r\n')[1];
  expect(o("-1+cmd|' /C calc'!A0")).toMatch(/^"?'/);
  expect(o('+1+HYPERLINK("x")')).toMatch(/^"?'/);
  expect(o('\t=1')).toMatch(/^"?'/);
  expect(o('=SUM(A1)')).toMatch(/^'/);
  expect(o('+972501234567')).toBe('+972501234567');
  expect(o('-12.5')).toBe('-12.5');
  expect(o('050-123-4567')).toBe('050-123-4567');
  expect(o('שלום')).toBe('שלום');
});
