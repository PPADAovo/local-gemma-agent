# /// script
# requires-python = ">=3.9"
# dependencies = ["python-pptx>=1.0"]
# ///
"""발표 자료(.pptx) 도구 — 표지·글머리표·두 단·그림·표·차트(편집 가능)·발표자 노트·출처 줄.

  read    <자료.pptx>                                 장별 제목·글·표·차트·노트 보기
  create  <설계.json> <출력.pptx>                      새 발표 자료 (16:9)
  replace <원본.pptx> <출력.pptx> <찾을 글> <바꿀 글>    서식 그대로 글 바꾸기 (모든 장, 노트 포함)
  notes   <원본.pptx> <노트.json> <출력.pptx>           장별 발표자 노트 넣기 {"1": "노트", "3": "..."}
원본은 바꾸지 않습니다. 이미 있는 출력 파일은 덮어쓰지 않습니다(이 도구가 방금 만든 결과를 고쳐 다시 만들 때만 빼고).
"""
import json
import os
import re
import sys
import time
import zipfile

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
try:
    from pptx import Presentation
    from pptx.chart.data import CategoryChartData
    from pptx.dml.color import RGBColor
    from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
    from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
    from pptx.util import Inches, Pt, Emu
except ImportError:
    sys.exit("오류: python-pptx가 없습니다. 승인을 받아 run text=`python -m pip install python-pptx` 를 실행하세요.")

FONT = "Malgun Gothic"
W, H = Inches(13.333), Inches(7.5)
THEMES = {
    "blue":  {"bg": "FFFFFF", "fg": "1A1A1A", "accent": "1F4E79", "muted": "6B7280", "cover_bg": "1F4E79", "cover_fg": "FFFFFF", "series": ["1F4E79", "5B9BD5", "A5A5A5", "ED7D31"]},
    "dark":  {"bg": "1E1E24", "fg": "F2F2F2", "accent": "4FC3F7", "muted": "A0A0A8", "cover_bg": "111116", "cover_fg": "FFFFFF", "series": ["4FC3F7", "FFB74D", "81C784", "E57373"]},
    "green": {"bg": "FFFFFF", "fg": "1A1A1A", "accent": "2E7D32", "muted": "6B7280", "cover_bg": "2E7D32", "cover_fg": "FFFFFF", "series": ["2E7D32", "81C784", "A5A5A5", "F9A825"]},
    "warm":  {"bg": "FFFBF5", "fg": "2B2118", "accent": "C2410C", "muted": "78716C", "cover_bg": "7C2D12", "cover_fg": "FFFFFF", "series": ["C2410C", "F59E0B", "A8A29E", "0F766E"]},
}
CHARTS = {"bar": XL_CHART_TYPE.BAR_CLUSTERED, "column": XL_CHART_TYPE.COLUMN_CLUSTERED, "line": XL_CHART_TYPE.LINE_MARKERS,
          "pie": XL_CHART_TYPE.PIE, "doughnut": XL_CHART_TYPE.DOUGHNUT, "stacked": XL_CHART_TYPE.COLUMN_STACKED, "area": XL_CHART_TYPE.AREA}
MARGIN = Inches(0.6)


AT = []  # 지금 처리하는 자리. 예상 못한 오류가 나면 어디인지 알려 줍니다.


def fail(msg):
    sys.exit("오류: " + msg)


def need_file(p):
    if not os.path.isfile(p):
        fail("파일이 없습니다: " + p)
    return p


# 이 도구가 만든 결과라는 표시(파일 정보 안에만 남음). 고쳐서 다시 만들 때 덮어써도 되는지 가립니다.
STAMP = re.compile(r"ppada-pptx-tool:(\d+)")


def made_just_now(p):
    """이 도구가 30분 안에 저장한 뒤 아무도 바꾸지 않은 파일인지."""
    try:
        with zipfile.ZipFile(p) as z:
            m = STAMP.search(z.read("docProps/core.xml").decode("utf-8", "replace"))
        saved = int(m.group(1)) if m else 0
        return abs(os.path.getmtime(p) - saved) <= 15 and time.time() - saved <= 1800
    except (OSError, KeyError, zipfile.BadZipFile):
        return False


