# /// script
# requires-python = ">=3.9"
# dependencies = ["openpyxl>=3.1"]
# ///
"""엑셀(.xlsx) 도구 — 서식·차트가 있는 표 만들기, 읽기, 서식 유지 수정, 수식 점검.

  read   <파일.xlsx|csv> [--sheet 이름] [--rows 60]      내용 보기(수식과 마지막 계산값 함께)
  create <설계.json> <출력.xlsx>                         시트·서식·수식·차트·조건부 색
  edit   <원본.xlsx> <바꿀내용.json> <출력.xlsx>          셀 값·수식 바꾸기, 줄 추가, 시트 추가
  check  <파일.xlsx>                                     수식 오류·빈 칸 참조·범위 밖 참조 찾기
원본은 바꾸지 않습니다. 이미 있는 출력 파일은 덮어쓰지 않습니다(이 도구가 방금 만든 결과를 고쳐 다시 만들 때만 빼고).
"""
import csv
import json
import os
import re
import sys
import time
import zipfile

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
try:
    import openpyxl
    from openpyxl.chart import BarChart, LineChart, PieChart, ScatterChart, Reference, Series
    from openpyxl.formatting.rule import ColorScaleRule, CellIsRule, DataBarRule
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter, column_index_from_string, range_boundaries
    from openpyxl.utils.cell import coordinate_from_string
except ImportError:
    sys.exit("오류: openpyxl이 없습니다. 승인을 받아 run text=`python -m pip install openpyxl` 를 실행하세요.")

FONT = "Malgun Gothic"
HEADER_FILL = PatternFill("solid", fgColor="1F4E79")
THIN = Side(style="thin", color="BFBFBF")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
INPUT_FONT = Font(name=FONT, color="0000FF")  # 사람이 넣는 숫자는 파란 글씨(재무 모델 관례)
ERRORS = ("#REF!", "#DIV/0!", "#VALUE!", "#NAME?", "#N/A", "#NUM!", "#NULL!")


def fail(msg):
    sys.exit("오류: " + msg)


def need_file(p):
    if not os.path.isfile(p):
        fail("파일이 없습니다: " + p)
    return p


# 이 도구가 만든 결과라는 표시(파일 정보 안에만 남음). 고쳐서 다시 만들 때 덮어써도 되는지 가립니다.
STAMP = re.compile(r"ppada-xlsx-tool:(\d+)")
AT = []  # 지금 처리하는 자리(시트 이름, 설계의 칸 이름). 예상 못한 오류가 나면 어디인지 알려 줍니다.


def made_just_now(p):
    """이 도구가 30분 안에 저장한 뒤 아무도 바꾸지 않은 파일인지."""
    try:
        with zipfile.ZipFile(p) as z:
            m = STAMP.search(z.read("docProps/core.xml").decode("utf-8", "replace"))
        saved = int(m.group(1)) if m else 0
        return abs(os.path.getmtime(p) - saved) <= 15 and time.time() - saved <= 1800
    except (OSError, KeyError, zipfile.BadZipFile):
        return False


def save(wb, out):
    wb.properties.identifier = "ppada-xlsx-tool:%d" % int(time.time())
    wb.save(out)


def new_file(p):
    if os.path.exists(p) and not made_just_now(p):
        fail("이미 있는 파일은 덮어쓰지 않습니다: " + p)
    os.makedirs(os.path.dirname(os.path.abspath(p)), exist_ok=True)
    return p


def load_json(p):
    with open(need_file(p), encoding="utf-8-sig") as f:
        try:
            return json.load(f)
        except json.JSONDecodeError as e:
            fail("JSON 형식이 틀렸습니다(%d줄 %d칸): %s" % (e.lineno, e.colno, e.msg))


def cell_value(v):
    if isinstance(v, str):
        s = v.strip()
        if s.startswith("="):
            return s
        if s.startswith("'"):
            return s[1:]  # 글자로 강제(전화번호 등)
    return v


