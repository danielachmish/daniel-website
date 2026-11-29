#!/usr/bin/env python3
"""qa_deck.py - story QA for a presentation (.pptx): does the deck tell ONE story a reader can follow?

Usage:
  python3 qa_deck.py deck.pptx [--max-words 45] [--max-bullets 6] [--min-pt 24] [--send]

Rules (business-strategy.md, "רף הסוכנות" 5, 6, 7, 12 and "נכשל אוטומטית"):
  * every slide title is a MESSAGE (a sentence with a claim), not a topic label: "שוק" / "הצוות" / "Market" /
    "Thank you" FAIL; a title of 2-3 words that is not a known label WARNs (is it a conclusion?). The title slide
    (deck_build kind "title", or slide 1 of another deck) is exempt. Reading the titles alone should tell the story.
  * one idea per slide: more than 50 words on the slide (--send: 90) FAILs, more than 45 (--send: 80) WARNs
    ("עד כ-45 מילים"); words and limits come from hebrew_text.count_words / SLIDE_WORDS, shared with qa_text.py; more than --max-bullets sentence-like body lines (5+ words each) FAILs, more than 4 WARNs; a body paragraph over 30 words WARNs
  * every run >= --min-pt (24; --send: 16), shapes named footer-* exempt (same rule as qa_text.py / deck_build.py)
  * speaker notes on every slide
  * a clear ask / next step on one of the last two slides (meeting, pilot, raise, sign, contact, date ...);
    a last slide that is only "תודה" / "שאלות?" with no ask before it FAILs
  * the same metric shown with different values on different slides FAILs (e.g. "מחיר חודשי ₪99" on slide 4 and
    "₪89" on slide 9). Metrics come from deck_build.py's per-slide metadata (data cards, tier prices, table cells),
    from "label: value" lines, from real tables, and (other decks) from a number-only box and the label next to it.
    Rounding is allowed ("56,593" vs "56 אלף"), and "כ-" / "~" allow 2%.
deck_build.py decks are read exactly (shape names "headline" / "kicker", slide kind and mode in the slide name);
other decks: the title placeholder, else the topmost text in 28pt or more.
Exit 1 on any FAIL. Pair with qa_text.py (overflow, RTL, fonts, claims) and qa_doc.sh (render and look).
"""
import argparse
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from qa_facts import nums, is_year, _ev  # noqa: E402
from hebrew_text import count_words, slide_word_limits  # noqa: E402

try:
    from pptx import Presentation
    from pptx.enum.shapes import MSO_SHAPE_TYPE, PP_PLACEHOLDER
    from pptx.util import Emu
except ImportError:
    sys.exit("python-pptx missing: pip install python-pptx")

results = []


def log(level, msg):
    results.append((level, msg))


INVIS = re.compile(r"[‎‏‪-‮⁦-⁩⁠﻿]")


def clean(s):
    return INVIS.sub("", s or "").replace(" ", " ").strip()


