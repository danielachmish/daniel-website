#!/usr/bin/env python3
"""qa_facts.py - fact and arithmetic QA for strategy / personal / research deliverables (Hebrew + English).

Usage:
  python3 qa_facts.py FILE.(md|txt|docx) [--final] [--max-age-months 24] [--today YYYY-MM-DD]
  python3 qa_facts.py plan.md deck.pptx model.xlsx [numbers.json] --cross

--cross: every "label: value" line and table cell (md/docx), deck number with its label (pptx, incl. deck_build
metadata), named result cell and label/value row of the results sheet (xlsx, cached or recalculated values) and
numbers.json entry is collected; the same label with different values in two files FAILs (rounding-tolerant).

What it checks (business-strategy.md "אמת במספרים", personal-life.md "מידע שמשתנה" / "תקציב שמסתכם"):
  * numbers reconcile - every statement is recomputed and a mismatch beyond rounding FAILs:
      - lists of "label: amount" lines followed by a total line (סה"כ / total / לתשלום ...), ranges included
        ("₪200–300" items vs a "₪1,000–1,500" total); a subtotal carries into the next total (subtotal + VAT)
      - VAT lines ("מע\"מ 18%: ₪180") against the amount above them; a rate other than 18% WARNs
      - explicit arithmetic "300 לקוחות × ₪99 × 12 = ₪356,400", "1,000 + 180 = 1,180", "≈" allows 2%
      - percentages of a stated base: "18% מ-₪1,000 = ₪180", "₪180, שהם 18% מ-₪1,000", "7 מתוך 10 (70%)"
      - change: "מ-1,000 ל-1,500, עלייה של 50%"
      - monthly vs yearly in one line: "₪500 לחודש (₪6,000 בשנה)" (an "או" / "or" between them = a plan
        discount, not arithmetic: skipped; a ratio of 9.5-12 WARNs)
      - markdown / Word tables: a total row against the column sums, qty × price = total per row,
        monthly × 12 = yearly per row, before-VAT × 1.18 = incl.-VAT per row
      - inverted money ranges ("₪5,000–3,000")
    Rounding: the tolerance is half a unit of the last digit shown (on every term and on the result); "כ-",
    "~", "≈", "בערך", "about" also allow the trailing zeros to be rounded, plus 2%.
  * sources - a line with a number about the outside world (market, statistics, competitors, prices of tickets /
    flights / fees, regulation, survey, CBS ...) needs a source WITH a date nearby: same line, the next line
    ("מקור: ..."), a parenthetical citation "(הלמ\"ס, 2025)", a URL plus a date, a footnote [1] that resolves,
    or the number repeated in a "מקורות" section. The client's own numbers marked as such ("לפי הלקוח",
    "הנחה:", "הערכה שלנו", "יעד", "תחזית", "דוגמת חישוב", "assumption", "target") are fine. "לבדוק" marks
    unverified information visibly (personal-life.md): WARN, never silent. Unsourced: FAIL with --final, else WARN.
  * leftovers - [לאשר ...], [להשלים ...], [...], template brackets like [שם העסק], TODO / TBD / {{x}}:
    FAIL with --final, else WARN.
  * stale sources - a source dated more than --max-age-months (default 24) before today: WARN.
  * external claims with no sources section (a heading, or a line starting "מקורות" / "Sources"): WARN.
  Not claims: small plain counts of the plan's own items ("12 משימות", "4 כרטיסים", "יום 2"); lines the client
  supplied ("הנחתי ש...", "שכתבתם"). Word operators count as arithmetic: "16 ₪ פחות 2.44 ₪ ... נשארים 7.14 ₪".
Exit 1 on any FAIL.
"""
import argparse
import datetime as dt
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from hebrew_text import HARD_LEFTOVER, OLD_MARKER, PLACEHOLDER  # noqa: E402

results = []


def log(level, msg):
    results.append((level, msg))


# ---------------------------------------------------------------- reading
INVIS = re.compile(r"[‎‏‪-‮⁦-⁩⁠﻿]")


def clean(s):
    s = INVIS.sub("", s).replace(" ", " ").replace(" ", " ")
    return s


def md_strip(s):
    s = re.sub(r"\*\*|__|`", "", s)
    s = re.sub(r"^\s*(?:>\s*)+", "", s)
    s = re.sub(r"^\s*(?:[-*+•]|\d{1,2}[.)])\s+(?:\[[ xX]\]\s+)?", "", s)
    return s.strip()


class Doc:
    """lines: [(kind, text)] kind = 'h' heading, 'p' paragraph, 'b' blank, 'r' table row (flattened);
    tables: [[cells]]"""

    def __init__(self):
        self.lines, self.tables = [], []
        self.task_rows = set()   # rows of a research-plan / to-collect table: planned work, not claims
        self.row_head = {}        # line index of a table row -> that table's header (context for the source check)
        self._tbl_end = set()

    def tables_end_at(self, n):
        return n in self._tbl_end


def read_md(path):
    d = Doc()
    raw = open(path, encoding="utf-8", errors="replace").read().splitlines()
    i = 0
    while i < len(raw):
        line = clean(raw[i])
        if line.strip().startswith("|"):
            rows = []
            while i < len(raw) and clean(raw[i]).strip().startswith("|"):
                cells = [md_strip(c) for c in clean(raw[i]).strip().strip("|").split("|")]
                if not all(re.fullmatch(r":?-{2,}:?|", c.strip()) for c in cells):
                    rows.append(cells)
                i += 1
            add_table(d, rows)
            continue
        prev = d.lines[-1] if d.lines else None
        if line.strip() and prev and prev[0] == "p" and prev[1] and not d.tables_end_at(len(d.lines)) and (
                re.match(r"^\s*(?:=|≈|×|\+|÷|כפול|ועוד|פחות|שווה)\s", line) or re.search(r"(?:=|≈|×|\+|÷)\s*$", prev[1])
                or (re.match(r"^\s{2,}\S", raw[i]) and not re.match(r"^\s*(?:[-*+•]|\d{1,2}[.)])\s", line))):
            d.lines[-1] = ("p", prev[1] + " " + md_strip(line))   # one paragraph wrapped over two lines
            i += 1
            continue
        if not line.strip():
            d.lines.append(("b", ""))
        elif re.match(r"^\s*#{1,6}\s", line):
            d.lines.append(("h", md_strip(re.sub(r"^\s*#{1,6}\s*", "", line))))
        else:
            d.lines.append(("p", md_strip(line)))
        i += 1
    return d


def add_table(d, rows):
    if not rows:
        return
    d.tables.append(rows)
    head = rows[0]
    head_txt = " | ".join(head)
    # a research plan / "data to collect" table lists work still to do ("איך בודקים", "סף מעבר", "מה צריך להביא"):
    # its numbers are targets of the research, not facts that need a source yet
    tasks = bool(re.search(r"איך בודקים|\bשיטה\b|סף מעבר|מה צריך להביא|לאיסוף|\bmethod\b|pass threshold|to collect", head_txt,
                           re.I))
    src_cols = {j for j, h in enumerate(head) if re.search(r"מקור|source|reference", h, re.I)}
    for r in rows:
        parts = []
        for j, c in enumerate(r):
            if j in src_cols and r is not head and c.strip():
                parts.append("מקור: " + c)
            else:
                parts.append(c)
        if r is not head:
            d.row_head[len(d.lines)] = head_txt
            if tasks:
                d.task_rows.add(len(d.lines))
        d.lines.append(("r", " | ".join(parts)))
    d.lines.append(("b", ""))
    d._tbl_end.add(len(d.lines))


def read_docx(path):
    try:
        import docx
        from docx.table import Table
        from docx.text.paragraph import Paragraph
    except ImportError:
        sys.exit("python-docx missing: pip install python-docx")
    doc = docx.Document(path)
    d = Doc()
    for el in doc.element.body.iterchildren():
        tag = el.tag.rsplit("}", 1)[-1]
        if tag == "p":
            p = Paragraph(el, doc)
            t = clean(p.text).strip()
            style = (p.style.name if p.style is not None else "") or ""
            if not t:
                d.lines.append(("b", ""))
            elif re.match(r"(Heading|Title|כותרת)", style):
                d.lines.append(("h", t))
            else:
                d.lines.append(("p", md_strip(t)))
        elif tag == "tbl":
            tb = Table(el, doc)
            rows = []
            for r in tb.rows:
                cells, prev = [], None
                for c in r.cells:              # merged cells repeat: keep one copy
                    if c._tc is prev:
                        continue
                    prev = c._tc
                    cells.append(clean(c.text).strip())
                rows.append(cells)
            add_table(d, rows)
    return d


# ---------------------------------------------------------------- numbers
SCALES = {"אלף": 1e3, "אלפים": 1e3, "K": 1e3, "k": 1e3, "thousand": 1e3, "מיליון": 1e6, "מ'": 1e6, "מלש\"ח": 1e6,
          "M": 1e6, "m": 1e6, "million": 1e6, "mn": 1e6, "מיליארד": 1e9, "B": 1e9, "bn": 1e9, "billion": 1e9}
NUM = re.compile(
    r"(?<![\w.,/:\d])"
    r"(?P<cur1>[₪$€]\s?)?"
    r"(?P<n>\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?![.,/:]\d)(?![\d])"
    r"(?:\s?(?P<scale>מיליארד|מיליון|מלש\"ח|אלפים|אלף|מ'(?=\s*[₪$€]|\s*ש)|thousand|million|billion|bn|mn|[KkMB](?![\w']))(?![\w\"]))?"
    r"(?:\s?(?P<pct>%))?"
    r"(?:\s?(?P<cur2>₪|ש\"ח|ש״ח|שקלים|שקל|אירו|יורו|דולרים|דולר|NIS|ILS|USD|EUR|\$|€)(?![\w]))?")
APPROX = re.compile(r"(?:כ-?|כ־|~|≈|בערך\s|about\s|approx\.?\s|around\s|roughly\s|כמעט\s)\s*[₪$€]?\s*$", re.I)