# ---------- 만들기 ----------
def listed(value):
    """하나, 쉼표로 이은 글, 목록을 모두 목록으로."""
    if value is None or value is False:
        return []
    items = value if isinstance(value, (list, tuple)) else [value]
    return [part.strip() if isinstance(part, str) else part for item in items
            for part in (item.split(",") if isinstance(item, str) else [item]) if str(part).strip()]


def cells_of(ws, ref):
    """'B2', 'B2:C9', 'B:B'의 칸을 하나씩."""
    found = ws[ref.replace("$", "").upper()]
    if hasattr(found, "coordinate"):
        return [found]
    return [cell for line in found for cell in (line if isinstance(line, (list, tuple)) else [line])]


def format_target(ws, key, col0, row0, width, first, last):
    """숫자 서식을 줄 칸들: 열(B), 열 범위(B:D), 칸(B2), 칸 범위(B2:B9), 첫 줄의 열 이름(매출(원))."""
    text = str(key).strip()
    for c in range(width):  # 열 이름이 먼저입니다("A" 같은 이름의 열이 있으면 그 열)
        if str(ws.cell(row=row0, column=col0 + c).value or "").strip() == text:
            return [ws.cell(row=r, column=col0 + c) for r in range(first, last)]
    m = re.fullmatch(r"\$?([A-Za-z]{1,3})(?::\$?([A-Za-z]{1,3}))?", text)
    if m:
        a, b = sorted((column_index_from_string(m.group(1).upper()), column_index_from_string((m.group(2) or m.group(1)).upper())))
        return [ws.cell(row=r, column=c) for c in range(a, b + 1) for r in range(first, last)]
    if re.fullmatch(r"\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?", text):
        return cells_of(ws, text)
    fail("시트 '%s'의 number_formats에 모르는 열이 있습니다: %s (쓸 수 있는 것: B, B:D, B2:B9, 첫 줄의 열 이름)" % (ws.title, text))


def fill_sheet(ws, spec):
    AT[:] = [ws.title, "rows"]
    rows = spec.get("rows") or []
    start = spec.get("start", "A1")
    col0, row0 = coordinate_from_string(start)
    col0 = column_index_from_string(col0)
    for r, row in enumerate(rows):
        for c, v in enumerate(row):
            cell = ws.cell(row=row0 + r, column=col0 + c, value=cell_value(v))
            cell.font = Font(name=FONT)
    n_rows = len(rows)
    width = max((len(r) for r in rows), default=0)
    header = spec.get("header", True) and n_rows > 0
    if header:
        for c in range(width):
            cell = ws.cell(row=row0, column=col0 + c)
            cell.font = Font(name=FONT, bold=True, color="FFFFFF")
            cell.fill = HEADER_FILL
            cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    if spec.get("borders", True) and n_rows:
        for r in range(n_rows):
            for c in range(width):
                ws.cell(row=row0 + r, column=col0 + c).border = BORDER
    # 숫자 서식: {"B": "#,##0", "C": "0.0%", "D": "yyyy-mm-dd"}
    AT[:] = [ws.title, "number_formats"]
    for key, fmt in (spec.get("number_formats") or {}).items():
        for cell in format_target(ws, key, col0, row0, width, row0 + (1 if header else 0), row0 + n_rows):
            cell.number_format = str(fmt)
    # 입력값(사람이 넣은 숫자) 파란 글씨: {"input_cells": "B2:B10"}
    AT[:] = [ws.title, "input_cells"]
    for ref in listed(spec.get("input_cells")):
        for cell in cells_of(ws, str(ref)):
            cell.font = INPUT_FONT
    AT[:] = [ws.title, "bold_rows"]
    for addr in listed(spec.get("bold_rows")):
        for c in range(width):
            ws.cell(row=int(addr), column=col0 + c).font = Font(name=FONT, bold=True)
    # 열 너비: 직접 주거나 자동
    AT[:] = [ws.title, "col_widths"]
    widths = spec.get("col_widths") or {}
    if isinstance(widths, (list, tuple)):
        widths = {get_column_letter(col0 + i): w for i, w in enumerate(widths)}
    for c in range(width):
        letter = get_column_letter(col0 + c)
        if letter in widths:
            ws.column_dimensions[letter].width = widths[letter]
            continue
        longest = 0
        for r in range(n_rows):
            v = ws.cell(row=row0 + r, column=col0 + c).value
            if v is None or (isinstance(v, str) and v.startswith("=")):
                continue
            s = str(v)
            longest = max(longest, sum(2 if ord(ch) > 0x2E80 else 1 for ch in s))
        ws.column_dimensions[letter].width = min(max(8, longest + 2), 60)
    if spec.get("freeze", header):
        ws.freeze_panes = spec["freeze"] if isinstance(spec.get("freeze"), str) else ws.cell(row=row0 + 1, column=col0).coordinate
    if spec.get("filter") and n_rows:
        ws.auto_filter.ref = "%s:%s" % (ws.cell(row=row0, column=col0).coordinate,
                                        ws.cell(row=row0 + n_rows - 1, column=col0 + width - 1).coordinate)
    AT[:] = [ws.title, "merge"]
    for m in listed(spec.get("merge")):
        ws.merge_cells(m)
    AT[:] = [ws.title, "conditional"]
    for rule in spec.get("conditional") or []:
        add_conditional(ws, rule)
    AT[:] = [ws.title, "charts"]
    for chart in spec.get("charts") or []:
        add_chart(ws, chart)
    del AT[:]
    return n_rows