TOPICS_HE = """בעיה|הבעיה|פתרון|הפתרון|מוצר|המוצר|שוק|השוק|גודל השוק|הזדמנות|ההזדמנות|מודל עסקי|המודל העסקי|מודל הכנסות|
תמחור|מחירים|מחירון|תחרות|מתחרים|המתחרים|צוות|הצוות|כספים|תחזית|תחזית כספית|נתונים כספיים|דוחות כספיים|גיוס|הגיוס|השקעה|
ההשקעה|סיכום|תודה|תודה רבה|שאלות|שאלות ותשובות|מבוא|רקע|סדר יום|אג'נדה|תוכן עניינים|אודות|אודותינו|מי אנחנו|חזון|החזון|
משימה|ערכים|יעדים|מטרות|אסטרטגיה|שיווק|מכירות|ערוצי שיווק|ערוצי הפצה|אבני דרך|מפת דרכים|לוח זמנים|סיכונים|הסיכון|הסיכונים|
טכנולוגיה|לקוחות|הלקוחות|קהל יעד|קהל היעד|תנועה|הישגים|צעדים הבאים|הצעד הבא|נספח|נספחים|דמו|הדגמה|יתרונות|מבדלים|
עלויות|תקציב|למה עכשיו|כלכלת יחידה|נקודת איזון|תזרים|שימוש בכספים|יצירת קשר|פרטי קשר|המלצות|המלצה|ממצאים|מסקנות|
תוצאות|נתונים|סטטיסטיקה|סקירה|סקירת שוק|ניתוח|ניתוח מתחרים|הצעה|ההצעה|הצעת ערך|תהליך|שלבים|לוגיסטיקה|תפעול"""
TOPICS_EN = """problem|the problem|solution|the solution|product|the product|market|the market|market size|opportunity|
business model|revenue model|pricing|competition|competitors|competitive landscape|team|the team|our team|financials|
financial projections|projections|forecast|ask|the ask|funding|investment|use of funds|summary|thank you|thanks|
questions|q&a|agenda|introduction|intro|overview|background|about|about us|who we are|vision|mission|values|goals|
objectives|strategy|marketing|sales|go-to-market|go to market|gtm|roadmap|milestones|timeline|risks|risk|technology|
customers|target audience|target market|traction|next steps|appendix|demo|why now|benefits|advantages|costs|budget|
contact|contact us|unit economics|break-even|cash flow|results|findings|conclusions|recommendations|key findings|
analysis|proposal|value proposition|process|operations"""
TOPICS = {t.strip().lower() for t in (TOPICS_HE + "|" + TOPICS_EN).replace("\n", "").split("|") if t.strip()}
THANKS = re.compile(r"^(?:תודה(?: רבה)?|שאלות\??|שאלות ותשובות|thank you|thanks|questions\??|q&a)[!.?]*$", re.I)
ASK = re.compile(
    r"הצעד הבא|צעד הבא|הצעדים הבאים|next steps?|נשמח|בואו|בוא נ|נקבע|לקבוע|פגישה|meeting|שיחה|\bcall\b|להתקשר|"
    r"צרו קשר|צור קשר|\bcontact\b|גיוס|מגייסים|raising|\bask\b|להשקיע|invest|פיילוט|pilot|להזמין|\border\b|לחתום|"
    r"\bsign\b|להירשם|הרשמה|register|sign up|\bbook\b|החלטה|להחליט|decide|approve|השבוע|this week|עד ה-|"
    r"@|https?://|www\.|\b0\d{1,2}-?\d{7}\b", re.I)
EN_VERB = re.compile(r"\b(?:is|are|was|were|will|can|could|should|must|has|have|had|do|does|did|won't|can't|"
                     r"\w+(?:s|ed|ing))\b", re.I)


def norm_title(t):
    t = re.sub(r"[\"'״׳“”‘’:.!?,;()\[\]\-–—·|]", " ", t.lower())
    return re.sub(r"\s+", " ", t).strip()


def topic_label(t):
    n = norm_title(t)
    if n in TOPICS:
        return True
    parts = [p.strip() for p in re.split(r"\s(?:ו-?|&|and)\s?|\sו(?=[א-ת])", n) if p.strip()]
    return len(parts) > 1 and all(p in TOPICS or (p.startswith("ה") and p[1:] in TOPICS) for p in parts)


# ---------------------------------------------------------------- reading the deck
def iter_shapes(shapes):
    for sh in shapes:
        if sh.shape_type == MSO_SHAPE_TYPE.GROUP:
            yield from iter_shapes(sh.shapes)
        else:
            yield sh


def para_text(p):
    return clean("".join(r.text for r in p.runs))


def para_size(p):
    sizes = [r.font.size.pt for r in p.runs if r.font.size is not None and r.text.strip()]
    return max(sizes) if sizes else None