class Num:
    def __init__(self, m, line):
        self.start, self.end = m.start(), m.end()
        self.raw = m.group(0).strip()
        n = m.group("n")
        self.dec = len(n.split(".")[1]) if "." in n else 0
        self.scale = SCALES.get(m.group("scale") or "", 1.0)
        self.v = float(n.replace(",", "")) * self.scale
        self.pct = bool(m.group("pct"))
        self.cur = bool(m.group("cur1") or m.group("cur2"))
        self.thousands = "," in n
        before = line[max(0, self.start - 12):self.start]
        self.approx = bool(APPROX.search(before))
        # negative only when the minus is not a Hebrew prefix hyphen ("מ-1,000") and not a range dash
        self.neg = bool(re.search(r"(?:^|[\s(])[-−]$", line[max(0, self.start - 2):self.start]))
        if self.neg:
            self.v = -self.v
        self.lo = self.hi = self.v
        self.range = False
        # rounding slack of the digits shown: an integer count ("12 חודשים", "300 לקוחות", "2%") is exact
        self.half = 0.0 if (self.dec == 0 and self.scale == 1) else 0.5 * 10 ** (-self.dec) * self.scale
        zeros = len(n.replace(",", "").split(".")[0]) - len(n.replace(",", "").split(".")[0].rstrip("0")) \
            if self.dec == 0 else 0
        self.half_approx = 0.5 * 10 ** zeros * self.scale if zeros else max(self.half, 0.5 * self.scale)

    @property
    def unit(self):
        return "%" if self.pct else ("cur" if self.cur else "")

    def tol(self):
        """slack when this number is a RESULT: the computed value may be rounded to the digits shown (≥ 0.5)"""
        return max(self.half_approx if self.approx else self.half, 0.5)

    def __repr__(self):
        return f"Num({self.raw}={self.v})"


def nums(line):
    """Numbers in a line, ranges merged ("₪200–300" -> one Num with lo/hi). Years/times/dates are excluded
    by the regex lookarounds (they are still numbers, use is_year to filter)."""
    out = [Num(m, line) for m in NUM.finditer(line)]
    merged = []
    i = 0
    while i < len(out):
        a = out[i]
        if i + 1 < len(out):
            b = out[i + 1]
            sep = line[a.end:b.start]
            if re.fullmatch(r"\s*[–—-]\s*[₪$€]?\s*", sep) or re.fullmatch(r"\s*(?:עד|to)\s*[₪$€]?\s*", sep):
                if a.scale == 1 and b.scale != 1 and not a.thousands:
                    a.v = a.lo = a.hi = a.v * b.scale
                    a.half *= b.scale
                    a.half_approx *= b.scale
                    a.scale = b.scale
                a.pct = a.pct or b.pct
                a.cur = a.cur or b.cur
                a.range, a.lo, a.hi, a.end = True, a.v, b.v, b.end
                a.raw = line[a.start:b.end].strip()
                a.half = max(a.half, b.half)
                a.half_approx = max(a.half_approx, b.half_approx)
                a.approx = a.approx or b.approx
                merged.append(a)
                i += 2
                continue
        merged.append(a)
        i += 1
    return merged


def is_year(n):
    return not n.cur and not n.pct and not n.thousands and n.dec == 0 and n.scale == 1 and 1900 <= abs(n.v) <= 2100


def fmt(x):
    if abs(x) >= 100 or x == int(x):
        return f"{x:,.0f}"
    return f"{x:,.2f}"


TOTAL = re.compile(r"סה\"כ|סה״כ|סה''כ|סך הכל|סך הכול|סך-הכל|בסך הכול|בסה\"כ|ביחד|סכום כולל|עלות כוללת|תקציב כולל|"
                   r"לתשלום|\btotal\b|\bsum\b|grand total|subtotal|all in", re.I)
VAT = re.compile(r"מע\"מ|מע״מ|מעמ|\bVAT\b", re.I)
NOT_VAT_ITEM = re.compile(r"לפני|ללא|בלי|כולל|אחרי|before|excl|incl|after|net|gross", re.I)


def kv(line):
    """'label: amount' -> (label, Num) when the value part starts with a number."""
    m = re.match(r"^(?P<label>[^:\t]{1,80}?)\s*(?::|\t| – | — | - | = )\s*(?P<val>.+)$", line)
    if not m:
        return None
    label, val = m.group("label").strip(), m.group("val")
    if not re.match(r"^(?:כ-?|~|≈|בערך\s|about\s|approx\.?\s)?\s*[-−]?\s*[₪$€]?\s*\d", val, re.I):
        return None
    off = m.start("val")
    ns = [n for n in nums(line) if n.start >= off]
    if not ns or len(line[off:ns[0].start].strip()) > 8 or is_year(ns[0]):
        return None
    # 'label: a × b = c' — the item's value is the result after the last '=', not the first number
    eq = line.rfind("=")
    if eq > off and re.search(r"[×x*÷/+−-]", line[off:eq]):
        after = [n for n in ns if n.start > eq]
        if after:
            return label, after[0]
    return label, ns[0]


def close(expected, got, tol):
    return abs(expected - got) <= tol + 1e-9


# ---------------------------------------------------------------- arithmetic: lists with totals
def check_lists(d, stats):
    group, carry, pending = [], None, None

    def compare(total_label, tot, items, with_carry):
        if tot.unit == "%" and not all(n.unit == "%" for _, n in items):
            return None
        if any(n.unit == "%" for _, n in items) and tot.unit != "%":
            return None
        lo = sum(n.lo for _, n in items)
        hi = sum(n.hi for _, n in items)
        tol = sum(n.tol() for _, n in items) + tot.tol()
        if any(n.approx for _, n in items) or tot.approx:
            tol += 0.02 * abs(hi)
        if tot.range:
            ok = close(lo, tot.lo, tol) and close(hi, tot.hi, tol)
        elif lo != hi:
            ok = lo - tol <= tot.v <= hi + tol
        else:
            ok = close(lo, tot.v, tol)
        return ok, lo, hi

    def finish_total(label, tot, line):
        nonlocal group, carry
        items = [(lb, n) for lb, n in group]
        tries = []
        if carry is not None and items:
            tries.append(("carry", [carry] + items))
        if len(items) >= 2 or (carry is None and len(items) >= 2):
            tries.append(("plain", items))
        elif len(items) == 1 and carry is None:
            tries = []
        results_ = [(kind, compare(label, tot, its, kind == "carry"), its) for kind, its in tries]
        results_ = [r for r in results_ if r[1] is not None]
        if results_:
            stats["checked"] += 1
            if not any(r[1][0] for r in results_):
                kind, (ok, lo, hi), its = results_[-1] if len(results_) == 1 else results_[0]
                names = " + ".join(f"{lb.strip()[:18]} {n.raw}" for lb, n in its)[:160]
                got = fmt(lo) if lo == hi else f"{fmt(lo)}–{fmt(hi)}"
                log("FAIL", f"סכום לא מתיישב: '{label.strip()[:40]}' = {tot.raw}, אבל הפריטים מסתכמים ל-{got} "
                            f"({names})")
        carry = (label, tot)
        group = []

    for kind, line in d.lines:
        if kind in ("h",):
            if pending and group:
                check_pending(pending, group, stats)
            group, carry, pending = [], None, None
            continue
        if kind in ("b", "r"):
            continue
        p = kv(line)
        if not p:
            if pending and group:
                check_pending(pending, group, stats)
            group, carry, pending = [], None, None
            continue
        label, n = p
        if TOTAL.search(label):
            if not group and carry is None:
                pending = (label, n)        # a total before its items, or a subtotal the next lines build on
                carry = (label, n)
                continue
            finish_total(label, n, line)
            pending = None
            continue
        if VAT.search(label) and not NOT_VAT_ITEM.search(label):     # the VAT line itself
            rate = next((x.v for x in nums(label) if x.pct), None)
            base_items = ([carry] if carry else []) + group
            if rate is not None and rate != 18 and re.search(r"[א-ת]", label):
                log("WARN", f"שיעור מע\"מ {fmt(rate)}% ב-'{line[:50]}': בישראל 18% מ-1.1.2025 (לוודא אם זה בכוונה)")
            r_ = rate if rate is not None else 18.0
            if base_items and not n.pct:
                base = sum(b.v for _, b in base_items)
                exp = base * r_ / 100
                stats["checked"] += 1
                tol = sum(b.tol() for _, b in base_items) * r_ / 100 + n.tol() + (0.02 * exp if n.approx else 0)
                if not close(exp, n.v, max(tol, 0.5)):
                    log("FAIL", f"מע\"מ לא מתיישב: '{line[:50]}': {fmt(r_)}% מ-{fmt(base)} = {fmt(exp)}, כתוב {n.raw}")
        group.append((label, n))
    if pending and group:
        check_pending(pending, group, stats)


def check_pending(pending, group, stats):
    """A total stated BEFORE its items ("תקציב כולל: ₪10,000" then the items): WARN only, the items may be partial."""
    label, tot = pending
    if len(group) < 2 or any(n.unit != tot.unit for _, n in group if n.unit and tot.unit):
        return
    lo, hi = sum(n.lo for _, n in group), sum(n.hi for _, n in group)
    tol = sum(n.tol() for _, n in group) + tot.tol() + (0.02 * hi if tot.approx else 0)
    stats["checked"] += 1
    if not (lo - tol <= tot.v <= hi + tol) and not (tot.range and close(lo, tot.lo, tol) and close(hi, tot.hi, tol)):
        log("WARN", f"'{label[:40]}' = {tot.raw} לפני הפריטים, והפריטים שאחריו מסתכמים ל-"
                    f"{fmt(lo) if lo == hi else fmt(lo) + '–' + fmt(hi)}: לוודא")


# ---------------------------------------------------------------- arithmetic: inline statements
# operators as symbols or as words ("16 ₪ פחות 2.44 ₪ פחות 6.20 ₪ = 7.36 ₪", "300 כפול 16"); a result after "=" or
# after "נשאר/נשארים/יוצא/שווה" ("... פחות חומרים 6.20 ₪ נשארים 7.14 ₪")
WORD_OPS = {"פחות": "-", "ופחות": "-", "ועוד": "+", "פלוס": "+", "כפול": "*", "חלקי": "/", "minus": "-", "plus": "+",
            "times": "*"}
OP = re.compile(r"^(?P<pre>[^\d=;.!?]{0,25}?)\s(?P<op>[×xX*+/÷−-]|–|פחות|ופחות|ועוד|פלוס|כפול|חלקי|minus|plus|times)\s"
                r"(?P<post>[^\d=;!?]{0,25})$|^\s*(?P<op2>[×*÷/+])\s*$")