def save(doc, out):
    doc.core_properties.identifier = "ppada-pptx-tool:%d" % int(time.time())
    doc.save(out)


def new_file(p):
    if os.path.exists(p) and not made_just_now(p):
        fail("이미 있는 파일은 덮어쓰지 않습니다: " + p)
    os.makedirs(os.path.dirname(os.path.abspath(p)), exist_ok=True)
    return p


def rgb(hex6):
    return RGBColor.from_string(hex6)


def style_run(run, size, color, bold=False, italic=False):
    run.font.name = FONT
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.italic = italic
    run.font.color.rgb = rgb(color)
    rpr = run._r.get_or_add_rPr()
    for tag in ("a:latin", "a:ea", "a:cs"):
        el = rpr.find("{http://schemas.openxmlformats.org/drawingml/2006/main}" + tag.split(":")[1])
        if el is None:
            el = rpr.makeelement("{http://schemas.openxmlformats.org/drawingml/2006/main}" + tag.split(":")[1], {})
            rpr.append(el)
        el.set("typeface", FONT)


def textbox(slide, x, y, w, h, text, size, color, bold=False, italic=False, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, name=None):
    box = slide.shapes.add_textbox(x, y, w, h)
    if name:
        box.name = name
    tf = box.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = anchor
    tf.margin_left = tf.margin_right = 0
    lines = text if isinstance(text, list) else [text]
    for i, line in enumerate(lines):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = align
        style_run(p.add_run(), size, color, bold, italic)
        p.runs[0].text = str(line)
    return box


def fill_bg(slide, color):
    bg = slide.background.fill
    bg.solid()
    bg.fore_color.rgb = rgb(color)


def strip_period(t):
    t = str(t or "").strip()
    return t[:-1] if t.endswith(".") and not t.endswith("..") else t


def warn_title(title, n, warnings):
    width = sum(2 if ord(c) > 0x2E80 else 1 for c in title)
    if width > 56:
        warnings.append("%d장 제목이 길어 두 줄로 넘어갈 수 있습니다(%s). 줄이고 나머지는 subtitle 로 옮기세요." % (n, title[:20] + "…"))


def add_bullets(slide, x, y, w, h, items, th, base=20):
    flat = []
    if not isinstance(items, (list, tuple)):  # 글 하나로 주면 줄마다 한 항목으로 봅니다
        items = [line for line in str(items or "").split("\n") if line.strip()]
    def walk(lst, level):
        for it in lst:
            if isinstance(it, list):
                walk(it, level + 1)
            else:
                text = str(it)
                lvl = level
                m = re.match(r"^(\s+)[-*]\s*(.*)$", text)
                if m:
                    lvl = level + len(m.group(1)) // 2; text = m.group(2)
                flat.append((min(lvl, 2), text))
    walk(items, 0)
    size = base if len(flat) <= 5 else (base - 2 if len(flat) <= 7 else base - 4)
    box = slide.shapes.add_textbox(x, y, w, h)
    tf = box.text_frame
    tf.word_wrap = True
    for i, (lvl, text) in enumerate(flat):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.level = lvl
        p.space_after = Pt(8)
        bullet = "•" if lvl == 0 else "–"
        r = p.add_run()
        style_run(r, size - 2 * lvl, th["fg"])
        r.text = ("    " * lvl) + bullet + "  " + text
    return len(flat)


def add_table(slide, x, y, w, rows, th):
    n_rows, n_cols = len(rows), max(len(r) for r in rows)
    row_h = Inches(0.42)
    shape = slide.shapes.add_table(n_rows, n_cols, x, y, w, row_h * n_rows)
    table = shape.table
    size = 14 if n_rows <= 8 else 12
    for i, row in enumerate(rows):
        for j in range(n_cols):
            v = row[j] if j < len(row) else ""
            cell = table.cell(i, j)
            cell.text = ""
            p = cell.text_frame.paragraphs[0]
            r = p.add_run()
            is_num = bool(re.match(r"^[-+]?[\d,.]+\s*(%|원|만원|억원|명|개|건|pt)?$", str(v).strip()))
            style_run(r, size, "FFFFFF" if i == 0 else th["fg"], bold=(i == 0))
            r.text = str(v)
            p.alignment = PP_ALIGN.RIGHT if (is_num and i > 0) else PP_ALIGN.LEFT
            cell.fill.solid()
            cell.fill.fore_color.rgb = rgb(th["accent"] if i == 0 else (th["bg"] if i % 2 else "F2F4F7" if th["bg"] == "FFFFFF" else th["bg"]))
    return shape


