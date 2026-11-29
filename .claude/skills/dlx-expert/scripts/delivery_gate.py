#!/usr/bin/env python3
"""delivery_gate.py: השער האחרון לפני מסירה. יוצא 1 אם אסור למסור.

  python3 delivery_gate.py <critic.json> <קובץ שנמסר> [קבצים נוספים שנמסרים...]

critic.json נכתב על ידי המבקר הנפרד (סוכן-משנה), לא על ידי מי שבנה:
  {
    "critic": "independent-subagent",          # חובה. "self" = ביקורת עצמית (מותר רק כשאין שום דרך להפעיל סוכן)
    "rubric": "references/business-strategy.md",
    "score": 21, "max": 24,                     # או "threshold" אחר מהמדריך
    "threshold": 20,
    "auto_fail": [],                            # כל פריט "נכשל אוטומטית" שנפגע; חייב להיות ריק
    "files": {"deck.pdf": "<sha256>", ...}      # הקבצים שהמבקר ראה בפועל, עם sha256
  }

בודק:
  1. המבקר נפרד (או "self" עם --self-ok, ואז המסירה חייבת לומר שהביקורת הייתה עצמית).
  2. ציון >= הסף, ואפס פריטי "נכשל אוטומטית".
  3. **הקובץ שנמסר הוא בדיוק הקובץ שהמבקר בדק** (אותו sha256). שינוי אחרי הביקורת, גם קטן,
     מחייב רינדור וביקורת חדשים (SKILL.md, שלב 7, תנאי סיום 1).
עזר: `python3 delivery_gate.py --hash <files...>` מדפיס את ה-sha256 כדי שהמבקר יכתוב אותם.
"""
import hashlib, json, os, sys


def sha(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def main(argv):
    if len(argv) >= 2 and argv[0] == '--hash':
        print(json.dumps({os.path.basename(p): sha(p) for p in argv[1:]}, ensure_ascii=False, indent=2))
        return 0
    self_ok = '--self-ok' in argv
    argv = [a for a in argv if a != '--self-ok']
    if len(argv) < 2:
        print(__doc__); return 2
    crit_path, delivered = argv[0], argv[1:]
    fails = []
    try:
        c = json.load(open(crit_path, encoding='utf-8'))
    except Exception as e:
        print(f"FAIL  אין דוח מבקר קריא ({crit_path}: {e}). בלי מבקר נפרד אין מסירה (SKILL.md שלב 7)"); return 1
    who = str(c.get('critic', '')).strip()
    if not who:
        fails.append('הדוח לא אומר מי המבקר')
    elif who == 'self' and not self_ok:
        fails.append('ביקורת עצמית. מותר רק אם אין שום דרך להפעיל סוכן (--self-ok), ואז כותבים את זה במסירה')
    score, thr = c.get('score'), c.get('threshold')
    if not isinstance(score, (int, float)) or not isinstance(thr, (int, float)):
        fails.append('חסר score או threshold מספריים')
    elif score < thr:
        fails.append(f"ציון {score}/{c.get('max', '?')} מתחת לסף {thr}. מתקנים (לא מוחקים) ומבקרים שוב")
    af = c.get('auto_fail') or []
    if af:
        fails.append(f"{len(af)} פריטי 'נכשל אוטומטית': " + ' | '.join(map(str, af[:5])))
    seen = c.get('files') or {}
    if not seen:
        fails.append('הדוח לא מפרט אילו קבצים המבקר ראה (files עם sha256)')
    for p in delivered:
        name = os.path.basename(p)
        if not os.path.exists(p):
            fails.append(f'{p} לא קיים'); continue
        want = seen.get(name) or seen.get(p)
        if not want:
            fails.append(f'{name} נמסר אבל המבקר לא ראה אותו')
        elif want != sha(p):
            fails.append(f'{name} השתנה אחרי הביקורת (sha256 שונה). רינדור וביקורת חדשים על הקובץ הזה בדיוק')
    for f in fails:
        print(f'FAIL  {f}')
    if not fails:
        print(f"PASS  מבקר {who}, ציון {score}/{c.get('max', '?')} (סף {thr}), 0 'נכשל אוטומטית', {len(delivered)} קבצים זהים למה שנבדק")
    print(f"סיכום: {'FAIL — לא מוסרים' if fails else 'PASS — אפשר למסור'}")
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