EQ = re.compile(r"^[^\d;.!?]{0,25}?\s*(?P<eq>=|≈|~=|נשאר(?:ים|ות|ה)?|יוצא(?:ים|ת)?|שווה|שווים|equals|leaves)\s*"
                r"(?:כ-?|~)?\s*[₪$€]?\s*$")


# fractions are written with many decimals: a number word is exact, so it carries no rounding slack
HE_NUM_WORDS = {"חצי": "0.500000", "רבע": "0.250000", "שליש": "0.333333", "אחד": "1", "אחת": "1", "שניים": "2", "שתיים": "2",
                "שני": "2", "שתי": "2", "שלוש": "3", "שלושה": "3", "ארבע": "4", "ארבעה": "4", "חמש": "5", "חמישה": "5",
                "שש": "6", "שישה": "6", "שבע": "7", "שבעה": "7", "שמונה": "8", "תשע": "9", "תשעה": "9", "עשר": "10",
                "עשרה": "10"}
_W = "|".join(sorted(HE_NUM_WORDS, key=len, reverse=True))
_OPS = r"(?:[×xX*+/÷=≈−]|כפול|ועוד|פחות|חלקי|פלוס|שווה)"
WORD_AFTER_OP = re.compile(rf"(?P<op>{_OPS})(?P<sp>\s+)(?P<w>{_W})(?=\s|$|[.,;])")
WORD_BEFORE_OP = re.compile(rf"(?<![\w\u0590-\u05FF])(?P<w>{_W})(?P<rest>\s+[\u0590-\u05FF]{{0,8}}\s*{_OPS}\s)")


def words_to_digits(line):
    """'22 × חצי דקה = 11 דקות' -> '22 × 0.5 דקה = 11 דקות'. Only a number word right next to an operator is
    replaced ('שני' alone is also Monday / 'second')."""
    line = WORD_AFTER_OP.sub(lambda m: m.group("op") + m.group("sp") + HE_NUM_WORDS[m.group("w")], line)
    return WORD_BEFORE_OP.sub(lambda m: HE_NUM_WORDS[m.group("w")] + m.group("rest"), line)


def check_equations(line, stats):
    orig = line                   # messages quote the line as written
    line = words_to_digits(line)
    ns = nums(line)
    i = 0
    while i < len(ns):
        terms, ops = [ns[i]], []
        j = i
        while j + 1 < len(ns):
            sep = line[ns[j].end:ns[j + 1].start]
            m = OP.match(sep)
            if not m or re.search(r"[A-Za-zא-ת]x|x[A-Za-zא-ת]", sep):
                break
            op = m.group("op") or m.group("op2")
            if op in WORD_OPS:
                op = {"-": "−", "+": "+", "*": "×", "/": "÷"}[WORD_OPS[op]]
            if (m.group("pre") or "") and re.search(r"[,;:(]", m.group("pre") or ""):
                break
            ops.append({"×": "*", "x": "*", "X": "*", "*": "*", "÷": "/", "/": "/", "+": "+", "−": "-", "-": "-",
                        "–": "-"}[op])
            terms.append(ns[j + 1])
            j += 1
        # range followed by "=" : "1,000 – 300 = 700"
        if len(terms) == 1 and ns[i].range and j + 1 < len(ns) and EQ.match(line[ns[i].end:ns[j + 1].start]) \
                and re.search(r"\s[–-]\s", ns[i].raw):
            a, res = ns[i], ns[j + 1]
            r = type("R", (), {"v": res.v, "half": res.tol(), "raw": res.raw})()
            _eval_check(orig, [a.lo, a.hi], ["-"], [a.half, a.half], r, stats, approx=a.approx or res.approx)
            i = j + 2
            continue
        if ops and j + 1 < len(ns) and EQ.match(line[ns[j].end:ns[j + 1].start]):
            res = ns[j + 1]
            eqsym = EQ.match(line[ns[j].end:ns[j + 1].start]).group("eq")
            if any(t.range for t in terms) or res.range:
                # a range through × / + ("22 × 2–3 דקות = 44–66 דקות"): the low ends give the low end, the high ends
                # the high end (monotone for positive numbers); − and ÷ flip ends, so they are skipped
                if all(o_ in "*+" for o_ in ops) and all(t.lo >= 0 for t in terms) and not any(t.pct for t in terms):
                    for end, rv in (("lo", res.lo), ("hi", res.hi)):
                        r = type("R", (), {})()
                        r.v, r.half, r.raw = rv, res.tol(), res.raw
                        _eval_check(orig, [getattr(t, end) for t in terms], ops, [t.half for t in terms], r, stats,
                                    approx=eqsym in ("≈", "~=") or res.approx or any(t.approx for t in terms))
                    stats["checked"] -= 1                     # one statement, checked at both ends
                i = j + 2
                continue
            # "A + p%" is ambiguous (p% of A?): skip
            if any(t.pct and k > 0 and ops[k - 1] in "+-" for k, t in enumerate(terms)):
                i = j + 2
                continue
            vals = [t.v / 100 if t.pct else t.v for t in terms]
            halves = [t.half / 100 if t.pct else t.half for t in terms]
            r = type("R", (), {})()
            r.v = res.v / 100 if res.pct else res.v
            r.half = (res.tol() / 100) if res.pct else res.tol()
            r.raw = res.raw
            _eval_check(orig, vals, ops, halves, r, stats,
                        approx=eqsym in ("≈", "~=") or res.approx or any(t.approx for t in terms))
            i = j + 2
            continue
        i = max(j, i) + 1


def _ev(vals, ops):
    expr = "".join(f"({v!r}){o}" for v, o in zip(vals, ops)) + f"({vals[-1]!r})"
    try:
        return eval(expr, {"__builtins__": {}}, {})
    except ZeroDivisionError:
        return None


def _eval_check(line, vals, ops, halves, res, stats, approx=False):
    got = _ev(vals, ops)
    if got is None:
        return
    tol = getattr(res, "half", 0.5)
    for k in range(len(vals)):
        up = list(vals)
        up[k] += halves[k]
        g2 = _ev(up, ops)
        if g2 is not None:
            tol += abs(g2 - got)
    if approx:
        tol += 0.02 * abs(got)
    stats["checked"] += 1
    if not close(got, res.v, tol):
        log("FAIL", f"חישוב שגוי: '{line.strip()[:70]}': יוצא {fmt(got)}, כתוב {res.raw}")


SEP_OF = re.compile(r"^\s*(?:מ-?|מ־|מתוך|of|out of|from)\s*[₪$€]?\s*$", re.I)
SEP_IS = re.compile(r"^[^\d;.!?]{0,20}?(?:=|≈|\bהם\b|\bהן\b|\bזה\b|שהם|שהן|\bis\b|\bare\b|equals|→|כלומר|i\.e\.)"
                    r"\s*(?:כ-?|~)?\s*[₪$€]?\s*$", re.I)
SEP_THAT = re.compile(r"^[^\d;.!?]{0,20}?(?:שהם|שהן|=|≈|that is|which is|כלומר|i\.e\.|\()\s*(?:כ-?|~)?\s*$", re.I)
SEP_OUTOF = re.compile(r"^\s*(?:מתוך|out of)\s*$", re.I)
SEP_PAREN = re.compile(r"^[^\d;.!?]{0,20}?(?:\(|שהם|שהן|=|,|which is|i\.e\.)\s*(?:כ-?|~)?\s*$", re.I)
GROWTH = re.compile(r"(עלייה|עליה|גידול|צמיחה|זינוק|קפיצה|ירידה|קיטון|irise|increase|growth|grew|up|down|drop|decline|fell|rose)"
                    r"[^\d]{0,12}$", re.I)


def check_percents(line, stats):
    ns = nums(line)
    for k in range(len(ns) - 2):
        a, b, c = ns[k], ns[k + 1], ns[k + 2]
        s1, s2 = line[a.end:b.start], line[b.end:c.start]
        if a.range or b.range or c.range:
            continue
        # "18% מ-1,000 = 180"
        if a.pct and not b.pct and SEP_OF.match(s1) and SEP_IS.match(s2) and not c.pct:
            exp = a.v / 100 * b.v
            tol = c.tol() + a.half / 100 * abs(b.v) + a.v / 100 * b.half + (0.02 * abs(exp) if c.approx else 0)
            stats["checked"] += 1
            if not close(exp, c.v, tol):
                log("FAIL", f"אחוז לא מתיישב: '{line.strip()[:70]}': {a.raw} מ-{b.raw} = {fmt(exp)}, כתוב {c.raw}")
        # "180, שהם 18% מ-1,000"
        elif not a.pct and b.pct and SEP_THAT.match(s1) and SEP_OF.match(s2) and not c.pct:
            exp = b.v / 100 * c.v
            tol = a.tol() + b.half / 100 * abs(c.v) + b.v / 100 * c.half + (0.02 * abs(exp) if a.approx else 0)
            stats["checked"] += 1
            if not close(exp, a.v, tol):
                log("FAIL", f"אחוז לא מתיישב: '{line.strip()[:70]}': {b.raw} מ-{c.raw} = {fmt(exp)}, כתוב {a.raw}")
        # "7 מתוך 10 (70%)"
        elif not a.pct and not b.pct and c.pct and SEP_OUTOF.match(s1) and SEP_PAREN.match(s2) and b.v:
            exp = a.v / b.v * 100
            tol = c.tol() + (0.5 if c.dec == 0 else 0) + (2 if c.approx else 0)
            stats["checked"] += 1
            if not close(exp, c.v, tol):
                log("FAIL", f"אחוז לא מתיישב: '{line.strip()[:70]}': {a.raw} מתוך {b.raw} = {exp:.1f}%, כתוב {c.raw}")
    # change "מ-1,000 ל-1,500 ... עלייה של 50%"
    for k in range(len(ns) - 1):
        a, b = ns[k], ns[k + 1]
        if a.pct or b.pct or a.range or b.range or not a.v:
            continue
        pre = line[max(0, a.start - 6):a.start]
        if not (re.search(r"(?:^|\s)(?:מ-?|מ־|from)\s*[₪$€]?\s*$", pre, re.I) and
                re.fullmatch(r"\s*(?:ל-?|ל־|to)\s*[₪$€]?\s*", line[a.end:b.start], re.I)):
            continue
        for c in ns:
            if c.pct and not c.range and GROWTH.search(line[max(0, c.start - 25):c.start]) and \
                    abs(c.start - b.end) < 60:
                exp = abs(b.v - a.v) / abs(a.v) * 100
                tol = c.tol() + (abs(a.half) + abs(b.half)) / abs(a.v) * 100 + (2 if c.approx else 0)
                stats["checked"] += 1
                if not close(exp, c.v, max(tol, 0.5)):
                    log("FAIL", f"שינוי באחוזים לא מתיישב: '{line.strip()[:70]}': מ-{a.raw} ל-{b.raw} זה "
                                f"{exp:.1f}%, כתוב {c.raw}")
                break