def add_conditional(ws, rule):
    rng, kind = rule.get("range"), rule.get("type", "color_scale")
    if not rng:
        fail("conditional 에는 range 가 필요합니다.")
    if kind == "color_scale":
        ws.conditional_formatting.add(rng, ColorScaleRule(start_type="min", start_color="F8696B", mid_type="percentile",
                                                          mid_value=50, mid_color="FFEB84", end_type="max", end_color="63BE7B"))
    elif kind == "data_bar":
        ws.conditional_formatting.add(rng, DataBarRule(start_type="min", end_type="max", color="5B9BD5"))
    elif kind in ("greater", "less", "equal"):
        op = {"greater": "greaterThan", "less": "lessThan", "equal": "equal"}[kind]
        color = rule.get("color", "FFC7CE")
        ws.conditional_formatting.add(rng, CellIsRule(operator=op, formula=[str(rule.get("value", 0))],
                                                      fill=PatternFill("solid", fgColor=color)))
    else:
        fail("conditional type 은 color_scale, data_bar, greater, less, equal 중 하나입니다.")


def add_chart(ws, spec):
    kind = spec.get("type", "bar")
    data, cats = spec.get("data"), spec.get("categories")
    if not data:
        fail('차트에는 "data" 범위가 필요합니다(제목 칸 포함, 예: "B1:C13").')
    makers = {"bar": BarChart, "column": BarChart, "line": LineChart, "pie": PieChart, "scatter": ScatterChart}
    if kind not in makers:
        fail("차트 type 은 bar, column, line, pie, scatter 중 하나입니다.")
    chart = makers[kind]()
    if kind == "bar":
        chart.type = "bar"
    elif kind == "column":
        chart.type = "col"
    chart.title = spec.get("title")
    chart.height, chart.width = spec.get("height", 8), spec.get("width", 16)
    min_col, min_row, max_col, max_row = range_boundaries(data)
    if kind == "scatter":
        xmin, xrow, _, xmax_row = range_boundaries(cats)
        xs = Reference(ws, min_col=xmin, min_row=xrow + 1, max_row=xmax_row)
        for col in range(min_col, max_col + 1):
            ys = Reference(ws, min_col=col, min_row=min_row, max_row=max_row)
            chart.series.append(Series(ys, xs, title_from_data=True))
    else:
        chart.add_data(Reference(ws, min_col=min_col, min_row=min_row, max_col=max_col, max_row=max_row), titles_from_data=True)
        if cats:
            cmin, crow, cmax, cmax_row = range_boundaries(cats)
            chart.set_categories(Reference(ws, min_col=cmin, min_row=crow, max_col=cmax, max_row=cmax_row))
    if kind != "pie":
        if spec.get("x_title"):
            chart.x_axis.title = spec["x_title"]
        if spec.get("y_title"):
            chart.y_axis.title = spec["y_title"]
        # 최신 openpyxl은 축을 숨김으로 둡니다 → 보이게
        try:
            chart.x_axis.delete = False
            chart.y_axis.delete = False
        except AttributeError:
            pass
    ws.add_chart(chart, spec.get("anchor", "H2"))