class Slide:
    def __init__(self, n, sl):
        self.n, self.sl = n, sl
        name = sl._element.cSld.get("name") or ""
        try:
            self.meta = json.loads(name) if name.startswith('{"dlx"') else {}
        except ValueError:
            self.meta = {}
        self.kind = self.meta.get("kind")
        self.shapes = list(iter_shapes(sl.shapes))
        self.text_shapes = [s for s in self.shapes if s.has_text_frame and clean(s.text_frame.text)]
        self.tables = [s.table for s in self.shapes if getattr(s, "has_table", False) and s.has_table]
        self.title_shape = self._title()
        self.title = clean(" ".join(para_text(p) for p in self.title_shape.text_frame.paragraphs)) \
            if self.title_shape is not None else ""
        self.notes = clean(sl.notes_slide.notes_text_frame.text) if sl.has_notes_slide else ""

    def _title(self):
        for s in self.text_shapes:
            if s.name in ("headline", "title"):
                return s
        for s in self.text_shapes:
            if s.is_placeholder and s.placeholder_format.type in (PP_PLACEHOLDER.TITLE, PP_PLACEHOLDER.CENTER_TITLE):
                return s
        big = [s for s in self.text_shapes if s.name != "kicker" and
               max([para_size(p) or 0 for p in s.text_frame.paragraphs] or [0]) >= 28]
        if big:
            return min(big, key=lambda s: (s.top or 0, -(s.width or 0)))
        return None

    def body_paras(self):
        out = []
        for s in self.text_shapes:
            if s is self.title_shape or s.name == "kicker":
                continue
            for p in s.text_frame.paragraphs:
                t = para_text(p)
                if t:
                    out.append(t)
        for tb in self.tables:
            for r in tb.rows:
                for c in r.cells:
                    if clean(c.text):
                        out.append(clean(c.text))
        return out

    def all_text(self):
        return " ".join(([self.title] if self.title else []) + self.body_paras() +
                        [para_text(p) for s in self.text_shapes if s.name == "kicker" for p in s.text_frame.paragraphs])


def words(t):
    return count_words(t)          # hebrew_text.count_words: the same count qa_text.py uses


# ---------------------------------------------------------------- metrics (cross-slide consistency)
def key_of(label):
    label = re.sub(r"\s*·\s*הנחה.*$|\([^)]*\)", " ", label)
    label = re.sub(r"[\d,.%₪$€/:×=\-–—·|\"'״׳]", " ", label.lower())
    label = re.sub(r"\b(?:כ|ב|ל|מ|ה)(?=\s)|\s+", " ", label).strip()
    return label


def value_of(v):
    ns = [n for n in nums(clean(v)) if not is_year(n)]
    return ns[0] if ns else None


STATUS_LABEL = re.compile(r"^(?:יעד|מתוכנן|נתון לאיסוף|דוגמת חישוב|הנחה|target|planned|example|assumption)$", re.I)


def slide_metrics(s):
    out = [(m["label"], m["value"]) for m in s.meta.get("metrics", [])]
    for t in s.body_paras():
        m = re.match(r"^([^:]{3,50}):\s*(?:כ-?|~)?\s*[₪$€]?\s*\d", t)
        if m and len(t) < 80 and not STATUS_LABEL.match(m.group(1).strip()):
            out.append((m.group(1), t[m.end(1) + 1:]))
    for tb in s.tables:
        rows = [[clean(c.text) for c in r.cells] for r in tb.rows]
        if len(rows) >= 2:
            for r in rows[1:]:
                for j, c in enumerate(r[1:], 1):
                    if value_of(c) is not None and r[0]:
                        out.append((f"{r[0]} · {rows[0][j] if j < len(rows[0]) else j}", c))
    if not s.meta:
        # a box that holds only a number, and the short label right under (or above) it
        num_only = [x for x in s.text_shapes if x is not s.title_shape and
                    re.fullmatch(r"[~≈כ\-–\s₪$€%,.\d]*\d[\d,.]*\s*(?:%|₪|K|M|B|אלף|מיליון|מיליארד|מ')?\s*[₪$€]?",
                                 clean(x.text_frame.text))]
        for x in num_only:
            cands = []
            for y in s.text_shapes:
                if y is x or y in num_only or y is s.title_shape:
                    continue
                overlap = min(x.left + x.width, y.left + y.width) - max(x.left, y.left)
                if overlap <= 0 or words(clean(y.text_frame.text)) > 8:
                    continue
                dy = (y.top - (x.top + x.height)) if y.top >= x.top else (x.top - (y.top + y.height))
                cands.append((0 if y.top >= x.top else 1, abs(dy), y))
            if cands:
                cands.sort(key=lambda c: (c[1] > Emu(914400 * 1.0), c[0], c[1]))
                out.append((clean(cands[0][2].text_frame.text), clean(x.text_frame.text)))
    return out