MONTHLY = re.compile(r"^\s*(?:[₪$€]|ש\"ח)?\s*(?:לחודש|בחודש|/\s*חודש|/\s*חו'|לחו'|per month|a month|/\s*mo\b|/\s*month|"
                     r"monthly|חודשי)", re.I)
YEARLY = re.compile(r"^\s*(?:[₪$€]|ש\"ח)?\s*(?:לשנה|בשנה|/\s*שנה|per year|a year|/\s*yr\b|/\s*year|annually|yearly|"
                    r"שנתי)", re.I)
MONTHLY_PRE = re.compile(r"(?:חודשי|לחודש|monthly|per month)\s*:?\s*[₪$€]?\s*$", re.I)
YEARLY_PRE = re.compile(r"(?:שנתי|לשנה|בשנה|yearly|annual(?:ly)?|per year)\s*:?\s*[₪$€]?\s*$", re.I)
CHOICE = re.compile(r"\bאו\b|\bor\b|במקום|instead|הנחה|discount|חיסכון|חוסכים|save|מתנה|free", re.I)


def check_month_year(line, stats):
    ns = [n for n in nums(line) if not n.pct and not is_year(n)]
    mon, yr = [], []
    for n in ns:
        after = line[n.end:n.end + 16]
        before = line[max(0, n.start - 16):n.start]
        if MONTHLY.match(after) or MONTHLY_PRE.search(before):
            mon.append(n)
        elif YEARLY.match(after) or YEARLY_PRE.search(before):
            yr.append(n)
    if len(mon) == 1 and len(yr) == 1:
        m, y = mon[0], yr[0]
        between = line[min(m.end, y.end):max(m.start, y.start)]
        if CHOICE.search(between):
            return
        stats["checked"] += 1
        exp_lo, exp_hi = m.lo * 12, m.hi * 12
        tol = m.half * 12 + y.tol() + (0.02 * abs(exp_hi) if (m.approx or y.approx) else 0)
        if (y.range and close(exp_lo, y.lo, tol) and close(exp_hi, y.hi, tol)) or \
                (not y.range and exp_lo - tol <= y.v <= exp_hi + tol):
            return
        ratio = y.v / m.v if m.v else 0
        lvl = "WARN" if 9.5 <= ratio < 12 else "FAIL"
        log(lvl, f"חודשי × 12 לא מתיישב: '{line.strip()[:70]}': {m.raw} × 12 = {fmt(exp_hi)}, כתוב {y.raw}"
                 + (" (אם זו הנחה על תשלום שנתי, לכתוב את זה)" if lvl == "WARN" else ""))


def check_ranges(line):
    for n in nums(line):
        if re.match(r"\s*(?:=|≈)", line[n.end:]) and re.search(r"\s[–-]\s", n.raw):
            continue                                   # "1,000 - 300 = 700" is a subtraction, not a range
        if n.range and n.lo > n.hi and (n.cur or n.pct or n.thousands or n.scale != 1):
            log("FAIL", f"טווח הפוך '{n.raw}' ב: '{line.strip()[:60]}' (הקטן קודם)")


# ---------------------------------------------------------------- arithmetic: tables
QTY = re.compile(r"כמות|יחידות|\bqty\b|quantity|units|מס' יחידות|חודשים|months|שעות|hours|ימים|days|לילות|nights", re.I)
PRICE = re.compile(r"מחיר|עלות ליחידה|ליחידה|תעריף|price|unit cost|rate|per unit|ללילה|לשעה|ליום", re.I)
ROWTOT = re.compile(r"סה\"כ|סה״כ|סכום|total|amount|סך", re.I)
MON_COL = re.compile(r"חודשי|לחודש|monthly|per month|/חודש", re.I)
YR_COL = re.compile(r"שנתי|לשנה|yearly|annual|per year|/שנה", re.I)
PRE_VAT = re.compile(r"לפני מע|ללא מע|בלי מע|before vat|excl", re.I)
INC_VAT = re.compile(r"כולל מע|incl", re.I)


def cell_num(c):
    ns = [n for n in nums(c) if not is_year(n)]
    return ns[0] if len(ns) == 1 else (ns[0] if ns and len(c) < 30 else None)


VAT_EX = re.compile(r"לפני מע|לא כולל מע|ללא מע|בלי מע|\+\s?מע\"?מ|\+\s?מע״מ|פלוס מע|before vat|excl\.? vat|\+\s?vat", re.I)
VAT_IN = re.compile(r"(?<!לא )כולל מע|incl\.? vat|including vat", re.I)


def check_vat_basis(d, final):
    """A comparison table (columns = options): every option's price on the same VAT basis. One column 'לפני מע"מ' and
    another 'כולל מע"מ' (or unstated) compares unlike numbers, unless a VAT row converts them."""
    for rows in d.tables:
        if len(rows) < 2 or max(len(r) for r in rows) < 3:
            continue
        head = rows[0]
        if any(VAT.search(r[0] or "") for r in rows[1:] if r):
            continue                                 # a VAT row makes the columns like-for-like
        basis = {}
        for j in range(1, max(len(r) for r in rows)):
            col = [r[j] for r in rows[1:] if j < len(r) and r[j]]
            money = [c for c in col if any(n.cur for n in nums(c))]
            if not money:
                continue
            txt = " ".join([head[j] if j < len(head) else ""] + col)
            basis[j] = "ex" if VAT_EX.search(txt) else "in" if VAT_IN.search(txt) else "?"
        kinds = set(basis.values())
        if "ex" in kinds and len(kinds) > 1:
            names = ", ".join(f"'{(head[j] if j < len(head) else j)}'={'לפני מע״מ' if b == 'ex' else 'כולל' if b == 'in' else 'לא כתוב'}"
                              for j, b in basis.items())
            log("FAIL" if final else "WARN", f"טבלת השוואה עם מחירים על בסיס מע״מ שונה ({names[:120]}): להשוות "
                                              "באותו בסיס (הכל כולל מע״מ למי שאינו עוסק מורשה) או להוסיף שורת מע״מ")


def check_tables(d, stats):
    for rows in d.tables:
        if len(rows) < 3:
            continue
        head = rows[0]
        ncol = max(len(r) for r in rows)
        tot_idx = [i for i, r in enumerate(rows[1:], 1) if any(TOTAL.search(c) for c in r[:2] if c)]
        # total rows vs column sums
        start = 1
        for ti in tot_idx:
            data = [r for r in rows[start:ti] if not any(TOTAL.search(c) for c in r[:2] if c)]
            carry = rows[tot_idx[tot_idx.index(ti) - 1]] if tot_idx.index(ti) > 0 else None
            for j in range(1, ncol):
                tcell = rows[ti][j] if j < len(rows[ti]) else ""
                t = cell_num(tcell) if tcell else None
                if t is None or t.range and not t.cur:
                    continue
                col = [cell_num(r[j]) if j < len(r) and r[j] else None for r in data]
                vals = [c for c in col if c is not None]
                if len(vals) < 2 or (t.pct and t.v != 100) or any(v.unit != t.unit for v in vals if v.unit and t.unit):
                    continue
                if len(vals) < len([r for r in data if j < len(r) and r[j].strip()]):
                    continue                       # a non-numeric cell in the column: not a summable column
                hname = head[j] if j < len(head) else str(j)
                if PRICE.search(hname) and not ROWTOT.search(hname):
                    continue                       # unit prices are not summed
                lo, hi = sum(v.lo for v in vals), sum(v.hi for v in vals)
                tol = sum(v.tol() for v in vals) + t.tol() + (0.02 * abs(hi) if t.approx else 0)
                ok = (close(lo, t.lo, tol) and close(hi, t.hi, tol)) if t.range else (lo - tol <= t.v <= hi + tol)
                if not ok and carry is not None:
                    cc = cell_num(carry[j]) if j < len(carry) and carry[j] else None
                    if cc is not None and close(lo + cc.v, t.v, tol + cc.tol()):
                        ok = True
                stats["checked"] += 1
                if not ok:
                    log("FAIL", f"טבלה: שורת '{rows[ti][0][:25]}' בעמודה '{hname[:25]}' = {t.raw}, "
                                f"אבל סכום השורות הוא {fmt(lo) if lo == hi else fmt(lo) + '–' + fmt(hi)}")
            start = ti + 1
        # per-row arithmetic
        qc = [j for j, h in enumerate(head) if QTY.search(h) and not ROWTOT.search(h)]
        pc = [j for j, h in enumerate(head) if PRICE.search(h) and not ROWTOT.search(h)]
        tc = [j for j, h in enumerate(head) if ROWTOT.search(h) and j not in qc + pc]
        mc = [j for j, h in enumerate(head) if MON_COL.search(h)]
        yc = [j for j, h in enumerate(head) if YR_COL.search(h)]
        pv = [j for j, h in enumerate(head) if PRE_VAT.search(h)]
        iv = [j for j, h in enumerate(head) if INC_VAT.search(h) and j not in pv]
        for r in rows[1:]:
            if any(TOTAL.search(c) for c in r[:2] if c):
                continue

            def g(j):
                return cell_num(r[j]) if j < len(r) and r[j] else None
            if len(qc) == 1 and len(pc) == 1 and tc:
                q, p, t = g(qc[0]), g(pc[0]), g(tc[-1])
                if q and p and t and not (q.range or p.range or t.range):
                    exp = q.v * p.v
                    tol = t.tol() + q.half * abs(p.v) + p.half * abs(q.v) + (0.02 * abs(exp) if t.approx else 0)
                    stats["checked"] += 1
                    if not close(exp, t.v, tol):
                        log("FAIL", f"טבלה: '{r[0][:25]}': {q.raw} × {p.raw} = {fmt(exp)}, כתוב {t.raw}")
            if len(mc) == 1 and len(yc) == 1:
                m, y = g(mc[0]), g(yc[0])
                if m and y and not (m.range or y.range):
                    stats["checked"] += 1
                    if not close(m.v * 12, y.v, y.tol() + m.half * 12 + (0.02 * y.v if y.approx else 0)):
                        log("FAIL", f"טבלה: '{r[0][:25]}': חודשי {m.raw} × 12 = {fmt(m.v * 12)}, שנתי כתוב {y.raw}")
            if len(pv) == 1 and len(iv) == 1:
                a, b = g(pv[0]), g(iv[0])
                if a and b and not (a.range or b.range):
                    stats["checked"] += 1
                    if not close(a.v * 1.18, b.v, b.tol() + a.half * 1.18 + 0.5):
                        log("FAIL", f"טבלה: '{r[0][:25]}': {a.raw} + 18% מע\"מ = {fmt(a.v * 1.18)}, כתוב {b.raw}")