def cmd_create(args):
    if len(args) != 2:
        fail("create <설계.json> <출력.xlsx> 형식으로 주세요.")
    spec = load_json(args[0])
    out = new_file(args[1])
    sheets = spec.get("sheets") if isinstance(spec, dict) else None
    if not sheets:
        fail('설계에 "sheets": [ {"name": "...", "rows": [[...]]} ] 가 필요합니다.')
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    report = []
    for s in sheets:
        ws = wb.create_sheet(str(s.get("name", "시트%d" % (len(wb.sheetnames) + 1)))[:31])
        n = fill_sheet(ws, s)
        report.append("%s(%d줄, 차트 %d개)" % (ws.title, n, len(s.get("charts") or [])))
    save(wb, out)
    print("저장: %s · %s" % (os.path.abspath(out), ", ".join(report)))
    problems = check_workbook(out)
    if problems:
        print("수식 점검에서 확인할 것:\n" + "\n".join("- " + p for p in problems[:20]))
    else:
        print("수식 점검: 문제 없음")


# ---------- 읽기 ----------
def cmd_read(args):
    sheet = None
    if "--sheet" in args:
        i = args.index("--sheet"); sheet = args[i + 1]; del args[i:i + 2]
    limit = 60
    if "--rows" in args:
        i = args.index("--rows"); limit = int(args[i + 1]); del args[i:i + 2]
    path = need_file(args[0])
    if path.lower().endswith((".csv", ".tsv")):
        with open(path, encoding="utf-8-sig", newline="") as f:
            rows = list(csv.reader(f, delimiter="\t" if path.lower().endswith(".tsv") else ","))
        print("CSV · %d줄 × %d칸" % (len(rows), max((len(r) for r in rows), default=0)))
        for r in rows[:limit]:
            print(" | ".join(r))
        if len(rows) > limit:
            print("… %d줄 더 있음 (집계는 run 으로 계산하세요)" % (len(rows) - limit))
        return
    wb = openpyxl.load_workbook(path)
    values = openpyxl.load_workbook(path, data_only=True)
    for ws in wb.worksheets:
        if sheet and ws.title != sheet:
            continue
        vs = values[ws.title]
        charts = len(getattr(ws, "_charts", []))
        print("[시트] %s · %s · 차트 %d개" % (ws.title, ws.dimensions, charts))
        shown = 0
        for row in ws.iter_rows():
            cells = []
            for c in row:
                if c.value is None:
                    cells.append("")
                elif isinstance(c.value, str) and c.value.startswith("="):
                    cached = vs[c.coordinate].value
                    cells.append("%s→%s" % (c.value, "(계산값 없음)" if cached is None else cached))
                else:
                    cells.append(str(c.value))
            if any(cells):
                print("%d: %s" % (row[0].row, " | ".join(cells)))
                shown += 1
                if shown >= limit:
                    print("… 더 있음 (--rows 로 늘리기)")
                    break