def same_value(a, b):
    def unit(n):
        return 10 ** (-n.dec) * n.scale if not (n.dec == 0 and n.scale == 1) else 1.0
    tol = max(unit(a), unit(b))
    if a.approx or b.approx:
        tol = max(tol, 0.02 * max(abs(a.v), abs(b.v)))
    return abs(a.lo - b.lo) <= tol + 1e-9 and abs(a.hi - b.hi) <= tol + 1e-9 and a.pct == b.pct


def check_consistency(slides):
    seen = {}
    for s in slides:
        for label, value in slide_metrics(s):
            k = key_of(label)
            v = value_of(value)
            if len(k) < 3 or v is None:
                continue
            seen.setdefault(k, []).append((s.n, label, clean(value), v))
    bad = 0
    for k, occ in seen.items():
        slides_ = {o[0] for o in occ}
        if len(slides_) < 2:
            continue
        clusters = []
        for o in occ:
            for c in clusters:
                if same_value(c[0][3], o[3]):
                    c.append(o)
                    break
            else:
                clusters.append([o])
        if len(clusters) > 1 and len({o[0] for c in clusters for o in c}) > 1:
            # values that differ only within one slide (e.g. several tiers) are not a contradiction
            per_slide = {}
            for ci, c in enumerate(clusters):
                for o in c:
                    per_slide.setdefault(o[0], set()).add(ci)
            if all(len(v) == len(clusters) for v in per_slide.values()):
                continue
            bad += 1
            desc = "; ".join(f"שקף {o[0]}: {o[2]}" for c in clusters for o in c[:2])
            log("FAIL", f"אותו מדד בערכים שונים ('{occ[0][1][:40]}'): {desc}. לחשב מחדש את כל השרשרת ולתקן בכל השקפים")
    n = sum(1 for occ in seen.values() if len({o[0] for o in occ}) > 1)
    if not bad:
        log("PASS", f"מספרים עקביים בין השקפים ({n} מדדים מופיעים ביותר משקף אחד)" if n
            else "אין מדד שמופיע ביותר משקף אחד (אין מה להשוות)")


# ---------------------------------------------------------------- layout: nothing off the slide or on the footer
def check_bounds(prs, slides):
    """Every shape's bounding box inside the slide; on a deck_build deck also above the footer line (the accent bar
    "footer-bar"): a table row or a bar pushed under it is cut off or collides with the footer. Rendering alone hid
    this (an ask slide with 4 uses, a table with 6 rows)."""
    W_, H_ = prs.slide_width, prs.slide_height
    tol = Emu(914400 * 0.02)
    bad = 0
    for s in slides:
        foot = [x for x in s.shapes if (x.name or "").startswith("footer")]
        foot_top = min((x.top for x in foot), default=None)
        if foot_top is None and s.meta:          # a deck_build deck from before the bar was named: same line
            foot_top = H_ - Emu(int(914400 * 0.42))
        for x in s.shapes:
            if x.left is None or x.top is None or (x.name or "").startswith("footer"):
                continue
            if foot_top is not None and x.top >= foot_top - tol and x.height < Emu(914400 * 0.1):
                continue                          # the footer bar itself (unnamed in older decks)
            l, t, r, b = x.left, x.top, x.left + x.width, x.top + x.height
            what = clean(x.text_frame.text)[:30] if x.has_text_frame and clean(x.text_frame.text) else x.name
            if l < -tol or t < -tol or r > W_ + tol or b > H_ + tol:
                bad += 1
                log("FAIL", f"שקף {s.n}: צורה יוצאת מגבולות השקף ('{what}', עד {Emu(b).inches:.2f}in מתוך "
                            f"{Emu(H_).inches:.2f}in). לקצר / לפצל לשני שקפים")
            elif foot_top is not None and s.meta and b > foot_top + tol:
                bad += 1
                log("FAIL", f"שקף {s.n}: צורה נוגעת בשורת הכותרת התחתונה ('{what}', תחתית {Emu(b).inches:.2f}in, "
                            f"הקו ב-{Emu(foot_top).inches:.2f}in). פחות שורות או לפצל")
    if not bad:
        log("PASS", "כל הצורות בתוך השקף ומעל השוליים התחתונים")


