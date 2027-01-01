# /// script
# requires-python = ">=3.9"
# dependencies = ["python-docx>=1.2"]
# ///
"""Word(.docx) 도구 — 만들기·읽기·서식 유지 수정·변경 내용 추적·댓글.

사용 (스킬 설명서의 run 명령 참고):
  read    <문서.docx>                                  구조(제목·문단·표·댓글·추적 변경) 보기
  create  <내용.md> <출력.docx> [--header 글] [--page-numbers] [--template 서식.docx]
  append  <원본.docx> <추가.md> <출력.docx>             끝에 내용 덧붙이기(원본 서식 유지)
  replace <원본.docx> <출력.docx> <찾을 글> <바꿀 글> [--track] [--author 이름] [--all]
  comment <원본.docx> <출력.docx> <찾을 글> <댓글> [--author 이름]
  accept  <원본.docx> <출력.docx>                       추적 변경을 모두 받아들인 사본
원본은 바꾸지 않습니다. 이미 있는 출력 파일은 덮어쓰지 않습니다(이 도구가 방금 만든 결과를 고쳐 다시 만들 때만 빼고).
"""
import copy
import datetime
import os
import re
import sys
import time
import zipfile

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
try:
    import docx
    from docx.enum.text import WD_BREAK
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Pt, Cm, RGBColor
except ImportError:
    sys.exit("오류: python-docx가 없습니다. 승인을 받아 run text=`python -m pip install python-docx` 를 실행하세요.")

FONT = "Malgun Gothic"


AT = []  # 지금 처리하는 자리. 예상 못한 오류가 나면 어디인지 알려 줍니다.


def fail(msg):
    sys.exit("오류: " + msg)


def need_file(p):
    if not os.path.isfile(p):
        fail("파일이 없습니다: " + p)
    return p


# 이 도구가 만든 결과라는 표시(파일 정보 안에만 남음). 고쳐서 다시 만들 때 덮어써도 되는지 가립니다.
STAMP = re.compile(r"ppada-docx-tool:(\d+)")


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
    doc.core_properties.identifier = "ppada-docx-tool:%d" % int(time.time())
    doc.save(out)


def new_file(p):
    if os.path.exists(p) and not made_just_now(p):
        fail("이미 있는 파일은 덮어쓰지 않습니다: " + p)
    d = os.path.dirname(os.path.abspath(p))
    os.makedirs(d, exist_ok=True)
    return p


def pop_opt(args, name, has_value=True):
    if name not in args:
        return None if has_value else False
    i = args.index(name)
    if has_value:
        if i + 1 >= len(args):
            fail(name + " 뒤에 값을 주세요.")
        v = args[i + 1]
        del args[i:i + 2]
        return v
    del args[i]
    return True


# ---------- 글꼴 ----------
def set_korean_font(run_or_style, size=None):
    font = run_or_style.font
    font.name = FONT
    el = run_or_style.element if hasattr(run_or_style, "element") else run_or_style._element
    rpr = el.get_or_add_rPr()
    fonts = rpr.find(qn("w:rFonts"))
    if fonts is None:
        fonts = OxmlElement("w:rFonts")
        rpr.append(fonts)
    for key in ("w:ascii", "w:hAnsi", "w:eastAsia", "w:cs"):
        fonts.set(qn(key), FONT)
    if size:
        font.size = Pt(size)


def prepare_styles(document):
    for name, size in (("Normal", 11), ("Heading 1", 18), ("Heading 2", 14), ("Heading 3", 12), ("Title", 24)):
        try:
            set_korean_font(document.styles[name], size)
        except KeyError:
            pass
    try:
        title = document.styles["Title"]
        for border in title.element.xpath("./w:pPr/w:pBdr/w:bottom"):
            border.set(qn("w:val"), "nil")
        for name in ("Title", "Heading 1", "Heading 2", "Heading 3"):
            document.styles[name].font.color.rgb = RGBColor(0, 0, 0)
            document.styles[name].paragraph_format.keep_with_next = True
    except KeyError:
        pass
    try:
        document.styles["Normal"].paragraph_format.space_after = Pt(6)
        document.styles["Normal"].paragraph_format.line_spacing = 1.2
    except KeyError:
        pass


# ---------- 마크다운 → 문서 ----------
INLINE = re.compile(r"(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))")


