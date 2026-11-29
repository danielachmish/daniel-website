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
Defined names "QA_Records_<table>" mark the record sheets for qa_xlsx.py.
"""
import datetime
import re

from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Font, PatternFill, Protection
from openpyxl.utils import get_column_letter
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.worksheet.datavalidation import DataValidation

import xlsx_build as X

TYPE_FMT = {"text": "@", "phone": "@", "date": "dd/mm/yyyy", "money": '₪#,##0;[Red]-₪#,##0;""',
            "money2": '₪#,##0.00;[Red]-₪#,##0.00;""', "int": '#,##0;[Red]-#,##0;""', "num": '#,##0.00;[Red]-#,##0.00;""',
            "month": 'mm/yyyy;-0;""', "pct": '0.0#%'}
FIRST = 4                      # first data row (title row 1, hint row 2, header row 3)


class Records:
    def __init__(self, spec):
        self.spec = spec
        self.b = X.Builder.__new__(X.Builder)          # reuse styles/helpers only
        self.wb = X.Workbook()
        self.wb.remove(self.wb.active)
        self.tables = {}           # key -> {"sheet", "cols": {name: (letter, col)}, "rows": n, "spec"}
        self.names = set()
        self.checks_extra = []

    # ---------- helpers ----------
    def rng(self, key, col, absolute=True):
        t = self.tables[key]
        L = t["cols"][col][0]
        return f"{X.qs(t['sheet'])}!${L}${FIRST}:${L}${FIRST + t['rows'] - 1}"

    def tr(self, f, key=None, r=None):
        def one(m):
            a, b, mod = m.group(1), m.group(2), m.group(3)
            if b:                                       # {Table.Col}
                if a not in self.tables or b not in self.tables[a]["cols"]:
                    X.die(f"unknown column {{{a}.{b}}}")
                return self.rng(a, b)
            if key is None:
                if a == "Sel":
                    return "$C$4"
                X.die(f"{{{a}}} needs a table row (use {{Table.Col}} outside a table)")
            if a not in self.tables[key]["cols"]:
                X.die(f"unknown column {{{a}}} in table {key}")
            L = self.tables[key]["cols"][a][0]
            if mod == ":upto":
                return f"${L}${FIRST}:{L}{r}"
            return f"{L}{r}"
        out = re.sub(r"\{([A-Za-z_]\w*)(?:\.([A-Za-z_]\w*))?(:upto)?\}", one, f)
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
            dv = DataValidation(type="textLength", operator="between", formula1="9", formula2="10", allow_blank=True,
                                showErrorMessage=True, errorTitle="מספר טלפון",
                                error="9–10 ספרות, מתחיל ב-0, בלי מקפים (נשמר כטקסט כדי שה-0 יישאר)")
        elif typ == "date":
            dv = DataValidation(type="date", operator="greaterThan", formula1="36526", allow_blank=True,
                                showErrorMessage=True, errorTitle="תאריך", error="תאריך (למשל 01/09/2026)")
        elif typ == "text":
            dv = DataValidation(type="textLength", operator="lessThanOrEqual", formula1="200", allow_blank=True)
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
            v = it["value"]
            fmt = it.get("format", "num")
            if fmt == "date" and isinstance(v, str):
                v = datetime.date.fromisoformat(v)
            c = ws.cell(row=r, column=3, value=v)
            self.input_cell(c, X.FORMATS.get(fmt, TYPE_FMT.get(fmt, "General")) if fmt != "text" else "@")
            self.validate(ws, {"date": "date", "text": "text", "int": "int"}.get(fmt, "money" if fmt.startswith(
                "money") else "num"), [c.coordinate], dict(it, min=it.get("min", 0), max=it.get("max", 10 ** 9)))
            if it.get("note"):
                ws.cell(row=r, column=4, value=it["note"]).font = X.NOTE_FONT
            self.name(it["name"], f"{X.qs(ws.title)}!$C${r}")
            r += 1
        self.ws_settings = ws

    def plan_tables(self):
        for t in self.spec["tables"]:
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
        ws.cell(row=2, column=1, value=t.get("hint", "שורה לכל רשומה. תאים צהובים = מקלידים; עמודות אפורות מחושבות. "
                                                    "סינון ומיון: החצים בכותרת")).font = X.SUB_FONT
        sample = t.get("sample", [])
        entry_names = [c["name"] for c in t["columns"] if c["type"] not in ("formula", "link")]
        for j, c in enumerate(t["columns"], 1):
            L = get_column_letter(j)
            ws.column_dimensions[L].width = c.get("width", 16)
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
        width = len(t["columns"])
        ws.freeze_panes = ws.cell(row=FIRST, column=2)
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
        r += 1
        for line in self.spec.get("howto", []):
            c = ws.cell(row=r, column=1, value=line)
            c.font = Font(name=X.FONT, size=11)
            c.alignment = Alignment(wrap_text=True, vertical="top")
            ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=3)
            ws.row_dimensions[r].height = 15 * (1 + len(line) // 70)
            r += 1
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
        for f in cd["fields"]:
            ws.cell(row=r, column=1, value=f["label"]).font = X.CALC_FONT
            c = ws.cell(row=r, column=3, value=self.tr(f["formula"]))
            fmt = f.get("format", "money")
            c.number_format = X.FORMATS.get(fmt, TYPE_FMT.get(fmt, "General"))
            c.font = X.TOTAL_FONT
            r += 1
        ws.protection.sheet = True

    def build_checks(self):
        ws = self.sheet("בדיקות")
        ws.column_dimensions["A"].width = 80
        ws.cell(row=1, column=1, value="בדיקות תקינות: כל שורה חייבת להיות TRUE").font = X.TITLE_FONT
        r = FIRST
        first = r
        for chk in self.spec.get("checks", []):
            ws.cell(row=r, column=1, value=chk["label"]).font = X.CALC_FONT
            c = ws.cell(row=r, column=3, value=self.tr(chk["formula"]))
            c.font = X.TOTAL_FONT
            r += 1
        if r == first:
            X.die("at least one check is required")
        self.wb.defined_names["QA_Checks"] = DefinedName("QA_Checks", attr_text=f"{X.qs(ws.title)}!$C${first}:$C${r - 1}")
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
        self.wb.save(out)
        print(f"Wrote {out}: {len(self.wb.sheetnames)} sheets ({', '.join(self.wb.sheetnames)}), "
              f"{len(self.tables)} record tables")
        print("NEXT: python3 qa_xlsx.py", out, "out_dir --finalize final.xlsx  (0 FAIL; deliver final.xlsx)")