# ---------------------------------------------------------------- sources
EXTERNAL = re.compile(
    r"השוק|גודל שוק|שוק ה|בשוק|\bשוק\b|תעשיי|הענף|בענף|סקטור|למ\"ס|למ״ס|הלמ|סטטיסט|סקר|מחקר|דוח |דו\"ח|דו״ח|"
    r"נתוני (?!הלקוח|העסק|המכירות שלנו)|בממוצע|ממוצע|חציון|מהישראלים|ישראלים|אוכלוסי|משקי בית|משקי הבית|צרכנים|"
    r"עסקים בישראל|עסקים קטנים|עצמאים|מתחר|תחרות|רגולצי|\bחוק\b|החוק|תקנ|סעיף|רשות המסים|ביטוח לאומי|מס הכנסה|"
    r"מנוי|מסלול (?:בסיס|חינמי|בתשלום|פרו|עסקי)|לחודש למשתמש|לכל משתמש|לכל עמדה|\bפלאן\b|תמחור של|מחירון|"
    r"תקרת|פטור|רישיון|ויזה|דרכון|כרטיס|דמי כניסה|כניסה:|אגרה|טיסה|טיסות|שכר מינימום|שכר ממוצע|"
    r"\bmarket\b|\bTAM\b|\bSAM\b|\bSOM\b|industry|sector|statistic|survey|\bstudy\b|research|report|average|median|"
    r"population|households|consumers|businesses|competitor|competition|regulation|\blaw\b|\btax\b|threshold|exempt|"
    r"license|\bvisa\b|passport|ticket|admission|entry fee|\bflights?\b|CAGR|according to|minimum wage|subscription|per (?:user|seat|month)|pricing|\bplan\b", re.I)
OWN = re.compile(r"לפי הלקוח|לפי נתוני הלקוח|מהלקוח|נתוני העסק|נתוני הלקוח|הנתונים שלנו|הנתונים שלך|\bהנחה\b|הנחת עבודה|"
                 r"הנחתי ש|הנחנו ש|שכתבתם|שכתבת\b|שמסרתם|שמסרת\b|שסיפרתם|שאמרתם|"
                 r"הנחות:|הערכה שלנו|הערכה:|דוגמת חישוב|להמחשה|\bיעד\b|יעדים|\bתחזית\b|מתוכנן|"
                 r"\(הלקוח\)|\(client\)|assumption|assumed|client data|per client|according to the client|our data|"
                 r"illustrative|example calculation|\btarget\b|forecast|projection", re.I)
# a price of someone else's product per period ("Morning, מסלול Basic, 29 ₪ לחודש", "כ-29 אירו לחודש"): a fact about
# the world even without a market word, when the line (or its table header) names a product or service
PRICE_PERIOD = re.compile(r"(?:[₪$€]\s?\d|\d[\d,.]*\s?(?:₪|ש\"ח|אירו|יורו|דולר|€|\$))[^|]{0,20}?"
                          r"(?:לחודש|בחודש|לשנה|בשנה|ללילה|לאדם|למשתמש|לכרטיס|/חודש|a month|per month|/mo\b|per year|/yr\b)",
                          re.I)
PRODUCT = re.compile(r"\b[A-Z][A-Za-z0-9]{2,}\b|אפליקצי|תוכנ[הת]|שירות|מנוי|מסלול|חבילת|מלון|טיסה|השכרת", re.I)
CHECK_MARK = re.compile(r"\[?לבדוק\b|\bto verify\b|\bTBC\b|\bverify\b", re.I)
URL = re.compile(r"https?://\S+|www\.\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:gov\.il|co\.il|org\.il|ac\.il|muni\.il|gov|com|org|net|io|"
                 r"info|travel|eu|gr|it|fr|de|es|nl|pt|at|ch|be|cz|pl|cy|hr|hu|ro|bg|tr|uk|ie|dk|se|no|fi|jp|ca|au|il)\b"
                 r"(?:/\S*)?", re.I)
SRC_PREFIX = re.compile(r"^\s*(?:\[\^?\d+\]:?\s*)?(?:מקור|מקורות|source|sources|ref|reference)\s*:", re.I)
SRC_INLINE = re.compile(r"(?:מקור|source)\s*:\s*[^|]+", re.I)
CITE = re.compile(r"\(([^()]{2,80}?),\s*(?:[^()]{0,30}?)(?:19|20)\d\d[^()]{0,20}\)")
FOOTREF = re.compile(r"\[\^?(\d{1,2})\]|([¹²³⁴⁵⁶⁷⁸⁹])")
SUP = {"¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9"}
SRC_HEAD = re.compile(r"מקורות|ביבליוגרפיה|\bsources\b|\breferences\b|bibliography|הערות שוליים|footnotes", re.I)
# a plain paragraph that works as a heading (doc_build's section titles are plain paragraphs): "מקורות",
# "מקורות (נבדקו 11/2026)", "Sources:" - short, starts with the word, no sentence after it
SRC_HEAD_LINE = re.compile(r"^\s*(?:#+\s*)?(?:מקורות|ביבליוגרפיה|הערות שוליים|sources|references|bibliography|footnotes)"
                           r"(?=\s|:|\(|$)[^.!?]{0,50}$", re.I)
# plain counts of the work's own things are not claims about the world: "12 משימות", "3 שלבים", "4 כרטיסים",
# "יום 2", "שלב 3" (a count of what to buy or do, not a fact that needs a source)
INTERNAL_AFTER = re.compile(r"^\s*(?:משימות|משימה|שלבים|שלב|שקפים|עמודים|פרקים|שאלות|צעדים|סעיפים|נקודות|ימים|לילות|"
                            r"שבועות|חודשים|שעות|דקות|כרטיסים|מבוגרים|ילדים|אנשים|נוסעים|חדרים|מזוודות|פריטים|"
                            r"tasks|steps|slides|pages|questions|days|nights|weeks|months|hours|tickets|adults|kids|"
                            r"people|rooms)\b", re.I)
INTERNAL_BEFORE = re.compile(r"(?:יום|ביום|שלב|בשלב|משימה|שקף|עמוד|פרק|סעיף|לילה|day|step|task|slide|page|#)\s*$", re.I)


def internal_count(n, line):
    """A small plain integer that only counts / numbers the plan's own items (not a market, price or statistic)."""
    if n.cur or n.pct or n.thousands or n.scale != 1 or n.dec or abs(n.v) >= 1000:
        return False
    return bool(INTERNAL_AFTER.match(line[n.end:]) or INTERNAL_BEFORE.search(line[max(0, n.start - 8):n.start]))

HE_MONTHS = {"ינואר": 1, "פברואר": 2, "מרץ": 3, "מרס": 3, "אפריל": 4, "מאי": 5, "יוני": 6, "יולי": 7, "אוגוסט": 8,
             "ספטמבר": 9, "אוקטובר": 10, "נובמבר": 11, "דצמבר": 12}
EN_MONTHS = {m: i for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov",
                                         "dec"], 1)}
DATE_RE = re.compile(
    r"(?P<d>\b\d{1,2}[./]\d{1,2}[./](?P<y1>(?:19|20)\d\d)\b)|"
    r"(?P<my>\b(?P<m2>0?[1-9]|1[0-2])[./](?P<y2>(?:19|20)\d\d)\b)|"
    r"(?P<iso>\b(?P<y3>(?:19|20)\d\d)-(?P<m3>0[1-9]|1[0-2])(?:-\d\d)?\b)|"
    r"(?P<hm>(?P<mn>" + "|".join(HE_MONTHS) + r")\s*(?P<y4>(?:19|20)\d\d))|"
    r"(?P<em>\b(?P<emn>jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(?:\d{1,2},?\s+)?(?P<y5>(?:19|20)\d\d))|"
    r"(?P<yr>(?<![\d/.,])(?P<y6>(?:19|20)\d\d)(?![\d,]|\.\d))", re.I)
ACCESS = re.compile(r"נבדק|נצפה|גישה|נכון ל|accessed|retrieved|checked|viewed", re.I)


def dates_in(s):
    """[(date, is_access_date)]: the month is the last day of the period shown (year only -> December)."""
    out = []
    for m in DATE_RE.finditer(s):
        if m.group("d"):
            parts = re.split(r"[./]", m.group("d"))
            y, mo = int(parts[2]), int(parts[1])
        elif m.group("my"):
            y, mo = int(m.group("y2")), int(m.group("m2"))
        elif m.group("iso"):
            y, mo = int(m.group("y3")), int(m.group("m3"))
        elif m.group("hm"):
            y, mo = int(m.group("y4")), HE_MONTHS[m.group("mn")]
        elif m.group("em"):
            y, mo = int(m.group("y5")), EN_MONTHS[m.group("emn").lower()[:3]]
        else:
            y, mo = int(m.group("y6")), 12
        if not 1 <= mo <= 12:
            continue
        acc = bool(ACCESS.search(s[max(0, m.start() - 14):m.start()]))
        out.append(((y, mo), acc))
    return out


