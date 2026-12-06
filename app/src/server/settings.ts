export type BizSettings = {
  booking: { slotStepMin: number; minNoticeMin: number; maxAdvanceDays: number; existingOnly: boolean; selfBooking: boolean; approval: 'none' | 'all' | 'new'; avoidGaps: boolean };
  closedShabbat: boolean;
  cancel: { windowHours: number; lateFeeAgorot: number; noShowFeeAgorot: number; policyText: string };
  deposit: { holdMinutes: number; requireForNew: boolean };
  reminders: { hoursBefore: number[]; confirmDeadlineHours: number; quietShabbat: boolean };
  fill: { mode: 'sequential' | 'broadcast'; offerMinutes: number; includeEarlier: boolean; includeRegulars: boolean };
  invoices: { provider: 'none' | 'morning' | 'icount' | 'ezcount' | 'rivhit' | 'other'; url?: string };
  setup: { done: string[] };
};

export const DEFAULT_SETTINGS: BizSettings = {
  booking: { slotStepMin: 15, minNoticeMin: 60, maxAdvanceDays: 60, existingOnly: false, selfBooking: true, approval: 'none', avoidGaps: true },
  closedShabbat: true,
  cancel: { windowHours: 24, lateFeeAgorot: 0, noShowFeeAgorot: 0, policyText: '' },
  deposit: { holdMinutes: 15, requireForNew: false },
  reminders: { hoursBefore: [24, 3], confirmDeadlineHours: 4, quietShabbat: true },
  fill: { mode: 'sequential', offerMinutes: 15, includeEarlier: true, includeRegulars: true },
  invoices: { provider: 'none' },
  setup: { done: [] },
};

export function settingsOf(raw: any): BizSettings {
  const s: any = structuredClone(DEFAULT_SETTINGS);
  for (const k of Object.keys(s)) {
    if (raw?.[k] === undefined) continue;
    s[k] = typeof s[k] === 'object' && !Array.isArray(s[k]) ? { ...s[k], ...raw[k] } : raw[k];
  }
  return s;
}

/** חוק הגנת הצרכן (לפי הבנתנו, לאימות עם עו"ד): דמי ביטול בעסקת מכר מרחוק עד 5% או ₪100, הנמוך */
export function maxLegalCancelFee(priceAgorot: number) {
  return Math.min(Math.round(priceAgorot * 0.05), 10000);
}

export function cancellationPolicyText(s: BizSettings): string {
  if (s.cancel.policyText) return s.cancel.policyText;
  const parts = [`ביטול או שינוי עד ${s.cancel.windowHours} שעות לפני התור: ללא עלות.`];
  if (s.cancel.lateFeeAgorot > 0) parts.push(`ביטול מאוחר יותר: דמי ביטול של עד ₪${s.cancel.lateFeeAgorot / 100}, ולא יותר מהמותר בחוק.`);
  if (s.cancel.noShowFeeAgorot > 0) parts.push(`אי-הגעה בלי הודעה: חיוב של ₪${s.cancel.noShowFeeAgorot / 100}.`);
  return parts.join(' ');
}