def add_inline(paragraph, text):
    for part in INLINE.split(text):
        if not part:
            continue
        if part.startswith("**") and part.endswith("**"):
            r = paragraph.add_run(part[2:-2]); r.bold = True
        elif part.startswith("`") and part.endswith("`"):
            r = paragraph.add_run(part[1:-1]); r.font.name = "Consolas"
            continue
        elif part.startswith("*") and part.endswith("*") and len(part) > 2:
            r = paragraph.add_run(part[1:-1]); r.italic = True
        elif part.startswith("[") and "](" in part:
            label, url = part[1:].split("](", 1)
            add_hyperlink(paragraph, url[:-1], label)
            continue
        else:
            r = paragraph.add_run(part)


def add_hyperlink(paragraph, url, label):
    part = paragraph.part
    rid = part.relate_to(url, "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink", is_external=True)
    link = OxmlElement("w:hyperlink")
    link.set(qn("r:id"), rid)
    run = OxmlElement("w:r")
    rpr = OxmlElement("w:rPr")
    color = OxmlElement("w:color"); color.set(qn("w:val"), "0563C1"); rpr.append(color)
    u = OxmlElement("w:u"); u.set(qn("w:val"), "single"); rpr.append(u)
    run.append(rpr)
    t = OxmlElement("w:t"); t.text = label; t.set(qn("xml:space"), "preserve"); run.append(t)
    link.append(run)
    paragraph._p.append(link)


def style_or(document, wanted, fallback="Normal"):
    try:
        document.styles[wanted]
        return wanted
    except KeyError:
        return fallback


def _cell_border(cell, color="D9D9D9"):
    tcpr = cell._tc.get_or_add_tcPr()
    borders = OxmlElement("w:tcBorders")
    for side in ("top", "left", "bottom", "right"):
        b = OxmlElement("w:" + side)
        b.set(qn("w:val"), "single"); b.set(qn("w:sz"), "4"); b.set(qn("w:color"), color)
        borders.append(b)
    tcpr.append(borders)


def _shade(cell, fill):
    shade = OxmlElement("w:shd")
    shade.set(qn("w:val"), "clear"); shade.set(qn("w:color"), "auto"); shade.set(qn("w:fill"), fill)
    cell._tc.get_or_add_tcPr().append(shade)


NUMERIC = re.compile(r"^[-+]?[\d,]+(\.\d+)?\s*(%|원|만원|억원|개|명|건|pt|p)?$")


def add_table(document, rows, base_dir):
    width = max(len(r) for r in rows)
    table = document.add_table(rows=len(rows), cols=width)
    for i, row in enumerate(rows):
        if i == 0:  # 머리줄: 쪽이 넘어가도 반복, 첫 데이터 줄과 같이
            trpr = table.rows[0]._tr.get_or_add_trPr()
            h = OxmlElement("w:tblHeader"); h.set(qn("w:val"), "true"); trpr.append(h)
        for j in range(width):
            cell = table.cell(i, j)
            cell.text = ""
            value = row[j] if j < len(row) else ""
            para = cell.paragraphs[0]
            add_inline(para, value)
            para.paragraph_format.space_after = Pt(2)
            _cell_border(cell)
            if i == 0:
                _shade(cell, "1F4E79")
                for r in para.runs:
                    r.bold = True; r.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)
            else:
                if i % 2 == 0:
                    _shade(cell, "F2F5FA")
                if NUMERIC.match(value.strip()):
                    para.alignment = 2
    return table


