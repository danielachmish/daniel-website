// CSV קטן ובטוח: מרכאות, פסיקים בתוך מרכאות, BOM, מפריד ; או טאב (אקסל בעברית שומר לפעמים כך)
export function parseCsv(text: string): string[][] {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = (first.match(/\t/g) || []).length > (first.match(/,/g) || []).length ? '\t' : (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [], cur = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
      else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === sep) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cur += ch;
  }
  row.push(cur);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows.map((r) => r.map((c) => c.trim()));
}

const esc = (v: unknown) => {
  const s = v == null ? '' : v instanceof Date ? v.toISOString() : Array.isArray(v) ? v.join('|') : typeof v === 'object' ? JSON.stringify(v) : String(v);
  // מגן מהזרקת נוסחאות: כל ערך שמתחיל בתו שאקסל מפרש כנוסחה מקבל ' בהתחלה,
  // חוץ ממספר/טלפון "נקי" לגמרי (+972..., -12.5) כדי שמספרים יישארו מספרים
  const safe = /^[=+\-@\t\r]/.test(s) && !/^[+-]?[\d\s().-]+$/.test(s) ? "'" + s : s;
  return /[",\n\r]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
};
export function toCsv(rows: Record<string, unknown>[], cols?: string[]): string {
  const c = cols || (rows[0] ? Object.keys(rows[0]) : []);
  return '﻿' + [c.join(','), ...rows.map((r) => c.map((k) => esc(r[k])).join(','))].join('\r\n');
}