def chart_number(v, name):
    """차트 값. "1,200"이나 "18%"처럼 글자로 준 숫자도 받습니다."""
    if v is None or isinstance(v, (int, float)):
        return v
    m = re.fullmatch(r"\s*([-+]?[\d,]*\.?\d+)\s*(%?)\s*", str(v))
    if not m:
        fail("차트 계열 '%s'의 값은 숫자여야 합니다: %s" % (name, v))
    return float(m.group(1).replace(",", "")) / (100 if m.group(2) else 1)


def add_chart(slide, x, y, w, h, spec, th):
    kind = spec.get("type", "column")
    if kind not in CHARTS:
        fail("차트 type 은 %s 중 하나입니다." % ", ".join(CHARTS))
    cats = spec.get("categories") or []
    series = spec.get("series") or []
    if not cats or not series:
        fail('차트에는 "categories": [...] 와 "series": [{"name": "...", "values": [...]}] 가 필요합니다.')
    data = CategoryChartData()
    data.categories = cats
    for s in series:
        vals = [chart_number(v, s.get("name")) for v in s.get("values") or []]
        if len(vals) != len(cats):
            fail("차트 계열 '%s'의 값 개수(%d)가 항목 수(%d)와 다릅니다." % (s.get("name"), len(vals), len(cats)))
        data.add_series(s.get("name", ""), vals, number_format=spec.get("number_format", "#,##0"))
    gframe = slide.shapes.add_chart(CHARTS[kind], x, y, w, h, data)
    chart = gframe.chart
    chart.font.name = FONT
    chart.font.size = Pt(12)
    chart.font.color.rgb = rgb(th["fg"])
    multi = len(series) > 1 or kind in ("pie", "doughnut")
    chart.has_legend = multi
    if multi:
        chart.legend.position = XL_LEGEND_POSITION.BOTTOM
        chart.legend.include_in_layout = False
    if spec.get("title"):
        chart.has_title = True
        chart.chart_title.text_frame.text = spec["title"]
        for r in chart.chart_title.text_frame.paragraphs[0].runs:
            style_run(r, 14, th["fg"], bold=True)
    else:
        chart.has_title = False
    plot = chart.plots[0]
    if spec.get("labels", True):
        plot.has_data_labels = True
        plot.data_labels.font.size = Pt(11)
        plot.data_labels.number_format = spec.get("number_format", "#,##0")
        plot.data_labels.number_format_is_linked = False
    if kind in ("pie", "doughnut"):
        for i, point in enumerate(plot.series[0].points):
            point.format.fill.solid()
            point.format.fill.fore_color.rgb = rgb(th["series"][i % len(th["series"])])
    else:
        for i, s in enumerate(plot.series):
            fmt = s.format
            if kind == "line":
                fmt.line.color.rgb = rgb(th["series"][i % len(th["series"])])
            else:
                fmt.fill.solid()
                fmt.fill.fore_color.rgb = rgb(th["series"][i % len(th["series"])])
        try:
            chart.value_axis.has_major_gridlines = True
            chart.value_axis.major_gridlines.format.line.color.rgb = rgb("D9D9D9")
            chart.value_axis.tick_labels.font.size = Pt(11)
            chart.category_axis.tick_labels.font.size = Pt(11)
        except Exception:
            pass
    return gframe


def set_notes(slide, notes):
    if not notes:
        return
    if isinstance(notes, dict):
        parts = []
        if notes.get("notes"):
            parts.append("Notes")
            parts += ["- " + n for n in (notes["notes"] if isinstance(notes["notes"], list) else [notes["notes"]])]
        if notes.get("sources"):
            if parts:
                parts += ["", ""]
            parts.append("Sources")
            parts += ["- " + n for n in (notes["sources"] if isinstance(notes["sources"], list) else [notes["sources"]])]
        text = "\n".join(parts)
    else:
        text = str(notes)
    slide.notes_slide.notes_text_frame.text = text