# ---------------------------------------------------------------- formula slides: recompute the arithmetic
FORMULA_OPS = {"×": "*", "+": "+", "−": "-", "-": "-", "÷": "/"}


def check_formulas(slides):
    """deck_build "formula" slides store their terms, operators and result in the slide metadata: recompute them
    (rounding to the digits shown, like qa_facts). A wrong waterfall (price − VAT − fees − materials = margin) FAILs."""
    for s in slides:
        f = s.meta.get("formula")
        if not f:
            continue
        vals = [value_of(t) for t in f["terms"]]
        res = value_of(f["result"])
        if any(v is None for v in vals) or res is None:
            continue
        xs = [v.v / 100 if v.pct else v.v for v in vals]
        ops = [FORMULA_OPS.get(op, "*") for op in f["ops"][1:]]
        got = _ev(xs, ops)
        if got is None:
            continue
        r = res.v / 100 if res.pct else res.v
        # tolerance: half a unit of the last digit shown, on every term (propagated) and on the result
        tol = (res.half / 100 if res.pct else res.half)
        for k in range(len(xs)):
            up = list(xs)
            up[k] += vals[k].half / 100 if vals[k].pct else vals[k].half
            g2 = _ev(up, ops)
            tol += abs(g2 - got) if g2 is not None else 0
        tol = max(tol, 0.005) + (0.02 * abs(got) if res.approx or any(t.approx for t in vals) else 0)
        if abs(got - r) > tol + 1e-9:
            shown = " ".join((f["ops"][k] + " " if k else "") + str(t) for k, t in enumerate(f["terms"]))
            log("FAIL", f"שקף {s.n}: נוסחה לא מתיישבת: {shown} = {got:,.2f}, אבל כתוב {f['result']}")
        else:
            log("PASS", f"שקף {s.n}: הנוסחה מתיישבת ({f['result']})")


