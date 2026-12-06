// חשבוניות: בפיילוט עובדים עם ספק קיים של העסק (Morning / iCount וכו').
// החיבור: יצירת מסמך דרך API של הספק, או קישור ידני להפקה אצל הספק.
export type InvoiceReq = { businessName: string; customerName: string; customerPhone: string; amountAgorot: number; description: string; method: string };

export async function issueInvoice(settings: any, r: InvoiceReq): Promise<{ url: string | null; manualUrl: string | null }> {
  const prov = settings?.invoices?.provider || 'none';
  if (prov === 'none') return { url: null, manualUrl: null };
  if ((process.env.INVOICES_PROVIDER || 'mock') === 'mock') {
    return { url: null, manualUrl: providerManualUrl(prov) };
  }
  // חיבור API אמיתי יתווסף אחרי בחירת הספק (שלב 0, משימה 0.6)
  return { url: null, manualUrl: providerManualUrl(prov) };
}

export function providerManualUrl(prov: string): string | null {
  return ({ morning: 'https://app.greeninvoice.co.il/documents/new', icount: 'https://app.icount.co.il/', ezcount: 'https://app.ezcount.co.il/', rivhit: 'https://online.rivhit.co.il/' } as Record<string, string>)[prov] || null;
}