# ---------- 수정 ----------
def cmd_edit(args):
    if len(args) != 3:
        fail("edit <원본.xlsx> <바꿀내용.json> <출력.xlsx> 형식으로 주세요.")
    src = need_file(args[0])
    ops = load_json(args[1])
    out = new_file(args[2])
    wb = openpyxl.load_workbook(src)
    lost = [ws.title for ws in wb.worksheets if getattr(ws, "_images", [])]
    if lost:
        print("주의: 그림이 있는 시트(%s)는 이 도구로 저장하면 그림이 빠질 수 있습니다. 엑셀이 열려 있으면 excel-live 스킬이 더 안전합니다." % ", ".join(lost))
    if any(getattr(ws, "_charts", []) for ws in wb.worksheets):
        print("참고: 원본 차트는 남지만 색·글꼴 같은 세부 모양이 단순해질 수 있습니다. 결과를 열어 확인하세요.")
    if isinstance(ops, dict):
        ops = [ops]
    changed = 0
    for op in ops:
        if op.get("add_sheet"):
            spec = op["add_sheet"]
            ws = wb.create_sheet(str(spec.get("name", "새 시트"))[:31])
            fill_sheet(ws, spec); changed += 1
            continue
        name = op.get("sheet") or wb.sheetnames[0]
        if name not in wb.sheetnames:
            fail("시트가 없습니다: %s (있는 시트: %s)" % (name, ", ".join(wb.sheetnames)))
        ws = wb[name]
        AT[:] = [name, "set"]
        for addr, v in (op.get("set") or {}).items():
            ws[addr].value = cell_value(v); changed += 1
        for row in op.get("append_rows") or []:
            ws.append([cell_value(v) for v in row]); changed += 1
        AT[:] = [name, "number_formats"]
        for key, fmt in (op.get("number_formats") or {}).items():
            for cell in format_target(ws, key, 1, 1, ws.max_column, 2, ws.max_row + 1):
                cell.number_format = str(fmt)
            changed += 1
        AT[:] = [name, "charts"]
        for chart in op.get("charts") or []:
            add_chart(ws, chart); changed += 1
        for rule in op.get("conditional") or []:
            add_conditional(ws, rule); changed += 1
    del AT[:]
    save(wb, out)
    print("저장: %s · 바꾼 곳 %d개 (원본 서식 유지)" % (os.path.abspath(out), changed))
    problems = check_workbook(out)
    print("수식 점검: 문제 없음" if not problems else "수식 점검에서 확인할 것:\n" + "\n".join("- " + p for p in problems[:20]))


# ---------- 점검 ----------
# 칸 주소. 앞에 시트 이름이 붙으면 함께 읽습니다: 원본!$D$2:$D$91, '내 시트'!A1, 1월:12월!B2. LOG10(…) 같은 함수 이름과 표 이름은 빼고 봅니다.
NAME = r"[A-Za-z0-9_.\uAC00-\uD7A3\u4E00-\u9FFF]"
REF = re.compile(r"(?<![A-Za-z0-9_.$'!:\uAC00-\uD7A3\u4E00-\u9FFF])(?:(?:'((?:[^']|'')+)'|(" + NAME + r"+(?::" + NAME + r"+)?))!)?"
                 r"\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?(?![A-Za-z0-9_.(\[!\uAC00-\uD7A3])")
SHEET = re.compile(r"(?:'((?:[^']|'')+)'|(" + NAME + r"+(?::" + NAME + r"+)?))!")