def body_slide(prs, spec, th, n, total, warnings):
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    fill_bg(slide, th["bg"])
    title = strip_period(spec.get("title", ""))
    warn_title(title, n, warnings)
    textbox(slide, MARGIN, Inches(0.45), W - 2 * MARGIN, Inches(0.8), title, 28, th["fg"], bold=True, name="Title")
    top = Inches(1.25)
    if spec.get("subtitle"):
        textbox(slide, MARGIN, Inches(1.2), W - 2 * MARGIN, Inches(0.5), strip_period(spec["subtitle"]), 16, th["muted"], name="Subtitle")
        top = Inches(1.85)
    bar = slide.shapes.add_shape(1, MARGIN, Inches(1.18) if not spec.get("subtitle") else Inches(1.75), Inches(0.9), Emu(38000))
    bar.fill.solid(); bar.fill.fore_color.rgb = rgb(th["accent"]); bar.line.fill.background()
    bottom = H - Inches(0.75)
    area_h = bottom - top - Inches(0.2)
    full_w = W - 2 * MARGIN
    kind = spec.get("type") or ("chart" if spec.get("chart") else "table" if spec.get("table") else "image" if spec.get("image") else "two_column" if spec.get("left") else "bullets")
    if kind == "bullets":
        add_bullets(slide, MARGIN, top + Inches(0.2), full_w, area_h, spec.get("bullets", []), th)
    elif kind == "two_column":
        half = (full_w - Inches(0.5)) // 2
        for k, x in (("left", MARGIN), ("right", MARGIN + half + Inches(0.5))):
            col = spec.get(k) or {}
            y = top + Inches(0.2)
            if col.get("heading"):
                textbox(slide, x, y, half, Inches(0.5), strip_period(col["heading"]), 18, th["accent"], bold=True, name="Panel heading")
                y += Inches(0.6)
            add_bullets(slide, x, y, half, area_h - Inches(0.6), col.get("bullets", []), th, base=18)
    elif kind == "image":
        path = spec.get("image")
        if not path or not os.path.isfile(path):
            fail("%d장 그림 파일이 없습니다: %s" % (n, path))
        text_w = Inches(4.2) if spec.get("bullets") else 0
        pic_w = full_w - text_w - (Inches(0.4) if text_w else 0)
        pic = slide.shapes.add_picture(path, MARGIN, top + Inches(0.2))
        scale = min(pic_w / pic.width, area_h / pic.height)
        pic.width, pic.height = int(pic.width * scale), int(pic.height * scale)
        if text_w:
            add_bullets(slide, MARGIN + pic_w + Inches(0.4), top + Inches(0.2), text_w, area_h, spec["bullets"], th, base=18)
        if spec.get("caption"):
            textbox(slide, MARGIN, top + Inches(0.25) + pic.height, pic_w, Inches(0.4), spec["caption"], 12, th["muted"], italic=True)
    elif kind == "table":
        add_table(slide, MARGIN, top + Inches(0.2), full_w, spec["table"], th)
    elif kind == "chart":
        side = spec.get("bullets")
        cw = full_w - (Inches(4.0) if side else 0)
        add_chart(slide, MARGIN, top + Inches(0.1), cw, area_h, spec["chart"], th)
        if side:
            add_bullets(slide, MARGIN + cw + Inches(0.3), top + Inches(0.4), Inches(3.7), area_h, side, th, base=16)
    elif kind == "quote":
        textbox(slide, MARGIN + Inches(1), top + Inches(0.6), full_w - Inches(2), Inches(2.5), "“" + spec.get("quote", "") + "”", 30, th["fg"], italic=True)
        if spec.get("by"):
            textbox(slide, MARGIN + Inches(1), top + Inches(3.2), full_w - Inches(2), Inches(0.5), "— " + spec["by"], 16, th["muted"], align=PP_ALIGN.RIGHT)
    else:
        fail("%d장 type 을 모릅니다: %s (bullets, two_column, image, table, chart, quote, section)" % (n, kind))
    if spec.get("source"):
        textbox(slide, MARGIN, H - Inches(0.55), W - 2 * MARGIN - Inches(1), Inches(0.35), "출처: " + spec["source"], 10, th["muted"], italic=True)
    textbox(slide, W - MARGIN - Inches(0.8), H - Inches(0.55), Inches(0.8), Inches(0.35), str(n), 10, th["muted"], align=PP_ALIGN.RIGHT)
    set_notes(slide, spec.get("notes"))
    return kind