def source_snippets(line):
    """Parts of a line that ARE a source (so their numbers are not claims and their dates are source dates)."""
    snips = []
    if SRC_PREFIX.match(line):
        snips.append(line)
    for m in SRC_INLINE.finditer(line):
        snips.append(m.group(0))
    for m in CITE.finditer(line):
        snips.append(m.group(0))
    for m in URL.finditer(line):
        snips.append(line[m.start():])              # the URL and what follows it (", נבדק 11/2026")
    m = re.search(r"(?:לפי|על פי|עפ\"י|according to)\s+(?!הלקוח|נתוני הלקוח|הנחה|הערכה)([^.;|]{2,60})", line, re.I)
    if m and dates_in(m.group(1)):
        snips.append(m.group(0))
    return snips


def check_sources(d, final, max_age, today, stats):
    lines = d.lines
    in_src = False
    src_lines, foot = [], {}
    found_src_section = False
    empty_src_head = False
    for kind, t in lines:
        if kind == "h":
            in_src = bool(SRC_HEAD.search(t))
            empty_src_head = empty_src_head or in_src
            continue
        if kind == "p" and (SRC_HEAD.fullmatch(t.strip(" :")) or SRC_HEAD_LINE.match(t)):
            in_src = True
            empty_src_head = True
            continue
        if in_src and t and (URL.search(t) or dates_in(t) or len(t.strip()) >= 8):
            found_src_section = True          # a sources heading counts only with at least one source line under it
        if in_src and t:
            src_lines.append(t)
            m = re.match(r"^\s*\[\^?(\d{1,2})\]:?|^\s*(\d{1,2})[.)]\s", t)
            if m:
                foot[m.group(1) or m.group(2)] = t
    for t in [t for _, t in lines if t]:
        m = re.match(r"^\s*\[\^(\d{1,2})\]:", t)
        if m:
            foot[m.group(1)] = t
    unsourced, undated, tocheck = [], [], []
    in_src = False
    claims = 0
    for i, (kind, t) in enumerate(lines):
        if kind == "h":
            in_src = bool(SRC_HEAD.search(t))
        elif kind == "p" and SRC_HEAD_LINE.match(t):
            in_src = True
        if in_src or kind == "b" or not t or SRC_PREFIX.match(t) or re.match(r"^\s*\[\^\d+\]:", t) or i in d.task_rows:
            continue
        body = t
        snips = source_snippets(t)
        for s in snips:
            body = body.replace(s, " ")
        body = URL.sub(" ", body)
        body = re.sub(r"^\s*\d{1,2}[.)]\s", "", body)
        body = FOOTREF.sub(" ", body)
        if kind == "r":               # a table row: a cell marked as the client's own / an estimate is dropped, not the row
            body = " | ".join(c for c in body.split(" | ") if not OWN.search(c))
        subst = [n for n in nums(body) if not is_year(n) and not internal_count(n, body)]
        ctx = body + " " + d.row_head.get(i, "")
        if not subst or not (EXTERNAL.search(body) or (PRICE_PERIOD.search(body) and PRODUCT.search(ctx + " " + t))):
            continue
        if kind == "h" and not any(n.cur or n.pct or n.scale != 1 for n in subst):
            continue
        if kind != "r" and OWN.search(t):
            continue
        # VAT / standard rate lines are arithmetic, not a market claim
        if VAT.search(body) and all(n.pct and n.v == 18 for n in subst):
            continue
        claims += 1
        if CHECK_MARK.search(t):
            tocheck.append(t)
            continue
        near = list(snips)
        for k in (i + 1, i + 2):
            if k < len(lines) and lines[k][0] in ("p", "r") and lines[k][1]:
                nt = lines[k][1]
                if SRC_PREFIX.match(nt) or re.match(r"^\s*\(", nt) or (URL.search(nt) and len(nt) < 200):
                    near.append(nt)
                    break
                if k == i + 1 and not SRC_PREFIX.match(nt):
                    break
        for m in FOOTREF.finditer(t):
            key = m.group(1) or SUP.get(m.group(2), "")
            if key in foot:
                near.append(foot[key])
        if not near:
            keys = {n.raw.replace("₪", "").strip() for n in subst if len(n.raw) >= 2}
            for s in src_lines:          # the number itself, not digits inside a date ("20" in "11/2026")
                if any(k and re.search(r"(?<![\d.,/])" + re.escape(k) + r"(?![\d/]|[.,]\d)", s) for k in keys):
                    near.append(s)
                    break
        if not near:                     # the product named in the line or its table header has a source line
            brands = set(re.findall(r"\b[A-Z][A-Za-z0-9]{3,}\b", ctx)) - {"Basic", "Best", "Pro", "Plus", "Free"}
            for s in src_lines:
                if any(re.search(rf"\b{re.escape(b)}\b", s) for b in brands):
                    near.append(s)
                    break
        if near and not any(dates_in(s) for s in near) and URL.search(t) and any(acc for _, acc in dates_in(t)):
            near.append(t)            # "€9.50, נבדק 11/2026, [ferryhopper.com](...)": the date before the link counts
        if not near:
            unsourced.append(t)
        elif not any(dates_in(s) for s in near):
            undated.append(t)
    lvl = "FAIL" if final else "WARN"
    for t in unsourced[:12]:
        log(lvl, f"נתון חיצוני בלי מקור (מקור + תאריך, או לסמן 'הנחה:' / 'לפי הלקוח'): '{t.strip()[:80]}'")
    if len(unsourced) > 12:
        log(lvl, f"ועוד {len(unsourced) - 12} נתונים חיצוניים בלי מקור")
    for t in undated[:12]:
        log(lvl, f"מקור בלי תאריך (שנת פרסום או 'נבדק 11/2026'): '{t.strip()[:80]}'")
    for t in tocheck[:8]:
        log("WARN", f"מסומן 'לבדוק' (מותר רק אם זה ברשימת 'לעשות עכשיו' של הלקוח): '{t.strip()[:70]}'")
    if claims and not found_src_section and empty_src_head:
        log("WARN", "יש כותרת 'מקורות' בלי אף מקור מתחתיה: לכל נתון שורה עם מקור, קישור ותאריך")
    if claims and not found_src_section:
        log("WARN", f"{claims} נתונים חיצוניים ואין פרק 'מקורות' במסמך (כותרת או שורה שמתחילה ב'מקורות'): "
                    "רשימת מקורות מרוכזת בסוף, עם קישור ותאריך לכל אחד")
    if claims and not unsourced and not undated:
        log("PASS", f"כל {claims} הנתונים החיצוניים עם מקור ותאריך (או מסומנים כהנחה / נתון של הלקוח)")
    elif not claims:
        log("PASS", "לא נמצאו נתונים חיצוניים עם מספר (שוק, סטטיסטיקה, מתחרים, מחירים, רגולציה)")
    stats["claims"] = claims
    # stale sources
    stale = []
    groups = [source_snippets(t) for _, t in lines if t] + [[s] for s in src_lines]
    for snips in groups:                              # one verdict per line: its newest publication date
        best = None
        for s in snips:
            ds = dates_in(s)
            pub = [x for x, acc in ds if not acc] or [x for x, acc in ds]
            if pub and (best is None or max(pub) > best[0]):
                best = (max(pub), s)
        if not best:
            continue
        (y, mo), s = best
        age = (today.year - y) * 12 + (today.month - mo)
        if age > max_age:
            stale.append((age, s))
        elif age < -1:
            log("WARN", f"תאריך מקור בעתיד ({mo:02d}/{y}): '{s.strip()[:60]}'")
    for age, s in stale[:10]:
        log("WARN", f"מקור ישן ({age // 12} שנים ו-{age % 12} חודשים, מעל {max_age} חודשים): '{s.strip()[:70]}'. "
                    "לחפש נתון עדכני או לכתוב למה זה הנתון האחרון")


# ---------------------------------------------------------------- weekday next to a date
HE_WD = {"ראשון": 6, "שני": 0, "שלישי": 1, "רביעי": 2, "חמישי": 3, "שישי": 4, "שבת": 5}
EN_WD = {"sun": 6, "mon": 0, "tue": 1, "wed": 2, "thu": 3, "fri": 4, "sat": 5}
HE_WD_NAMES = ["שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת", "ראשון"]
_WD = (r"(?:(?:יום\s+|(?<![\u0590-\u05FF\w]))(?P<he>ראשון|שני|שלישי|רביעי|חמישי|שישי)(?![\u0590-\u05FF])|(?<![\u0590-\u05FF])[בו]?(?P<shab>שבת)"
       r"(?![\u0590-\u05FF])|\b(?P<en>Sun|Mon|Tue|Wed|Thu|Fri|Sat)(?:day|sday|nesday|rsday|urday|s|r|rs)?\b\.?)")
_DT = r"(?P<d>\d{1,2})(?P<sep>[./])(?P<m>\d{1,2})(?:(?P=sep)(?P<y>\d{4}|\d{2}))?(?![\d]|[./]\d)"
WD_DATE = re.compile(_WD + r"[\s,·\-–(]{1,4}" + _DT + "|" + _DT.replace("?P<", "?P<r") .replace("(?P=sep)", "(?P=rsep)")
                     + r"[\s,·\-–)]{1,4}" + _WD.replace("?P<", "?P<r"), re.I)


def doc_year(lines):
    """The year the document is about: the most common year in full dates / "אוגוסט 2027" outside source and
    "checked on" lines. None when there is no year or two years tie."""
    from collections import Counter
    c = Counter()
    for _, t in lines:
        if not t or ACCESS.search(t) or SRC_PREFIX.match(t) or SRC_HEAD.search(t):
            continue
        for m in re.finditer(r"\b\d{1,2}[./]\d{1,2}[./]((?:19|20)\d\d)\b", t):
            c[int(m.group(1))] += 1
        for m in re.finditer(r"(?:" + "|".join(HE_MONTHS) + r"|January|February|March|April|May|June|July|August|"
                             r"September|October|November|December)\s*,?\s*((?:19|20)\d\d)", t, re.I):
            c[int(m.group(1))] += 1
    top = c.most_common(2)
    if not top or (len(top) == 2 and top[0][1] == top[1][1]):
        return None
    return top[0][0]