# ---------------------------------------------------------------- checks
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("file")
    ap.add_argument("--max-words", type=int)
    ap.add_argument("--max-bullets", type=int, default=6)
    ap.add_argument("--min-pt", type=float)
    ap.add_argument("--send", action="store_true", help="a deck sent to be read alone: 90 words, 16pt")
    a = ap.parse_args()
    prs = Presentation(a.file)
    slides = [Slide(i, sl) for i, sl in enumerate(prs.slides, 1)]
    if not slides:
        log("FAIL", "אין שקפים")
    mode = "send" if a.send or any(s.meta.get("mode") == "send" for s in slides) else "present"
    warn_words, max_words = slide_word_limits(mode)        # one policy with qa_text.py (hebrew_text.SLIDE_WORDS)
    if a.max_words:
        max_words, warn_words = a.max_words, int(a.max_words * 0.9)
    min_pt = a.min_pt or (16 if mode == "send" else 24)

    titles_ok, small, unknown_size, nonotes = 0, [], 0, []
    for s in slides:
        is_cover = s.kind == "title" or (not s.meta and s.n == 1)
        t = s.title
        # 1. title = message
        if not is_cover:
            nw = words(t)
            if not t:
                log("FAIL", f"שקף {s.n}: אין כותרת. כל שקף צריך כותרת-מסר (משפט עם מסקנה)")
            elif topic_label(t) or THANKS.match(norm_title(t)):
                log("FAIL", f"שקף {s.n}: כותרת-נושא '{t}'. לכתוב את המסקנה במשפט (למשל במקום 'השוק': "
                            "'56 אלף עצמאים בבינוי, ו-2% מהם הם 1,100 לקוחות')")
            elif nw <= 1 or t.rstrip().endswith(":"):
                log("FAIL", f"שקף {s.n}: כותרת של מילה אחת / תווית '{t}'. כותרת היא מסר, לא נושא")
            elif nw <= 3 and not re.search(r"\d", t) and not EN_VERB.search(t):
                log("WARN", f"שקף {s.n}: כותרת קצרה '{t}'. האם זו מסקנה? (קריאת הכותרות לבד צריכה לספר את הסיפור)")
                titles_ok += 1
            else:
                titles_ok += 1
            if "[לאשר" in t:
                log("FAIL", f"שקף {s.n}: [לאשר] בכותרת. נתון חסר עובר לגוף השקף")
        # 2. one idea
        total = words(s.all_text())
        if total > max_words:
            log("FAIL", f"שקף {s.n}: {total} מילים (מקסימום {max_words}{' במצגת להצגה' if mode == 'present' else ''}). "
                        "מסר אחד לשקף: לפצל, או להעביר את ההסבר להערות הדובר")
        elif total > warn_words:
            log("WARN", f"שקף {s.n}: {total} מילים. במצגת להצגה: עד כ-{warn_words}")
        body = s.body_paras()
        bullets = [p for p in body if words(p) >= 5]
        if len(bullets) > a.max_bullets:
            log("FAIL", f"שקף {s.n}: {len(bullets)} שורות-משפט (מקסימום {a.max_bullets}). יותר מרעיון אחד בשקף")
        elif len(bullets) > 4:
            log("WARN", f"שקף {s.n}: {len(bullets)} שורות-משפט. עדיף 3")
        for p in body:
            if words(p) > 30:
                log("WARN", f"שקף {s.n}: פסקה של {words(p)} מילים ('{p[:40]}...'). קיר טקסט: לקצר לשורה אחת")
        # 3. font size
        for sh in s.text_shapes:
            if (sh.name or "").startswith("footer"):
                continue
            for p in sh.text_frame.paragraphs:
                for r in p.runs:
                    if not r.text.strip():
                        continue
                    if r.font.size is None:
                        unknown_size += 1
                    elif r.font.size.pt < min_pt:
                        small.append((s.n, r.font.size.pt, clean(r.text)[:25]))
        # 4. notes
        if not s.notes:
            nonotes.append(s.n)
    if slides and titles_ok == len([s for s in slides if not (s.kind == "title" or (not s.meta and s.n == 1))]):
        log("PASS", "כל הכותרות הן משפטי מסר:  " + "  /  ".join(s.title[:40] for s in slides
                                                            if s.title and not (s.kind == "title" or (not s.meta and s.n == 1)))[:300])
    for n, sz, t in small[:10]:
        log("FAIL", f"שקף {n}: טקסט {sz:g}pt (מינימום {min_pt:g}pt): '{t}'")
    if len(small) > 10:
        log("FAIL", f"ועוד {len(small) - 10} קטעי טקסט קטנים מ-{min_pt:g}pt")
    if unknown_size:
        log("WARN", f"{unknown_size} קטעי טקסט בלי גודל מוגדר (יורשים מהתבנית): לבדוק ב-qa_text.py / ברינדור")
    if not small and not unknown_size:
        log("PASS", f"כל הטקסט ≥ {min_pt:g}pt")
    if nonotes:
        log("FAIL", f"אין הערות דובר בשקפים: {nonotes}. בכל שקף: מה אומרים, ומקורות")
    else:
        log("PASS", "הערות דובר בכל השקפים")
    # 5. the ask
    tail = slides[-2:]
    asks = [s for s in tail if s.kind == "ask" or ASK.search(s.all_text())]
    if not asks:
        last = slides[-1] if slides else None
        if last is not None and THANKS.match(norm_title(last.title or last.all_text())):
            log("FAIL", f"השקף האחרון הוא '{last.title or last.all_text()[:20]}' בלי בקשה או צעד הבא לפניו. "
                        "לסיים במה רוצים מהקהל: סכום, פגישה, פיילוט, תאריך")
        else:
            log("FAIL", "אין בקשה / צעד הבא בשני השקפים האחרונים (פגישה, פיילוט, סכום הגיוס, חתימה, איש קשר ותאריך)")
    else:
        log("PASS", f"צעד הבא בשקף {asks[-1].n}")
    # 6. numbers
    check_consistency(slides)
    check_formulas(slides)
    # 7. layout
    check_bounds(prs, slides)

    print(f"=== qa_deck: {a.file}  ({len(slides)} slides, {mode}: {max_words} words, {min_pt:g}pt) ===")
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