def cmd_create(args):
    if len(args) != 2:
        fail("create <설계.json> <출력.pptx> 형식으로 주세요.")
    with open(need_file(args[0]), encoding="utf-8-sig") as f:
        try:
            spec = json.load(f)
        except json.JSONDecodeError as e:
            fail("JSON 형식이 틀렸습니다(%d줄 %d칸): %s" % (e.lineno, e.colno, e.msg))
    out = new_file(args[1])
    th = THEMES.get(spec.get("theme", "blue"))
    if not th:
        fail("theme 은 %s 중 하나입니다." % ", ".join(THEMES))
    slides = spec.get("slides") or []
    if not slides:
        fail('"slides": [...] 가 비어 있습니다.')
    prs = Presentation()
    prs.slide_width, prs.slide_height = W, H
    warnings, kinds = [], []
    for n, s in enumerate(slides, 1):
        AT[:] = ["%d장(%s)" % (n, s.get("title", "") if isinstance(s, dict) else type(s).__name__)]
        t = s.get("type")
        if n == 1 and t in (None, "cover", "title") and not s.get("bullets") and not s.get("chart") and not s.get("table"):
            slide = prs.slides.add_slide(prs.slide_layouts[6])
            fill_bg(slide, th["cover_bg"])
            textbox(slide, Inches(0.9), Inches(2.3), W - Inches(1.8), Inches(1.6), strip_period(s.get("title", "")), 40, th["cover_fg"], bold=True, anchor=MSO_ANCHOR.BOTTOM, name="Title")
            if s.get("subtitle"):
                textbox(slide, Inches(0.9), Inches(4.05), W - Inches(1.8), Inches(0.8), strip_period(s["subtitle"]), 20, th["cover_fg"], name="Subtitle")
            if s.get("date"):
                textbox(slide, Inches(0.9), Inches(5.0), W - Inches(1.8), Inches(0.5), s["date"], 14, th["cover_fg"], italic=True)
            set_notes(slide, s.get("notes"))
            kinds.append("표지")
        elif t == "section":
            slide = prs.slides.add_slide(prs.slide_layouts[6])
            fill_bg(slide, th["accent"])
            textbox(slide, Inches(0.9), Inches(3.0), W - Inches(1.8), Inches(1.2), strip_period(s.get("title", "")), 34, "FFFFFF", bold=True, name="Title")
            set_notes(slide, s.get("notes"))
            kinds.append("구분")
        else:
            kinds.append(body_slide(prs, s, th, n, len(slides), warnings))
    del AT[:]
    if kinds[0] != "표지" and len(slides) >= 3:
        warnings.append("첫 장이 표지가 아닙니다. 3장 이상이면 표지로 시작하는 것이 기본입니다.")
    save(prs, out)
    names = {"bullets": "글머리표", "two_column": "두 단", "image": "그림", "table": "표", "chart": "차트", "quote": "인용"}
    print("저장: %s · %d장 (%s)" % (os.path.abspath(out), len(slides), ", ".join(names.get(k, k) for k in kinds)))
    for w in warnings:
        print("확인: " + w)


def shape_texts(shape):
    out = []
    if shape.has_text_frame:
        t = shape.text_frame.text.strip()
        if t:
            out.append(t)
    if getattr(shape, "has_table", False) and shape.has_table:
        for row in shape.table.rows:
            out.append("| " + " | ".join(c.text.strip() for c in row.cells) + " |")
    if getattr(shape, "has_chart", False) and shape.has_chart:
        ch = shape.chart
        cats = list(ch.plots[0].categories) if ch.plots else []
        for s in ch.plots[0].series if ch.plots else []:
            out.append("[차트] %s: %s" % (s.name, ", ".join("%s=%s" % (c, v) for c, v in zip(cats, s.values))))
    if shape.shape_type == 6:  # 그룹
        for sub in shape.shapes:
            out += shape_texts(sub)
    return out