def check_weekdays(d, stats):
    """A weekday name next to a date must match the calendar ("יום שישי 12.8.2027" is a Thursday: FAIL). A date
    without a year takes the document's year (doc_year); none found: not checked."""
    year0 = doc_year(d.lines)
    bad, checked = [], 0
    for _, t in d.lines:
        if not t:
            continue
        for m in WD_DATE.finditer(t):
            g = {k[1:] if k.startswith("r") and m.group(k) is not None and k[1:] in ("he", "shab", "en", "d", "m", "y",
                                                                                      "sep") else k: v
                 for k, v in m.groupdict().items() if v is not None}
            wd = HE_WD[g["he"]] if g.get("he") else 5 if g.get("shab") else EN_WD[g["en"][:3].lower()]
            day, mon = int(g["d"]), int(g["m"])
            if g.get("sep") == "/" and g.get("en") and day <= 12 and mon <= 12:
                continue                  # "Friday 5/8" in English text: day/month or month/day, not checked
            y = g.get("y")
            year = (2000 + int(y) if len(y) == 2 else int(y)) if y else year0
            if not year:
                continue
            try:
                real = dt.date(year, mon, day).weekday()
            except ValueError:
                continue
            checked += 1
            if real != wd:
                name = HE_WD_NAMES[real] if g.get("he") or g.get("shab") else dt.date(year, mon, day).strftime("%A")
                bad.append(f"'{m.group(0).strip()}' ({day}.{mon}.{year}" + ("" if y else ", השנה מהמסמך") +
                           f" הוא {'יום ' if name not in ('שבת',) and (g.get('he') or g.get('shab')) else ''}{name})")
    for b in bad:
        log("FAIL", f"יום בשבוע לא תואם את התאריך: {b}")
    if checked and not bad:
        log("PASS", f"{checked} ימים בשבוע ליד תאריך תואמים את לוח השנה")
    stats["weekdays"] = checked


# ---------------------------------------------------------------- delivery message claims vs the document
SECONDARY = re.compile(r"tripadvisor|ferryhopper|booking\.com|kayak|expedia|skyscanner|google\.com|wikipedia|wikivoyage|"
                       r"blogspot|wordpress|medium\.com|capterra|g2\.com|reddit|getyourguide|viator|rome2rio|"
                       r"lonelyplanet|timeout|travel|blog", re.I)
PRICE_LINE = re.compile(r"[₪$€]\s?\d|\d\s?(?:₪|ש\"ח|אירו|יורו|€)")
CLAIM_ALL_OFFICIAL = re.compile(r"(?:כל|הכל|כולם)[^.\n]{0,30}(?:נבדק|נבדקו|אומת|אומתו)[^.\n]{0,30}(?:רשמי|רשמיים)|"
                                r"all (?:prices|facts)[^.\n]{0,20}(?:checked|verified)[^.\n]{0,20}official", re.I)
CLAIM_MARKED = re.compile(r"(?:ליד|על|בכל)[^.\n]{0,15}(?:מקור|מחיר)[^.\n]{0,15}משני[^.\n]{0,25}לבדוק|"
                          r"secondary[^.\n]{0,30}(?:marked|say)[^.\n]{0,15}verify", re.I)
UNSURE = re.compile(r"לבדוק|הערכה|תקרה|מקור משני|לא אומת|verify|estimate", re.I)


def check_delivery_claims(d, delivery_path):
    """What the delivery message promises about checking must be true of the document: "כל המחירים נבדקו באתרים
    הרשמיים" is false when a price line cites a secondary site or is an estimate; "ליד כל מקור משני כתוב לבדוק" is
    false when a price line citing a secondary site has no "לבדוק"."""
    msg = open(delivery_path, encoding="utf-8", errors="replace").read()
    rows = [t for _, t in d.lines if t and PRICE_LINE.search(t)]
    sec = [t for t in rows if SECONDARY.search(" ".join(m.group(0) for m in URL.finditer(t)) + " " + t)]
    bad = 0
    if CLAIM_ALL_OFFICIAL.search(msg):
        for t in sec + [t for t in rows if UNSURE.search(t) and t not in sec]:
            bad += 1
            log("FAIL", f"במסירה כתוב שהכל נבדק באתרים רשמיים, אבל: '{t.strip()[:70]}' (מקור משני / הערכה). לתקן את "
                        "המשפט במסירה: מה נבדק ברשמי, מה הערכה ומה לבדוק")
    if CLAIM_MARKED.search(msg):
        for t in sec:
            if not re.search(r"לבדוק|verify", t, re.I):
                bad += 1
                log("FAIL", f"במסירה כתוב שליד כל מקור משני כתוב 'לבדוק', אבל אין: '{t.strip()[:70]}'")
    if not bad and (CLAIM_ALL_OFFICIAL.search(msg) or CLAIM_MARKED.search(msg)):
        log("PASS", "מה שהמסירה אומרת על הבדיקה נכון במסמך")


# ---------------------------------------------------------------- leftovers
BRACKET = re.compile(r"\[(?!\^?\d{1,2}\])(?![ xX]\])([^\]\n]{1,60})\](?!\()")
DOTS = re.compile(r"\[\s*(?:\.\.\.|…)\s*\]|\.\.\.\s*\]|\[\s*(?:\.\.\.|…)|\(\s*(?:\.\.\.|…)\s*\)")


def check_leftovers(d, final):
    full = "\n".join(t for _, t in d.lines)
    lvl = "FAIL" if final else "WARN"
    found = []
    found += [m.group(0) for m in PLACEHOLDER.finditer(full)]
    found += [m.group(0) for m in OLD_MARKER.finditer(full)]
    found += [m.group(0) for m in DOTS.finditer(full)]
    found += [m.group(0) for m in HARD_LEFTOVER.finditer(full)]
    for m in BRACKET.finditer(full):
        inner = m.group(1)
        if m.group(0) in found or re.search(r"(?:19|20)\d\d|https?:|www\.", inner) or len(inner.strip()) <= 2 or \
                inner.strip().startswith("לבדוק"):         # a visible "check" flag: reported by the source check
            continue
        if re.search(r"[א-ת]", inner) or re.fullmatch(r"[A-Z][\w ]{2,40}", inner):
            found.append(m.group(0))
    found = list(dict.fromkeys(found))
    if found:
        log(lvl, f"{len(found)} שאריות לאישור / השלמה: " + ", ".join(found[:8]) +
            ("" if final else "  (במסירה סופית: --final נכשל)"))
    else:
        log("PASS", "אין [לאשר], [להשלים], [...] או TODO")


# ---------------------------------------------------------------- cross-file consistency (--cross)
class _Val:
    """A value read from a spreadsheet or numbers.json, shaped like Num for qa_deck.same_value (exact: no rounding)."""
    def __init__(self, v, pct=False, dec=6):
        self.v = self.lo = self.hi = float(v)
        self.pct, self.dec, self.scale, self.approx, self.half = pct, dec, 1.0, False, 0.0
        self.raw = f"{v:,.2f}".rstrip("0").rstrip(".") + ("%" if pct else "")


def labelled_md_docx(path):
    d = read_docx(path) if path.lower().endswith(".docx") else read_md(path)
    out = []
    for kind, t in d.lines:
        if kind == "p":
            p = kv(t)
            if p and not p[1].range:
                out.append((p[0], p[1].raw, p[1]))
    for rows in d.tables:
        head = rows[0]
        for r in rows[1:]:
            for j, c in enumerate(r[1:], 1):
                n = cell_num(c) if c else None
                if n is not None and r[0] and not n.range:
                    out.append((f"{r[0]} · {head[j] if j < len(head) else j}", c, n))
    return out


def labelled_pptx(path):
    from pptx import Presentation
    import qa_deck as Q            # lazy: qa_deck imports this module
    out = []
    for i, sl in enumerate(Presentation(path).slides, 1):
        for label, value in Q.slide_metrics(Q.Slide(i, sl)):
            v = Q.value_of(value)
            if v is not None:
                out.append((label, Q.clean(value), v))
    return out


def labelled_xlsx(path):
    """Named single cells (KPIs) with the label in column A of their row, and label / value rows of the first
    (results) sheet. Values are the cached ones; a file without cached values is recalculated in LibreOffice first."""
    import openpyxl
    wb = openpyxl.load_workbook(path, data_only=True)
    wf = openpyxl.load_workbook(path)
    uncached = any(isinstance(c.value, str) and c.value.startswith("=") and wb[ws.title][c.coordinate].value is None
                   for ws in wf.worksheets for r in ws.iter_rows() for c in r)
    if uncached:                    # formulas saved without values (openpyxl, xlsx_build): recalculate a copy
        import shutil
        import tempfile
        from pathlib import Path
        import qa_xlsx as X
        if not shutil.which("soffice"):
            log("WARN", f"--cross: {os.path.basename(path)} has no cached values and LibreOffice is missing: not compared")
            return []
        rc, err = X.recalc(Path(path).resolve(), Path(tempfile.mkdtemp(prefix="qa_facts_x_")), X.LO())
        if not rc:
            log("WARN", f"--cross: could not recalculate {os.path.basename(path)} ({err})")
            return []
        wb = openpyxl.load_workbook(rc, data_only=True)
    out, seen = [], set()

    def add(ws_name, row, col, label):
        c = wb[ws_name].cell(row=row, column=col)
        if not isinstance(c.value, (int, float)) or isinstance(c.value, bool) or not label:
            return
        fmt = wf[ws_name].cell(row=row, column=col).number_format or ""
        pct = "%" in fmt
        out.append((str(label), str(c.value), _Val(c.value * 100 if pct else c.value, pct)))
        seen.add((ws_name, row, col))
    for name, dn in wf.defined_names.items():
        if name.startswith(("QA_", "_xl")):
            continue
        try:
            dest = list(dn.destinations)
        except Exception:
            continue
        if len(dest) == 1 and ":" not in dest[0][1] and dest[0][0] in wf.sheetnames:
            from openpyxl.utils.cell import coordinate_from_string, column_index_from_string
            col, row = coordinate_from_string(dest[0][1].replace("$", ""))
            add(dest[0][0], row, column_index_from_string(col), wf[dest[0][0]].cell(row=row, column=1).value)
    first = wf.worksheets[0]
    for row in first.iter_rows(min_col=1, max_col=3):
        lab = row[0].value
        if isinstance(lab, str) and (first.title, row[0].row, 3) not in seen:
            add(first.title, row[0].row, 3, lab)
    return out


