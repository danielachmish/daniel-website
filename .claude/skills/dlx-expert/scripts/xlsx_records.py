#!/usr/bin/env python3
"""xlsx_records.py - "records" workbooks (a row per child / payment / customer / item), called by xlsx_build.py when the
spec has "mode": "records". Period models (metrics x months) stay in xlsx_build.py.

What it builds (example: templates/sheet-model/kindergarten-payments.json):
  * record sheets: one row per record, typed columns, header on row 3, data from row 4 for "rows" rows (capacity).
      column "type": text | phone (stored as TEXT: the leading 0 stays) | date | money | int | num | list (dropdown from
      a named list) | formula | link (a HYPERLINK formula). Entry columns are unlocked and styled as input; formula
      columns are locked, ONE formula per column (qa_xlsx.py checks columns, not rows, on record sheets).
      Formula tokens: {Col} same row of this table · {Col:upto} this column from the first row down to this row
      (running counts) · {Table.Col} the whole column of another table · bare names = settings (defined names).
      A numeric formula returns 0 on an empty row (shown blank by its format), a text formula returns "".
      "highlight": [{"when": "={Balance}>0", "fill": "FDE2E1"}] colours the whole record row.
      Filter and sort stay allowed on protected record sheets (autoFilter on the header row).
  * "settings": scalar inputs on the settings sheet (date, money, int, num, pct, text), each a defined name.
  * "lists": {"Name": [values]} on a lists sheet, each a defined name used by dropdowns (editable by the owner).
  * "dashboard": {"kpis": [{label, name?, formula, format}]}: status line on row 3 ("✔ הכל תקין"), then the key numbers,
    within columns A-C (phone first screen).
  * "card": {"sheet", "label", "list": "Table.Col", "fields": [{label, formula, format}]}: a lookup page; {Sel} is the
    chosen value.
  * "checks": like xlsx_build (QA_Checks / QA_AllChecks); every formula column needs an independent check (mutation test).
    Added by the builder: "an amount / date pasted as text" for every money, number and date entry column (SUMIFS
    skips text silently: the dashboard would be wrong without a sign), and "every phone starts with 0, digits only".
  * column options: "hidden": true (helper columns, not printed); "repeat": N expands one column into N columns
    Name1..NameN ("label k"), the same formula in each; COLUMN()-COLUMN({Name1})+1 inside it is k.
  * phone column option "digits": a setting name (e.g. PhoneDigits = 10) or a number: the cell validation AND the
    builder's check require exactly that many digits (default without it: 9-10, landlines allowed).
  * print: the dashboard and the card print on one portrait page, settings and lists one page wide (their used rows
    only), record sheets up to "print_rows" - an empty starter file prints a handful of pages, not a stack of blank ones.
  * settings options: "formula" (a computed setting: locked, grey, e.g. AsOf = override or TODAY()); "maxlen" for
    text (data validation); "optional": true (may stay empty); "starter": the value in the starter file.
  * table "print_rows": N | "used" (the sample rows + "print_spare", default 10): the print area stops there, so a
    printed / PDF record sheet does not run to the empty capacity rows. Readable by default: fit to the page width
    only up to ~150 width units, else "print_scale" (75) across pages with columns A-B repeated; "print_fit_width",
    "print_orientation", "print_last_col" (print only the key columns up to this one) override.
  * dashboard "top": {"title", "n", "rank": "Table.Col", "fields": [{"formula" with {Row}, "format"}], "link"} - the
    N biggest debtors (rank column 1..N), with a WhatsApp link per row; the name of the first failing check is shown
    next to the status line.
  * card "history": {"title", "rows", "key": "Table.Col", "fields": [...]} - the selected record's rows from another
    table ({Row} = the matched row in it); every card field shows "" (not #N/A) while nothing is selected.
  * starter file (xlsx_build.py spec.json out.xlsx --starter, or spec "starter": true): no sample rows; dropdowns
    whose list is still empty are a WARN in qa_xlsx.py (name QA_Starter), not a FAIL - no fake placeholder row.
Defined names "QA_Records_<table>" mark the record sheets for qa_xlsx.py; "QA_CheckLabels" the check labels.
"""
import datetime
import re