def cmd_read(args):
    prs = Presentation(need_file(args[0]))
    print("크기: %.2f x %.2f 인치 · %d장" % (prs.slide_width / 914400, prs.slide_height / 914400, len(prs.slides)))
    for n, slide in enumerate(prs.slides, 1):
        pics = sum(1 for s in slide.shapes if s.shape_type == 13)
        print("\n[%d장]%s" % (n, " 그림 %d개" % pics if pics else ""))
        for shape in slide.shapes:
            for t in shape_texts(shape):
                print(t)
        if slide.has_notes_slide:
            notes = slide.notes_slide.notes_text_frame.text.strip()
            if notes:
                print("(노트) " + notes.replace("\n", " / "))


def all_frames(prs):
    for slide in prs.slides:
        stack = list(slide.shapes)
        while stack:
            shape = stack.pop()
            if shape.shape_type == 6:
                stack += list(shape.shapes)
            if shape.has_text_frame:
                yield shape.text_frame
            if getattr(shape, "has_table", False) and shape.has_table:
                for row in shape.table.rows:
                    for c in row.cells:
                        yield c.text_frame
        if slide.has_notes_slide:
            yield slide.notes_slide.notes_text_frame


def replace_in_paragraph(p, old, new):
    runs = p.runs
    full = "".join(r.text for r in runs)
    count = 0
    while old in full:
        at = full.index(old)
        end = at + len(old)
        pos = 0
        first = True
        for r in runs:
            n = len(r.text)
            s, e = max(at, pos), min(end, pos + n)
            if s < e:
                local_s, local_e = s - pos, e - pos
                r.text = r.text[:local_s] + (new if first else "") + r.text[local_e:]
                first = False
            pos += n
        full = "".join(r.text for r in runs)
        count += 1
        if new.find(old) >= 0:
            break
    return count


def cmd_replace(args):
    if len(args) != 4:
        fail('replace <원본.pptx> <출력.pptx> "<찾을 글>" "<바꿀 글>" 형식으로 주세요.')
    prs = Presentation(need_file(args[0]))
    out = new_file(args[1])
    done = 0
    for tf in all_frames(prs):
        for p in tf.paragraphs:
            done += replace_in_paragraph(p, args[2], args[3])
    if not done:
        fail("찾을 글이 자료에 없습니다: " + args[2])
    save(prs, out)
    print("저장: %s · %d곳 바꿈(서식 유지)" % (os.path.abspath(out), done))


def cmd_notes(args):
    if len(args) != 3:
        fail("notes <원본.pptx> <노트.json> <출력.pptx> 형식으로 주세요.")
    prs = Presentation(need_file(args[0]))
    with open(need_file(args[1]), encoding="utf-8-sig") as f:
        notes = json.load(f)
    out = new_file(args[2])
    for key, value in notes.items():
        i = int(key)
        if not 1 <= i <= len(prs.slides):
            fail("%d장은 없습니다(1~%d장)." % (i, len(prs.slides)))
        set_notes(prs.slides[i - 1], value)
    save(prs, out)
    print("저장: %s · 노트 %d장" % (os.path.abspath(out), len(notes)))


def main(argv):
    if not argv:
        fail("동작을 주세요: read, create, replace, notes")
    action, args = argv[0], list(argv[1:])
    table = {"read": cmd_read, "create": cmd_create, "replace": cmd_replace, "notes": cmd_notes}
    if action not in table:
        fail("모르는 동작입니다: " + action)
    if not args:
        fail("파일 경로를 주세요.")
    try:
        table[action](args)
    except Exception as e:  # 파이썬 오류 대신 무엇을 고쳐야 하는지 알려 줍니다
        fail("%s%s: %s" % (AT[0] + "를 처리하지 못했습니다. " if AT else "", type(e).__name__, str(e)[:300]))


if __name__ == "__main__":
    main(sys.argv[1:])