def labelled_json(path):
    """numbers.json: {"label": value} or [{"label", "value"}] (qa_xlsx.py writes one from the recalculated model)."""
    import json
    data = json.load(open(path, encoding="utf-8"))
    items = data.items() if isinstance(data, dict) else [(x.get("label"), x.get("value")) for x in data]
    out = []
    for label, value in items:
        if isinstance(value, dict):
            value = value.get("display", value.get("value"))
        if isinstance(value, (int, float)):
            out.append((label, str(value), _Val(value)))
        elif isinstance(value, str):
            ns = [n for n in nums(clean(value)) if not is_year(n)]
            if ns:
                out.append((label, value, ns[0]))
    return out


def _cur(shown):
    t = str(shown)
    for sym, code in (("₪", "ILS"), ('ש"ח', "ILS"), ("ש״ח", "ILS"), ("שקל", "ILS"), ("$", "USD"), ("דולר", "USD"),
                      ("USD", "USD"), ("€", "EUR"), ("יורו", "EUR"), ("EUR", "EUR")):
        if sym in t:
            return code
    return None


UNIT_CLASS = [("money", re.compile(r"₪|ש\"ח|ש״ח|שקל|\$|€|אירו|יורו|דולר|USD|EUR|ILS|NIS|מחיר|עלות|price|cost", re.I)),
              ("weight", re.compile(r"גרם|ק\"ג|קילו|\bg\b|\bkg\b|grams?", re.I)),
              ("volume", re.compile(r"מ\"ל|ליטר|\bml\b|\bl\b|liters?", re.I)),
              ("pct", re.compile(r"%|אחוז|percent", re.I)),
              ("time", re.compile(r"דקות|שעות|ימים|חודשים|minutes|hours|days|months", re.I))]


def unit_class(label, shown):
    """The unit a labelled number is in: its value first ("₪3.50", "18%"), then the column / label part after " · "
    (a table cell "קפה (18 גרם) · ₪ לכוס" is money: the header names the unit, the row label only describes it)."""
    for txt in (str(shown), label.split(" · ")[-1], label):
        for name, rx in UNIT_CLASS:
            if rx.search(txt):
                return name
    return None


def _abs_copy(n):
    import copy
    m = copy.copy(n)
    m.v, m.lo, m.hi = abs(n.v), min(abs(n.lo), abs(n.hi)), max(abs(n.lo), abs(n.hi))
    return m


def _qualifiers(label):
    """The parenthetical qualifiers of a label ("קפה (18 גרם)", "קפה לכוס (כפול)"): key_of drops them, so two
    different items can share a key."""
    return {re.sub(r"\s+", " ", q.strip()) for q in re.findall(r"\(([^)]*)\)", label) if "הנחה" not in q}


def _same(a, b, Q):
    """Same value; a deduction row (-0.20 in a waterfall) against the same positive amount elsewhere is the same."""
    if Q.same_value(a, b):
        return True
    return (a.v < 0) != (b.v < 0) and Q.same_value(_abs_copy(a), _abs_copy(b))


def check_cross(files, final=False):
    """The same label with different values in different files of one delivery (plan, deck, model): FAIL.
    Rounding to the digits shown is allowed ("8.6" vs 8.62), "כ-" allows 2%. Within one file a label with several
    values (tiers, months) is ambiguous: it fails only when no value matches the other file at all."""
    import qa_deck as Q
    per_file = {}
    labels_of = {}
    for f in files:
        ext = f.lower().rsplit(".", 1)[-1]
        reader = {"md": labelled_md_docx, "txt": labelled_md_docx, "markdown": labelled_md_docx,
                  "docx": labelled_md_docx, "pptx": labelled_pptx, "xlsx": labelled_xlsx, "json": labelled_json}.get(ext)
        if not reader:
            log("WARN", f"--cross: סוג קובץ לא נתמך ({f})")
            continue
        for label, shown, v in reader(f):
            labels_of.setdefault(f, []).append(label)
            k = Q.key_of(label)
            if len(k) >= 3:
                per_file.setdefault(k, {}).setdefault(f, []).append((label, shown, v))
    bad, compared = 0, 0
    for k, by_file in per_file.items():
        if len(by_file) < 2:
            continue
        compared += 1
        fs = list(by_file)
        for i in range(len(fs)):
            for j in range(i + 1, len(fs)):
                A, B = by_file[fs[i]], by_file[fs[j]]
                # אותו מחיר בשני מטבעות (19.95$ מול 66 ₪) הוא המרה, לא סתירה: משווים רק באותו מטבע
                pairs = [(a, b) for a in A for b in B if not (_cur(a[1]) and _cur(b[1]) and _cur(a[1]) != _cur(b[1]))]
                # different units (₪ per cup vs grams per cup) are different measures that share words, not a conflict
                pairs = [(a, b) for a, b in pairs if not (unit_class(a[0], a[1]) and unit_class(b[0], b[1]) and
                                                          unit_class(a[0], a[1]) != unit_class(b[0], b[1]))
                         # "(18 גרם)" vs "(כפול)": two different items under the same words
                         and not (_qualifiers(a[0]) and _qualifiers(b[0]) and not _qualifiers(a[0]) & _qualifiers(b[0]))]
                if not pairs:
                    continue
                if not any(_same(a[2], b[2], Q) for a, b in pairs):
                    bad += 1
                    log("FAIL", f"אותו מדד בערכים שונים בין הקבצים ('{A[0][0][:40]}'): "
                                f"{os.path.basename(fs[i])}: {A[0][1][:20]} · {os.path.basename(fs[j])}: {B[0][1][:20]}. "
                                "מקור מספרים אחד (numbers.json מהגיליון) לכל הקבצים")
    if not compared:
        # nothing compared is not a pass: the files may disagree under different labels
        log("FAIL" if final else "WARN",
            "לא הושווה כלום: אין אף תווית שמופיעה ביותר מקובץ אחד. ליישר את התוויות (אותו שם בדיוק לאותו מספר "
            "בכל הקבצים) ולהריץ שוב. התוויות בכל קובץ:")
        for f in files:
            labs = list(dict.fromkeys(labels_of.get(f, [])))
            log("WARN", f"  {os.path.basename(f)}: " +
                (", ".join(f"'{x[:30]}'" for x in labs[:15]) + (f" ועוד {len(labs) - 15}" if len(labs) > 15 else "")
                 if labs else "(אין אף תווית עם מספר)"))
    elif not bad:
        log("PASS", f"{compared} מדדים מופיעים ביותר מקובץ אחד, ובאותו ערך")


# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser(description="fact / arithmetic QA for documents")
    ap.add_argument("file")
    ap.add_argument("more", nargs="*", help="with --cross: the other files of the same delivery")
    ap.add_argument("--cross", action="store_true", help="compare labelled numbers across md/docx/pptx/xlsx/json files")
    ap.add_argument("--final", action="store_true", help="delivery: placeholders and unsourced facts FAIL")
    ap.add_argument("--max-age-months", type=int, default=24)
    ap.add_argument("--today", help="YYYY-MM-DD (tests)")
    ap.add_argument("--delivery", help="the delivery message (delivery.md): its claims about checking are compared "
                                       "with this document")
    a = ap.parse_args()
    today = dt.date.fromisoformat(a.today) if a.today else dt.date.today()
    if a.cross:
        files = [a.file] + a.more
        check_cross(files, a.final)
        print(f"=== qa_facts --cross: {', '.join(os.path.basename(f) for f in files)} ===")
        for lvl in ("FAIL", "WARN", "PASS"):
            for l, m in dict.fromkeys(results):
                if l == lvl:
                    print(f"{lvl:4}  {m}")
        nf = sum(1 for l, _ in results if l == "FAIL")
        print(f"--- {nf} FAIL, {sum(1 for l, _ in results if l == 'WARN')} WARN")
        sys.exit(1 if nf else 0)
    if a.more:
        sys.exit("several files: add --cross (or check them one by one)")
    ext = a.file.lower().rsplit(".", 1)[-1]
    if ext == "docx":
        d = read_docx(a.file)
    elif ext in ("md", "txt", "markdown"):
        d = read_md(a.file)
    else:
        sys.exit("qa_facts.py works on .md / .txt / .docx (for .pptx run qa_deck.py, for .xlsx qa_xlsx.py)")
    stats = {"checked": 0, "claims": 0}
    nf0 = 0
    check_lists(d, stats)
    for kind, t in d.lines:
        if t:
            check_equations(t, stats)
            check_percents(t, stats)
            check_month_year(t, stats)
            check_ranges(t)
    check_tables(d, stats)
    nf_arith = sum(1 for l, _ in results if l == "FAIL") - nf0
    looks = [t for _, t in d.lines if t and re.search(r"\d", t) and re.search(r"[×=≈]|\sכפול\s", words_to_digits(t))]
    if looks and not stats["checked"]:
        log("WARN", f"{len(looks)} שורות עם × או = ואף חישוב לא נקרא (ניסוח שהבודק לא מבין, לבדוק ביד או לנסח "
                    f"'a × b = c'): '{looks[0].strip()[:70]}'")
    if not nf_arith:
        log("PASS", f"{stats['checked']} חישובים נבדקו מחדש ומתיישבים" if stats["checked"]
            else "לא נמצאו חישובים לבדיקה (סכומים, ×, אחוזים, מע\"מ, טבלאות עם סה\"כ)")
    check_weekdays(d, stats)
    check_vat_basis(d, a.final)
    if a.delivery:
        check_delivery_claims(d, a.delivery)
    check_sources(d, a.final, a.max_age_months, today, stats)
    check_leftovers(d, a.final)
    print(f"=== qa_facts: {a.file}  ({'final' if a.final else 'draft'}, {stats['checked']} calculations, "
          f"{stats['claims']} external claims) ===")
    seen = {}
    for l, m in results:
        seen[(l, m)] = seen.get((l, m), 0) + 1
    for lvl in ("FAIL", "WARN", "PASS"):
        for (l, m), c in seen.items():
            if l == lvl:
                print(f"{lvl:4}  {m}" + (f"  (x{c})" if c > 1 else ""))
    nf = sum(1 for l, _ in results if l == "FAIL")
    print(f"--- {nf} FAIL, {sum(1 for l, _ in results if l == 'WARN')} WARN")
    sys.exit(1 if nf else 0)


if __name__ == "__main__":
    main()