def render_markdown(document, text, base_dir):
    counts = {"제목": 0, "문단": 0, "목록": 0, "표": 0, "그림": 0, "쪽나눔": 0}
    lines = text.replace("\r\n", "\n").split("\n")
    i = 0
    while i < len(lines):
        line = lines[i]
        stripped = line.strip()
        if not stripped:
            i += 1; continue
        if stripped in ("<!-- pagebreak -->", "---쪽나눔---", "\\pagebreak"):
            document.add_paragraph().add_run().add_break(WD_BREAK.PAGE); counts["쪽나눔"] += 1; i += 1; continue
        m = re.match(r"^(#{1,4})\s+(.*)$", stripped)
        if m:
            level = len(m.group(1))
            if level == 1 and counts["제목"] == 0 and counts["문단"] == 0:
                p = document.add_paragraph(style=style_or(document, "Title", "Heading 1"))
            else:
                p = document.add_paragraph(style=style_or(document, "Heading %d" % min(level, 3)))
            add_inline(p, m.group(2)); counts["제목"] += 1; i += 1; continue
        m = re.match(r"^!\[([^\]]*)\]\(([^)]+)\)$", stripped)
        if m:
            path = m.group(2)
            if not os.path.isabs(path):
                path = os.path.join(base_dir, path)
            if not os.path.isfile(path):
                fail("그림 파일이 없습니다: " + path)
            document.add_picture(path, width=Cm(15))
            if m.group(1):
                cap = document.add_paragraph(style=style_or(document, "Caption"))
                cap.add_run(m.group(1)).italic = True
            counts["그림"] += 1; i += 1; continue
        if stripped.startswith("|"):
            rows = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                cells = [c.strip() for c in lines[i].strip().strip("|").split("|")]
                if not all(re.fullmatch(r":?-{2,}:?", c) for c in cells if c):
                    rows.append(cells)
                i += 1
            if rows:
                add_table(document, rows, base_dir); counts["표"] += 1
                document.add_paragraph()
            continue
        m = re.match(r"^(\s*)([-*+]|\d+[.)])\s+(.*)$", line)
        if m:
            indent = len(m.group(1).replace("\t", "    ")) // 2
            numbered = m.group(2)[0].isdigit()
            base = "List Number" if numbered else "List Bullet"
            name = base if indent == 0 else "%s %d" % (base, min(indent + 1, 3))
            p = document.add_paragraph(style=style_or(document, name, style_or(document, base)))
            add_inline(p, m.group(3)); counts["목록"] += 1; i += 1; continue
        if stripped.startswith(">"):
            p = document.add_paragraph(style=style_or(document, "Quote"))
            add_inline(p, stripped.lstrip("> ")); counts["문단"] += 1; i += 1; continue
        # 문단: 빈 줄이 나올 때까지 이어 붙임
        buf = [stripped]; i += 1
        while i < len(lines) and lines[i].strip() and not re.match(r"^(#{1,4}\s|\||[-*+]\s|\d+[.)]\s|!\[|>)", lines[i].strip()):
            buf.append(lines[i].strip()); i += 1
        add_inline(document.add_paragraph(), " ".join(buf)); counts["문단"] += 1
    return counts


def add_page_number(section):
    p = section.footer.paragraphs[0] if section.footer.paragraphs else section.footer.add_paragraph()
    p.alignment = 1
    run = p.add_run()
    for tag, text in (("begin", None), (None, "PAGE"), ("end", None)):
        if tag:
            fld = OxmlElement("w:fldChar"); fld.set(qn("w:fldCharType"), tag); run._r.append(fld)
        else:
            instr = OxmlElement("w:instrText"); instr.set(qn("xml:space"), "preserve"); instr.text = text; run._r.append(instr)


def summary(counts):
    return ", ".join("%s %d개" % (k, v) for k, v in counts.items() if v)


# ---------- 읽기 ----------
def iter_blocks(document):
    body = document.element.body
    for child in body.iterchildren():
        if child.tag == qn("w:p"):
            yield "p", docx.text.paragraph.Paragraph(child, document)
        elif child.tag == qn("w:tbl"):
            yield "t", docx.table.Table(child, document)


def para_text(p):
    # 추적 변경 중 지운 글(delText)은 빼고, 넣은 글은 포함
    return "".join(t.text or "" for t in p._p.iter(qn("w:t")))


def cmd_read(args):
    document = docx.Document(need_file(args[0]))
    out = []
    n_par = n_tbl = 0
    for kind, block in iter_blocks(document):
        if kind == "p":
            text = para_text(block).strip()
            if not text:
                continue
            n_par += 1
            style = block.style.name if block.style is not None else ""
            m = re.match(r"Heading (\d)", style)
            if m:
                out.append("#" * int(m.group(1)) + " " + text)
            elif style == "Title":
                out.append("# " + text)
            elif style.startswith("List"):
                out.append("- " + text)
            else:
                out.append(text)
        else:
            n_tbl += 1
            out.append("[표 %d]" % n_tbl)
            for row in block.rows:
                out.append("| " + " | ".join(c.text.strip().replace("\n", " ") for c in row.cells) + " |")
    xml = document.element.xml
    ins, dels = xml.count("<w:ins "), xml.count("<w:del ")
    comments = 0
    try:
        comments = len(list(document.comments))
    except Exception:
        pass
    pics = len(document.inline_shapes)
    print("\n".join(out))
    print("\n---\n문단 %d개 · 표 %d개 · 그림 %d개 · 댓글 %d개 · 추적 변경(넣음 %d, 지움 %d)" % (n_par, n_tbl, pics, comments, ins, dels))
    sec = document.sections[0]
    head = " ".join(p.text for p in sec.header.paragraphs).strip()
    if head:
        print("머리글: " + head)