def check_workbook(path):
    wb = openpyxl.load_workbook(path)
    vals = openpyxl.load_workbook(path, data_only=True)
    problems = []
    names = {str(name).upper() for name in wb.defined_names}  # TAX2026처럼 칸 주소로 보이는 이름
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for c in row:
                v = c.value
                cached = vals[ws.title][c.coordinate].value
                if isinstance(cached, str) and cached in ERRORS:
                    problems.append("%s!%s 계산 결과가 %s" % (ws.title, c.coordinate, cached))
                if not (isinstance(v, str) and v.startswith("=")):
                    continue
                if "#REF!" in v:
                    problems.append("%s!%s 수식에 깨진 참조(#REF!): %s" % (ws.title, c.coordinate, v))
                    continue
                body = re.sub(r'"[^"]*"', "", v)
                body = re.sub(r"[A-Za-z_\uAC00-\uD7A3][\w.]*\[[^\]]*\]+", "", body)  # 표 이름: Table1[매출]
                where = "%s!%s" % (ws.title, c.coordinate)
                for m in SHEET.finditer(body):
                    said = (m.group(1) or "").replace("''", "'") or m.group(2)
                    for target in [said] if said in wb.sheetnames else said.split(":"):
                        if target not in wb.sheetnames:
                            problems.append("%s 없는 시트 '%s'를 참조: %s" % (where, target, v))
                if re.search(r"/\s*0(?![\d.])", body):
                    problems.append("%s 0으로 나눔: %s" % (where, v))
                for m in REF.finditer(body):
                    said = (m.group(1) or "").replace("''", "'") or m.group(2)
                    if said and said not in wb.sheetnames or m.group(0).upper() in names:
                        continue  # 여러 시트를 한꺼번에 가리키는 참조이거나, 위에서 이미 알린 없는 시트
                    at = wb[said] if said else ws
                    c1, r1 = column_index_from_string(m.group(3)), int(m.group(4))
                    if m.group(5):
                        c2, r2 = column_index_from_string(m.group(5)), int(m.group(6))
                        if r2 > at.max_row + 1 or c2 > at.max_column + 1:
                            problems.append("%s 범위 %s 가 데이터 밖까지 감(마지막 줄 %d)" % (where, m.group(0), at.max_row))
                        if at is ws and min(r1, r2) <= c.row <= max(r1, r2) and min(c1, c2) <= c.column <= max(c1, c2):
                            problems.append("%s 자기 자신을 포함한 범위(순환 참조): %s" % (where, v))
                    elif at is ws and (r1, c1) == (c.row, c.column):
                        problems.append("%s 자기 자신을 참조(순환 참조)" % where)
                    elif r1 > at.max_row or c1 > at.max_column or at.cell(row=r1, column=c1).value is None:
                        problems.append("%s 가 빈 칸 %s 을 참조: %s" % (where, m.group(0), v))
    return problems


def cmd_check(args):
    path = need_file(args[0])
    problems = check_workbook(path)
    wb = openpyxl.load_workbook(path, data_only=True)
    no_cache = sum(1 for ws in openpyxl.load_workbook(path).worksheets for row in ws.iter_rows() for c in row
                   if isinstance(c.value, str) and c.value.startswith("=") and wb[ws.title][c.coordinate].value is None)
    if problems:
        print("확인할 것 %d개:" % len(problems))
        for p in problems[:40]:
            print("- " + p)
    else:
        print("수식 점검: 문제 없음")
    if no_cache:
        print("참고: 아직 계산되지 않은 수식 %d개 — 엑셀로 한 번 열거나 office-com.ps1 xlsx-recalc 로 계산하면 결과값까지 확인할 수 있습니다." % no_cache)


def main(argv):
    if not argv:
        fail("동작을 주세요: read, create, edit, check")
    action, args = argv[0], list(argv[1:])
    table = {"read": cmd_read, "create": cmd_create, "edit": cmd_edit, "check": cmd_check}
    if action not in table:
        fail("모르는 동작입니다: " + action)
    if not args:
        fail("파일 경로를 주세요.")
    try:
        table[action](args)
    except Exception as e:  # 파이썬 오류 대신 설계의 어디를 고쳐야 하는지 알려 줍니다
        fail("%s%s: %s" % ("시트 '%s'의 %s를 처리하지 못했습니다. " % tuple(AT) if AT else "", type(e).__name__, str(e)[:300]))


if __name__ == "__main__":
    main(sys.argv[1:])