from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Font, PatternFill, Protection
from openpyxl.utils import get_column_letter
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.worksheet.datavalidation import DataValidation

import xlsx_build as X

TYPE_FMT = {"text": "@", "phone": "@", "list": "@", "date": "dd/mm/yyyy", "money": '₪#,##0;[Red]-₪#,##0;""',
            "money2": '₪#,##0.00;[Red]-₪#,##0.00;""', "int": '#,##0;[Red]-#,##0;""', "num": '#,##0.00;[Red]-#,##0.00;""',
            "month": 'mm/yyyy;-0;""', "pct": '0.0#%'}
FIRST = 4                      # first data row (title row 1, hint row 2, header row 3)


class Records:
    def __init__(self, spec):
        self.spec = spec
        self.starter = bool(spec.get("starter"))
        self.b = X.Builder.__new__(X.Builder)          # reuse styles/helpers only
        self.wb = X.Workbook()
        self.wb.remove(self.wb.active)
        self.tables = {}           # key -> {"sheet", "cols": {name: (letter, col)}, "rows": n, "spec"}
        self.names = set()
        self.checks_extra = []
        self.row_expr = None       # {Row} in a dashboard "top" / card "history" field: the matched row

    # ---------- helpers ----------
    def rng(self, key, col, absolute=True):
        t = self.tables[key]
        L = t["cols"][col][0]
        return f"{X.qs(t['sheet'])}!${L}${FIRST}:${L}${FIRST + t['rows'] - 1}"

    def tr(self, f, key=None, r=None):
        def one(m):
            a, b, b2, mod = m.group(1), m.group(2), m.group(3), m.group(4)
            if b:                                       # {Table.Col} / {Table.ColA..ColB} (a block of columns)
                if a not in self.tables or b not in self.tables[a]["cols"] or (b2 and b2 not in self.tables[a]["cols"]):
                    X.die(f"unknown column {{{a}.{b}}}")
                if b2:
                    tt = self.tables[a]
                    L1, L2 = tt["cols"][b][0], tt["cols"][b2][0]
                    return f"{X.qs(tt['sheet'])}!${L1}${FIRST}:${L2}${FIRST + tt['rows'] - 1}"
                return self.rng(a, b)
            if key is None:
                if a == "Sel":
                    return "$C$4"
                if a == "Row" and self.row_expr:
                    return self.row_expr
                X.die(f"{{{a}}} needs a table row (use {{Table.Col}} outside a table)")
            if a not in self.tables[key]["cols"]:
                X.die(f"unknown column {{{a}}} in table {key}")
            L = self.tables[key]["cols"][a][0]
            if mod == ":upto":
                return f"${L}${FIRST}:{L}{r}"
            return f"{L}{r}"
        out = re.sub(r"\{([A-Za-z_]\w*)(?:\.([A-Za-z_]\w*)(?:\.\.([A-Za-z_]\w*))?)?(:upto)?\}", one, f)
        if "{" in out:
            X.die(f"untranslated token in {f}")
        return out

    def name(self, n, target):
        if not X.NAME_RE.match(n) or X.CELLISH.match(n) or n in self.names:
            X.die(f"bad or duplicate name {n}")
        self.names.add(n)
        self.wb.defined_names[n] = DefinedName(n, attr_text=target)

    def sheet(self, title):
        ws = self.wb.create_sheet(title)
        ws.sheet_view.rightToLeft = True
        ws.sheet_view.showGridLines = False
        ws.page_setup.orientation = "landscape"
        ws.page_setup.paperSize = ws.PAPERSIZE_A4
        return ws

    @staticmethod
    def fit_page(ws, portrait=False, one_page=False):
        """A short page (dashboard, card, settings, lists): one page wide (and one page tall), so a printed / PDF
        file has no near-empty overflow pages."""
        ws.page_setup.orientation = "portrait" if portrait else "landscape"
        ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, (1 if one_page else 0)
        ws.sheet_properties.pageSetUpPr.fitToPage = True

    def input_cell(self, c, fmt):
        c.fill, c.font, c.border = X.INPUT_FILL, X.INPUT_FONT, X.BOX
        c.number_format = fmt
        c.protection = Protection(locked=False)

    def validate(self, ws, typ, cells, item):
        if typ == "list":
            dv = DataValidation(type="list", formula1=f"={item['list']}" if "." not in item["list"] else
                                "=" + self.rng(*item["list"].split(".")), allow_blank=True, showErrorMessage=True,
                                errorTitle="ערך לא מהרשימה", error="בוחרים מהרשימה (אפשר להוסיף ערך בלשונית הרשימות)")
        elif typ == "phone":
            first = cells[0].split(":")[0]
            dg = item.get("digits")          # a setting name (PhoneDigits = 10) or a number: exactly that many digits
            ln = f"LEN({first})={dg}" if dg else f"LEN({first})>=9,LEN({first})<=10"
            dv = DataValidation(type="custom", allow_blank=True, showErrorMessage=True, errorTitle="מספר טלפון",
                                formula1=f'AND(LEFT({first},1)="0",{ln},ISNUMBER(-{first}))',
                                error=("10 ספרות, מתחיל ב-0 (נייד: 05...)" if dg else "9–10 ספרות, מתחיל ב-0 (נייד: 05...)")
                                + ", בלי מקפים ורווחים. נשמר כטקסט כדי שה-0 יישאר")
        elif typ == "date":
            dv = DataValidation(type="date", operator="greaterThan", formula1="36526", allow_blank=True,
                                showErrorMessage=True, errorTitle="תאריך", error="תאריך (למשל 01/09/2026)")
        elif typ == "text":
            mx = item.get("maxlen", 200)
            dv = DataValidation(type="textLength", operator="lessThanOrEqual", formula1=str(mx), allow_blank=True,
                                showErrorMessage=True, errorTitle="טקסט ארוך מדי", error=f"עד {mx} תווים")
        else:
            lo, hi = item.get("min", -10 ** 7 if typ == "money" else 0), item.get("max", 10 ** 7)
            dv = DataValidation(type="whole" if typ == "int" else "decimal", operator="between", formula1=str(lo),
                                formula2=str(hi), allow_blank=True, showErrorMessage=True, errorTitle="מספר",
                                error=f"מספר בין {lo} ל-{hi}")
        ws.add_data_validation(dv)
        for c in cells:
            dv.add(c)

    # ---------- sheets ----------
    def build_lists(self):
        lists = self.spec.get("lists", {})
        if not lists:
            return
        ws = self.sheet(self.spec.get("lists_title", "רשימות"))
        ws.cell(row=1, column=1, value="רשימות לבחירה (אפשר להוסיף ערך בסוף כל רשימה)").font = X.TITLE_FONT
        for j, (n, vals) in enumerate(lists.items(), 1):
            L = get_column_letter(j)
            ws.column_dimensions[L].width = 22
            h = ws.cell(row=3, column=j, value=n)
            h.fill, h.font = X.HEAD_FILL, X.HEAD_FONT
            cap = max(len(vals) + 10, 20)
            for i in range(cap):
                c = ws.cell(row=FIRST + i, column=j, value=vals[i] if i < len(vals) else None)
                self.input_cell(c, "@")
            dv = DataValidation(type="textLength", operator="lessThanOrEqual", formula1="60", allow_blank=True)
            ws.add_data_validation(dv)
            dv.add(f"{L}{FIRST}:{L}{FIRST + cap - 1}")
            self.name(n, f"{X.qs(ws.title)}!${L}${FIRST}:${L}${FIRST + len(vals) - 1}")
        longest = max(len(v) for v in lists.values())
        ws.print_area = f"A1:{get_column_letter(len(lists))}{FIRST + longest - 1}"    # the values, not the spare rows
        self.fit_page(ws, portrait=True)
        self.ws_lists = ws

    def build_settings(self):
        ws = self.sheet(self.spec.get("settings_title", "הגדרות"))
        ws.column_dimensions["A"].width = 40
        ws.column_dimensions["C"].width = 30
        ws.column_dimensions["D"].width = 60
        ws.cell(row=1, column=1, value="הגדרות: משנים רק תאים צהובים").font = X.TITLE_FONT
        for i, t in enumerate(["", "יחידה", "ערך", "הסבר"]):
            c = ws.cell(row=3, column=i + 1, value=t)
            c.fill, c.font = X.HEAD_FILL, X.HEAD_FONT
        r = FIRST
        for it in self.spec.get("settings", []):
            ws.cell(row=r, column=1, value=it["label"]).font = X.CALC_FONT
            ws.cell(row=r, column=2, value=it.get("unit", "")).font = X.SUB_FONT
            fmt = it.get("format", "num")
            nfmt = X.FORMATS.get(fmt, TYPE_FMT.get(fmt, "General")) if fmt != "text" else "@"
            if it.get("formula"):            # a computed setting (AsOf = the override, else today): locked and grey
                c = ws.cell(row=r, column=3, value=self.tr(it["formula"]))
                c.number_format, c.font = nfmt, X.CALC_FONT
                c.fill = PatternFill("solid", fgColor="F2F2F2")
                if it.get("note"):
                    ws.cell(row=r, column=4, value=it["note"]).font = X.NOTE_FONT
                self.name(it["name"], f"{X.qs(ws.title)}!$C${r}")
                r += 1
                continue
            v = it.get("starter", it.get("value")) if self.starter else it.get("value")
            if fmt == "date" and isinstance(v, str):
                v = datetime.date.fromisoformat(v)
            c = ws.cell(row=r, column=3, value=v)
            self.input_cell(c, nfmt)
            self.validate(ws, {"date": "date", "text": "text", "int": "int"}.get(fmt, "money" if fmt.startswith(
                "money") else "num"), [c.coordinate], dict(it, min=it.get("min", 0), max=it.get("max", 10 ** 9)))
            if it.get("note"):
                ws.cell(row=r, column=4, value=it["note"]).font = X.NOTE_FONT
            self.name(it["name"], f"{X.qs(ws.title)}!$C${r}")
            r += 1
        ws.print_area = f"A1:D{r - 1}"
        self.fit_page(ws)
        if any(it.get("formula") for it in self.spec.get("settings", [])):
            ws.protection.sheet = True       # a computed setting is locked; the inputs stay unlocked (yellow)
        self.ws_settings = ws

    def plan_tables(self):
        for t in self.spec["tables"]:
            expanded = []
            for c in t["columns"]:
                if c.get("repeat"):
                    for k in range(1, int(c["repeat"]) + 1):
                        expanded.append(dict(c, name=f"{c['name']}{k}", label=f"{c['label']} {k}", repeat=None))
                else:
                    expanded.append(c)
            t["columns"] = expanded
            cols = {}
            for j, c in enumerate(t["columns"], 1):
                cols[c["name"]] = (get_column_letter(j), j)
            self.tables[t["key"]] = {"sheet": t["sheet"], "cols": cols, "rows": t.get("rows", 200), "spec": t}

    def build_table(self, t):
        info = self.tables[t["key"]]
        ws = self.sheet(t["sheet"])
        n = info["rows"]
        last = FIRST + n - 1
        key_col = info["cols"][t.get("key_col", t["columns"][0]["name"])][0]
        ws.cell(row=1, column=1, value=t.get("title", t["sheet"])).font = X.TITLE_FONT
        # sorting is blocked on a protected sheet with locked formula columns: say "filter", never "sort"
        ws.cell(row=2, column=1, value=t.get("hint", "שורה לכל רשומה. תאים צהובים = מקלידים; עמודות אפורות מחושבות. "
                                                    "סינון: החצים בכותרת")).font = X.SUB_FONT
        sample = [] if self.starter else t.get("sample", [])
        entry_names = [c["name"] for c in t["columns"] if c["type"] not in ("formula", "link")]
        for j, c in enumerate(t["columns"], 1):
            L = get_column_letter(j)
            ws.column_dimensions[L].width = c.get("width", 16)
            if c.get("hidden"):
                ws.column_dimensions[L].hidden = True
            h = ws.cell(row=3, column=j, value=c["label"])
            h.fill, h.font = X.HEAD_FILL, X.HEAD_FONT
            h.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            typ = c["type"]
            if typ in ("formula", "link"):
                fmt = TYPE_FMT.get(c.get("format", "money"), X.FORMATS.get(c.get("format", "money")))
                text = c.get("format") == "text" or typ == "link"
                for r in range(FIRST, last + 1):
                    body = self.tr(c["formula"], t["key"], r)[1:]
                    empty = '""' if text else "0"
                    cell = ws.cell(row=r, column=j, value=f'=IF({key_col}{r}="",{empty},{body})')
                    cell.number_format = "@" if text and typ != "link" else ("General" if typ == "link" else fmt)
                    cell.font = X.CALC_FONT if typ != "link" else Font(name=X.FONT, color="0563C1", underline="single")
                    cell.fill = PatternFill("solid", fgColor="F2F2F2")
                self.name(f"{t['key']}_{c['name']}", f"{X.qs(ws.title)}!${L}${FIRST}:${L}${last}") \
                    if c.get("export") else None
            else:
                fmt = TYPE_FMT.get(c.get("format", typ), "General")
                cells = []
                for i, r in enumerate(range(FIRST, last + 1)):
                    v = None
                    if i < len(sample):
                        v = sample[i][entry_names.index(c["name"])] if c["name"] in entry_names else None
                        if typ == "date" and isinstance(v, str) and v:
                            v = datetime.date.fromisoformat(v)
                        if typ == "phone" and v is not None:
                            v = str(v)                       # TEXT: the leading 0 stays
                        if v == "":
                            v = None
                    cell = ws.cell(row=r, column=j, value=v)
                    self.input_cell(cell, fmt)
                    cells.append(cell.coordinate)
                self.validate(ws, typ, [f"{L}{FIRST}:{L}{last}"], c)
                rng = f"{X.qs(ws.title)}!${L}${FIRST}:${L}${last}"
                if typ in ("money", "money2", "int", "num", "date"):
                    what = "תאריך" if typ == "date" else "מספר"
                    self.checks_extra.append({"label": f"אין {what} שהודבק כטקסט: {t['sheet']} · {c['label']} "
                                                       "(טקסט לא נספר בסכומים)",
                                              "formula": f"=SUMPRODUCT(--ISTEXT({rng}))=0"})
                if typ == "phone":
                    dg = c.get("digits")      # the same rule as the cell validation (a pasted value skips validation)
                    self.checks_extra.append({"label": f"כל טלפון ב-{t['sheet']} מתחיל ב-0 ויש בו רק ספרות"
                                                       + (" (בדיוק כמו בהגדרות: נייד = 10 ספרות)" if dg else ""),
                                              "formula": f'=SUMPRODUCT(({rng}<>"")*((LEFT({rng},1)<>"0")+ISERROR(-{rng})'
                                                         + (f'+(LEN({rng})<>{dg})' if dg else "") + '))=0'})
        width = len(t["columns"])
        ws.freeze_panes = ws.cell(row=FIRST, column=t.get("freeze_cols", 1) + 1)
        pr = t.get("print_rows")
        if pr:
            n_print = len(sample) + t.get("print_spare", 10) if pr == "used" else int(pr)
            cols_ = t["columns"]
            if t.get("print_last_col"):          # print only the key columns (they come first by design)
                vis = next(j for j, c in enumerate(cols_, 1) if c["name"] == t["print_last_col"])
            else:
                vis = max(j for j, c in enumerate(cols_, 1) if not c.get("hidden"))
            ws.print_area = f"A1:{get_column_letter(vis)}{min(last, FIRST + max(n_print, 1) - 1)}"
            width_units = sum(c.get("width", 16) for c in cols_[:vis] if not c.get("hidden"))
            # fit to the page width only while the text stays readable (~8pt): landscape A4 holds ~150 width units
            # at 75%; a wider sheet prints at "print_scale" (default 75) across pages, header row repeated
            fit = t.get("print_fit_width", width_units <= 150)
            ws.page_setup.orientation = t.get("print_orientation", "landscape")
            if fit:
                ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
                ws.sheet_properties.pageSetUpPr.fitToPage = True
            else:
                ws.sheet_properties.pageSetUpPr.fitToPage = False
                ws.page_setup.scale = t.get("print_scale", 75)
                ws.print_title_cols = "A:B"
        ws.auto_filter.ref = f"A3:{get_column_letter(width)}{last}"
        ws.print_title_rows = "3:3"
        for hl in t.get("highlight", []):
            f = self.tr(hl["when"], t["key"], FIRST)[1:]
            f = re.sub(r"(?<![$A-Z])([A-Z]{1,3})(%d)\b" % FIRST, r"$\1\2", f)   # columns fixed, row relative
            ws.conditional_formatting.add(f"A{FIRST}:{get_column_letter(width)}{last}",
                                          FormulaRule(formula=[f'AND(${key_col}{FIRST}<>"",{f})'],
                                                      fill=PatternFill("solid", fgColor=hl.get("fill", "FDE2E1"))))
        self.name(f"QA_Records_{t['key']}", f"{X.qs(ws.title)}!$A${FIRST}:${get_column_letter(width)}${last}")
        ws.protection.sheet = True
        ws.protection.autoFilter = False      # filter / sort stay allowed on the protected sheet
        ws.protection.sort = False
        ws.protection.formatColumns = False

    def build_dashboard(self):
        d = self.spec.get("dashboard", {})
        ws = self.sheet(d.get("sheet", "לוח"))
        ws.column_dimensions["A"].width = 42
        ws.column_dimensions["B"].width = 4
        ws.column_dimensions["C"].width = 26
        ws.cell(row=1, column=1, value=self.spec.get("title", "מעקב")).font = X.TITLE_FONT
        ws.cell(row=2, column=1, value=self.spec.get("subtitle", "")).font = X.SUB_FONT
        bad = "✖ יש בעיה: לא לשלוח תזכורות לפני שמתקנים"
        ws.cell(row=3, column=1, value="בדיקות תקינות").font = X.TOTAL_FONT
        c = ws.cell(row=3, column=3, value=f'=IFERROR(IF(QA_AllChecks,"✔ הכל תקין","{bad}"),"{bad}")')
        c.font = Font(name=X.FONT, bold=True, size=14)
        # which check fails, in words, right under the status (the owner should not have to open a hidden sheet)
        c4 = ws.cell(row=4, column=1, value='=IF(IFERROR(QA_AllChecks,FALSE),"",IFERROR("מה לבדוק: "&INDEX('
                                             'QA_CheckLabels,MATCH(FALSE,QA_Checks,0)),"מה לבדוק: בדיקה עם שגיאה"))')
        c4.font = Font(name=X.FONT, size=11, color="C00000")
        ws.merge_cells(start_row=4, start_column=1, end_row=4, end_column=3)
        ws.conditional_formatting.add("C3", FormulaRule(formula=["IFERROR(QA_AllChecks,FALSE)"],
                                                        font=Font(color="006100", bold=True)))
        ws.conditional_formatting.add("C3", FormulaRule(formula=["NOT(IFERROR(QA_AllChecks,FALSE))"],
                                                        font=Font(color="C00000", bold=True)))
        r = 5
        for k in d.get("kpis", []):
            if "section" in k:
                self.b.section(ws, r, k["section"], 3)
                r += 1
                continue
            ws.cell(row=r, column=1, value=k["label"]).font = Font(name=X.FONT, size=12)
            c = ws.cell(row=r, column=3, value=self.tr(k["formula"]))
            fmt = k.get("format", "money")
            c.number_format = X.FORMATS.get(fmt, TYPE_FMT.get(fmt, "General"))
            c.font = X.KPI_FONT
            c.alignment = Alignment(horizontal="center")
            if k.get("name"):
                self.name(k["name"], f"{X.qs(ws.title)}!$C${r}")
            r += 1
        top = d.get("top")
        if top:
            r += 1
            self.b.section(ws, r, top.get("title", f"{top.get('n', 10)} היתרות הגדולות"), 3)
            r += 1
            rk = self.tr("{" + top["rank"] + "}")
            r0 = r
            for i in range(top.get("n", 10)):
                k = f"(ROW()-ROW($A${r0})+1)"
                self.row_expr = f"MATCH({k},{rk},0)"
                for j, fd in enumerate(top["fields"][:2]):
                    body = self.tr(fd["formula"])[1:]
                    cell = ws.cell(row=r, column=1 if j == 0 else 3,
                                   value=f'=IF(COUNTIF({rk},{k})=0,"",{body})')
                    if fd.get("link"):
                        cell.font = Font(name=X.FONT, color="0563C1", underline="single", size=12)
                    else:
                        cell.font = Font(name=X.FONT, size=12)
                    fmt = fd.get("format", "text")
                    cell.number_format = "@" if fmt == "text" else X.FORMATS.get(fmt, TYPE_FMT.get(fmt, "General"))
                r += 1
            self.row_expr = None
        r += 1
        for line in self.spec.get("howto", []):
            c = ws.cell(row=r, column=1, value=line)
            c.font = Font(name=X.FONT, size=11)
            c.alignment = Alignment(wrap_text=True, vertical="top")
            ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=3)
            ws.row_dimensions[r].height = 15 * (1 + len(line) // 70)
            r += 1
        ws.print_area = f"A1:C{r - 1}"
        self.fit_page(ws, portrait=True, one_page=True)
        ws.protection.sheet = True
        self.ws_dash = ws

    def build_card(self):
        cd = self.spec.get("card")
        if not cd:
            return
        ws = self.sheet(cd.get("sheet", "כרטיס"))
        ws.column_dimensions["A"].width = 34
        ws.column_dimensions["C"].width = 40
        ws.cell(row=1, column=1, value=cd.get("title", "כרטיס")).font = X.TITLE_FONT
        ws.cell(row=2, column=1, value="בוחרים מהרשימה בתא הצהוב, והפרטים מתמלאים").font = X.SUB_FONT
        ws.cell(row=4, column=1, value=cd["label"]).font = X.TOTAL_FONT
        sel = ws.cell(row=4, column=3, value=cd.get("default"))
        self.input_cell(sel, "@")
        self.validate(ws, "list", ["C4"], {"list": cd["list"]})
        r = 6
        lst = self.tr("{" + cd["list"] + "}")
        for f in cd["fields"]:
            ws.cell(row=r, column=1, value=f["label"]).font = X.CALC_FONT
            fmt = f.get("format", "money")
            # nothing selected / not in the list: an empty cell, never #N/A (an empty starter file opens here clean)
            c = ws.cell(row=r, column=3, value=f'=IF(COUNTIF({lst},$C$4)=0,{chr(34) * 2 if fmt == "text" else 0},'
                                               f'{self.tr(f["formula"])[1:]})')
            c.number_format = "@" if fmt == "text" else X.FORMATS.get(fmt, TYPE_FMT.get(fmt, "General"))
            c.font = X.TOTAL_FONT
            if f.get("name"):
                self.name(f["name"], f"{X.qs(ws.title)}!$C${r}")
            r += 1
        hist = cd.get("history")
        if hist:
            r += 1
            self.b.section(ws, r, hist.get("title", "היסטוריה"), 3)
            r += 1
            kr = self.tr("{" + hist["key"] + "}")
            r0 = r
            for i in range(hist.get("rows", 12)):
                key = f'{self.tr(hist["match"])[1:]}&"#"&(ROW()-ROW($A${r0})+1)'
                self.row_expr = f"MATCH({key},{kr},0)"
                for j, fd in enumerate(hist["fields"][:2]):
                    fmt = fd.get("format", "text")
                    cell = ws.cell(row=r, column=1 if j == 0 else 3,
                                   value=f'=IF(COUNTIF({lst},$C$4)=0,{chr(34) * 2 if fmt == "text" else 0},'
                                         f'IF(COUNTIF({kr},{key})=0,{chr(34) * 2 if fmt == "text" else 0},'
                                         f'{self.tr(fd["formula"])[1:]}))')
                    cell.number_format = "@" if fmt == "text" else TYPE_FMT.get(fmt, X.FORMATS.get(fmt, "General"))
                    cell.font = X.CALC_FONT
                r += 1
            self.row_expr = None
        ws.print_area = f"A1:C{r - 1}"
        self.fit_page(ws, portrait=True, one_page=True)
        ws.protection.sheet = True

    def build_checks(self):
        ws = self.sheet("בדיקות")
        ws.column_dimensions["A"].width = 80
        ws.cell(row=1, column=1, value="בדיקות תקינות: כל שורה חייבת להיות TRUE").font = X.TITLE_FONT
        r = FIRST
        first = r
        extra = list(self.checks_extra)
        for chk in self.spec.get("checks", []) + extra:
            ws.cell(row=r, column=1, value=chk["label"]).font = X.CALC_FONT
            c = ws.cell(row=r, column=3, value=self.tr(chk["formula"]))
            c.font = X.TOTAL_FONT
            r += 1
        if r == first:
            X.die("at least one check is required")
        self.wb.defined_names["QA_Checks"] = DefinedName("QA_Checks", attr_text=f"{X.qs(ws.title)}!$C${first}:$C${r - 1}")
        self.wb.defined_names["QA_CheckLabels"] = DefinedName("QA_CheckLabels",
                                                              attr_text=f"{X.qs(ws.title)}!$A${first}:$A${r - 1}")
        ws.cell(row=r + 1, column=1, value="כל הבדיקות עברו").font = X.TOTAL_FONT
        ws.cell(row=r + 1, column=3, value=f"=AND($C${first}:$C${r - 1})")
        self.wb.defined_names["QA_AllChecks"] = DefinedName("QA_AllChecks", attr_text=f"{X.qs(ws.title)}!$C${r + 1}")
        ws.protection.sheet = True
        if self.spec.get("audience") == "personal":
            ws.sheet_state = "hidden"

    def build(self, out):
        self.build_settings()
        self.build_lists()
        self.plan_tables()
        for t in self.spec["tables"]:
            self.build_table(t)
        self.build_dashboard()
        self.build_card()
        self.build_checks()
        for ws in self.wb.worksheets:
            for row in ws.iter_rows():
                for c in row:
                    if isinstance(c.value, str):
                        a = c.alignment
                        c.alignment = Alignment(horizontal=a.horizontal, vertical=a.vertical, wrap_text=a.wrap_text,
                                                readingOrder=2)
        order = [self.ws_dash.title] + [t["sheet"] for t in self.spec["tables"]] + \
                ([self.spec["card"].get("sheet", "כרטיס")] if self.spec.get("card") else []) + \
                [self.ws_settings.title] + ([self.ws_lists.title] if self.spec.get("lists") else []) + ["בדיקות"]
        self.wb._sheets.sort(key=lambda w: order.index(w.title))
        self.wb.active = 0
        self.wb.calculation.fullCalcOnLoad = True
        if self.starter:          # qa_xlsx.py: an empty dropdown source is expected here (WARN, not FAIL)
            self.wb.defined_names["QA_Starter"] = DefinedName("QA_Starter", attr_text=f"{X.qs(self.ws_dash.title)}!$A$1")
        self.wb.save(out)
        print(f"Wrote {out}: {len(self.wb.sheetnames)} sheets ({', '.join(self.wb.sheetnames)}), "
              f"{len(self.tables)} record tables")
        print("NEXT: python3 qa_xlsx.py", out, "out_dir --finalize final.xlsx  (0 FAIL; deliver final.xlsx)")