# ---------- 만들기·덧붙이기 ----------
def cmd_create(args):
    header = pop_opt(args, "--header")
    numbers = pop_opt(args, "--page-numbers", False)
    template = pop_opt(args, "--template")
    if len(args) != 2:
        fail("create <내용.md> <출력.docx> 형식으로 주세요.")
    src, out = need_file(args[0]), new_file(args[1])
    document = docx.Document(need_file(template)) if template else docx.Document()
    if template:
        body = document.element.body
        for child in list(body.iterchildren()):
            if child.tag != qn("w:sectPr"):
                body.remove(child)
    else:
        prepare_styles(document)
        sec = document.sections[0]
        sec.page_height, sec.page_width = Cm(29.7), Cm(21.0)
        sec.left_margin = sec.right_margin = Cm(2.2)
        sec.top_margin = sec.bottom_margin = Cm(2.0)
    with open(src, encoding="utf-8-sig") as f:
        counts = render_markdown(document, f.read(), os.path.dirname(os.path.abspath(src)))
    if header:
        hp = document.sections[0].header.paragraphs[0]
        hp.text = header; hp.alignment = 2
    if numbers:
        add_page_number(document.sections[0])
    save(document, out)
    print("저장: %s · %s" % (os.path.abspath(out), summary(counts)))


def cmd_append(args):
    if len(args) != 3:
        fail("append <원본.docx> <추가.md> <출력.docx> 형식으로 주세요.")
    document = docx.Document(need_file(args[0]))
    out = new_file(args[2])
    with open(need_file(args[1]), encoding="utf-8-sig") as f:
        counts = render_markdown(document, f.read(), os.path.dirname(os.path.abspath(args[1])))
    save(document, out)
    print("저장: %s · 덧붙인 것: %s" % (os.path.abspath(out), summary(counts)))


# ---------- 서식 유지 수정 ----------
def all_paragraphs(document):
    def walk(container):
        for p in container.paragraphs:
            yield p
        for t in container.tables:
            for row in t.rows:
                for cell in row.cells:
                    yield from walk(cell)
    yield from walk(document)
    for s in document.sections:
        for part in (s.header, s.footer):
            if part is not None and not part.is_linked_to_previous:
                yield from walk(part)


def plain_runs(p):
    """문단 바로 아래의 글자 조각(w:r)만. 하이퍼링크·추적 변경 안의 글은 건드리지 않습니다."""
    return [r for r in p._p.iterchildren(qn("w:r"))]


def run_text(r):
    return "".join((t.text or "") if t.tag == qn("w:t") else ("\t" if t.tag == qn("w:tab") else "")
                   for t in r.iterchildren() if t.tag in (qn("w:t"), qn("w:tab")))


def set_run_text(r, text):
    for t in list(r.iterchildren()):
        if t.tag in (qn("w:t"), qn("w:tab"), qn("w:br"), qn("w:cr")):
            r.remove(t)
    t = OxmlElement("w:t"); t.text = text; t.set(qn("xml:space"), "preserve")
    r.append(t)


def split_run(r, at):
    """글자 조각 r을 at 글자에서 둘로 나눕니다. 뒤쪽 조각을 돌려줍니다(서식 그대로 복사)."""
    text = run_text(r)
    if at <= 0 or at >= len(text):
        return None
    tail = copy.deepcopy(r)
    set_run_text(r, text[:at]); set_run_text(tail, text[at:])
    r.addnext(tail)
    return tail


def isolate(p, start, end):
    """문단의 글자 start~end 범위가 정확히 몇 개의 조각이 되도록 나누고 그 조각들을 돌려줍니다."""
    pos = 0
    for r in plain_runs(p):
        n = len(run_text(r))
        if pos < start < pos + n:
            split_run(r, start - pos)
            break
        pos += n
    pos = 0
    for r in plain_runs(p):
        n = len(run_text(r))
        if pos < end < pos + n:
            split_run(r, end - pos)
            break
        pos += n
    picked, pos = [], 0
    for r in plain_runs(p):
        n = len(run_text(r))
        if pos >= start and pos + n <= end and n:
            picked.append(r)
        pos += n
    return picked


_rev = [1000]


def rev_attrs(el, author):
    _rev[0] += 1
    el.set(qn("w:id"), str(_rev[0]))
    el.set(qn("w:author"), author)
    el.set(qn("w:date"), datetime.datetime.now().strftime("%Y-%m-%dT%H:%M:%SZ"))


def tracked_replace(runs, new_text, author):
    first = runs[0]
    deleted = OxmlElement("w:del"); rev_attrs(deleted, author)
    first.addprevious(deleted)
    for r in runs:
        for t in r.iterchildren(qn("w:t")):
            t.tag = qn("w:delText")
        deleted.append(r)
    if new_text:
        inserted = OxmlElement("w:ins"); rev_attrs(inserted, author)
        new_run = copy.deepcopy(runs[0])
        for t in list(new_run.iterchildren()):
            if t.tag != qn("w:rPr"):
                new_run.remove(t)
        set_run_text(new_run, new_text)
        inserted.append(new_run)
        deleted.addnext(inserted)


