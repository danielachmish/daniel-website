#!/usr/bin/env python3
"""brand_check.py <brand.json> [--final]: בדיקת ערכת מותג לפני שתבנית משתמשת בה. יוצא 1 על FAIL."""
import json, os, re, sys

def lum(h):
    h = h.lstrip('#'); h = ''.join(c * 2 for c in h) if len(h) == 3 else h
    def ch(v):
        v = int(v, 16) / 255
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = (ch(h[i:i + 2]) for i in (0, 2, 4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b

def ratio(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)

def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    final = '--final' in sys.argv
    if not args:
        print(__doc__); return 2
    path = args[0]; base = os.path.dirname(os.path.abspath(path))
    fails, warns = [], []
    try:
        b = json.load(open(path, encoding='utf-8'))
    except Exception as e:
        print(f"FAIL  לא ניתן לקרוא {path}: {e}"); return 1
    c = b.get('colors') or {}
    hexre = re.compile(r'^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$')
    for k in ('bg', 'text', 'accent', 'onAccent'):
        if k not in c: fails.append(f"חסר צבע colors.{k}")
        elif not hexre.match(str(c[k])): fails.append(f"colors.{k}='{c[k]}' אינו צבע הקסדצימלי")
    ok = lambda *ks: all(k in c and hexre.match(str(c[k])) for k in ks)
    for fg, bg, need in (('text', 'bg', 4.5), ('onAccent', 'accent', 4.5), ('muted', 'bg', 4.5), ('text', 'surface', 4.5)):
        if ok(fg, bg):
            r = ratio(c[fg], c[bg])
            (fails if r < need and fg != 'muted' else warns if r < need else []).append(
                f"ניגודיות {fg} מול {bg}: {r:.2f}:1 (צריך {need}:1)")
    if ok('accent', 'bg') and ratio(c['accent'], c['bg']) < 3:
        warns.append(f"accent כמעט לא נראה על bg ({ratio(c['accent'], c['bg']):.2f}:1): כפתורים ייבלעו ברקע")
    logo = b.get('logo') or {}
    if not any(logo.values()):
        (fails if final else warns).append("אין לוגו (logo.onDark / logo.onLight)")
    for k, p in logo.items():
        if not p: continue
        fp = p if os.path.isabs(p) else os.path.join(base, p)
        if not os.path.exists(fp): fails.append(f"logo.{k}: הקובץ {p} לא קיים")
        else:
            try:
                from PIL import Image
                w, h = Image.open(fp).size
                if max(w, h) < 400: warns.append(f"logo.{k} קטן ({w}x{h}): ייראה מטושטש בפלאייר. עדיף SVG או 1000px+")
            except Exception:
                pass
    for k in ('name', 'phone', 'site', 'tagline'):
        v = b.get(k)
        if not v: warns.append(f"חסר {k}")
        elif re.search(r'\[[^\]]+\]', str(v)) or v == 'שם העסק':
            (fails if final else warns).append(f"{k} עדיין placeholder: {v}")
    for w in warns: print(f"WARN  {w}")
    for f in fails: print(f"FAIL  {f}")
    print(f"סיכום: {'FAIL' if fails else 'PASS'} — {len(fails)} FAIL, {len(warns)} WARN")
    return 1 if fails else 0

if __name__ == '__main__':
    sys.exit(main())