def find_in_paragraph(p, old):
    text = "".join(run_text(r) for r in plain_runs(p))
    return text.find(old)


def cmd_replace(args):
    track = pop_opt(args, "--track", False)
    author = pop_opt(args, "--author") or "로컬 Gemma"
    every = pop_opt(args, "--all", False)
    if len(args) != 4:
        fail('replace <원본.docx> <출력.docx> "<찾을 글>" "<바꿀 글>" 형식으로 주세요.')
    document = docx.Document(need_file(args[0]))
    out = new_file(args[1])
    old, new = args[2], args[3]
    if not old:
        fail("찾을 글이 비어 있습니다.")
    done = 0
    for p in all_paragraphs(document):
        while True:
            at = find_in_paragraph(p, old)
            if at < 0:
                break
            runs = isolate(p, at, at + len(old))
            if not runs:
                break
            if track:
                tracked_replace(runs, new, author)
            else:
                set_run_text(runs[0], new)
                for r in runs[1:]:
                    r.getparent().remove(r)
            done += 1
            if not every or (not track and new.find(old) >= 0):
                break
        if done and not every:
            break
    if not done:
        whole = "\n".join(para_text(p) for p in all_paragraphs(document))
        hint = " (글이 표·머리글 안이나 줄바꿈을 걸쳐 있으면 더 짧게 찾아 보세요)" if old not in whole else " (링크나 이미 추적 중인 변경 안에 있는 글이라 건드리지 않았습니다)"
        fail("찾을 글이 문서에 없습니다: " + old + hint)
    save(document, out)
    print("저장: %s · %d곳 %s" % (os.path.abspath(out), done, "추적 변경으로 바꿈(Word에서 수락/거부 가능)" if track else "바꿈(서식 유지)"))


def cmd_comment(args):
    author = pop_opt(args, "--author") or "로컬 Gemma"
    if len(args) != 4:
        fail('comment <원본.docx> <출력.docx> "<찾을 글>" "<댓글>" 형식으로 주세요.')
    document = docx.Document(need_file(args[0]))
    out = new_file(args[1])
    target, note = args[2], args[3]
    for p in all_paragraphs(document):
        at = find_in_paragraph(p, target)
        if at < 0:
            continue
        runs = isolate(p, at, at + len(target))
        if not runs:
            continue
        objs = [docx.text.run.Run(r, p) for r in runs]
        if not hasattr(document, "add_comment"):
            fail("python-docx 1.2 이상이 필요합니다. run text=`python -m pip install -U python-docx`")
        document.add_comment(objs, text=note, author=author, initials=author[:2])
        save(document, out)
        print("저장: %s · 댓글 1개 달음: \"%s\"" % (os.path.abspath(out), target))
        return
    fail("댓글을 달 글을 문서에서 찾지 못했습니다: " + target)


def cmd_accept(args):
    if len(args) != 2:
        fail("accept <원본.docx> <출력.docx> 형식으로 주세요.")
    document = docx.Document(need_file(args[0]))
    out = new_file(args[1])
    body = document.element
    n_ins = n_del = 0
    for d in list(body.iter(qn("w:del"))):
        d.getparent().remove(d); n_del += 1
    for ins in list(body.iter(qn("w:ins"))):
        parent = ins.getparent()
        for child in list(ins):
            ins.addprevious(child)
        parent.remove(ins); n_ins += 1
    save(document, out)
    print("저장: %s · 넣은 것 %d개, 지운 것 %d개를 받아들임" % (os.path.abspath(out), n_ins, n_del))


def main(argv):
    if not argv:
        fail("동작을 주세요: read, create, append, replace, comment, accept")
    action, args = argv[0], list(argv[1:])
    table = {"read": cmd_read, "create": cmd_create, "append": cmd_append, "replace": cmd_replace,
             "comment": cmd_comment, "accept": cmd_accept}
    if action not in table:
        fail("모르는 동작입니다: " + action)
    if action == "read" and len(args) != 1:
        fail("read <문서.docx> 형식으로 주세요.")
    try:
        table[action](args)
    except Exception as e:  # 파이썬 오류 대신 무엇을 고쳐야 하는지 알려 줍니다
        fail("%s%s: %s" % (AT[0] + "를 처리하지 못했습니다. " if AT else "", type(e).__name__, str(e)[:300]))


if __name__ == "__main__":
    main(sys.argv[1:])
