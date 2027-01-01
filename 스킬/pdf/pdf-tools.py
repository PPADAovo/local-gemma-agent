# /// script
# requires-python = ">=3.9"
# dependencies = ["pypdf>=4", "pypdfium2>=4", "pdfplumber>=0.10", "reportlab>=4"]
# ///
"""PDF 도구.

  info      <파일.pdf>                                   쪽수·암호·양식 칸 수
  text      <파일.pdf> [출력.txt]                         글자 뽑기
  render    <파일.pdf> <쪽|all> <출력폴더> [--dpi 110]      쪽을 PNG로 (눈으로 확인용)
  tables    <파일.pdf> <쪽> <출력.csv>                     표 뽑기(글자 PDF만)
  merge     <출력.pdf> <입력1.pdf> <입력2.pdf> ...
  split     <파일.pdf> <시작쪽> <끝쪽> <출력.pdf>           (쪽 번호는 1부터)
  rotate    <파일.pdf> <90|180|270> <출력.pdf> [쪽,쪽,...]
  watermark <파일.pdf> <글자> <출력.pdf>
  images    <파일.pdf> <출력폴더>                          들어 있는 그림 꺼내기
  fields    <파일.pdf>                                    양식 칸 이름·종류·현재 값
  fill      <파일.pdf> <값.json> <출력.pdf> [--flatten]     양식 채우기 후 다시 열어 확인
  encrypt   <파일.pdf> <출력.pdf> <암호>
원본은 바꾸지 않고, 이미 있는 출력 파일은 덮어쓰지 않습니다.
"""
import csv
import json
import os
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

try:
    from pypdf import PdfReader, PdfWriter
except ImportError:
    sys.exit("오류: pypdf가 없습니다. 승인을 받아 run text=`python -m pip install pypdf pypdfium2 pdfplumber reportlab` 를 실행하세요.")


def fail(message):
    sys.exit("오류: " + message)


def must_exist(path):
    if not os.path.isfile(path):
        fail("파일이 없습니다: " + path)
    return path


def keep_existing(path):
    if os.path.exists(path):
        fail("이미 있는 파일은 덮어쓰지 않습니다: " + path)
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    return path


def need(module, pip_name):
    try:
        return __import__(module)
    except ImportError:
        fail("%s가 없습니다. 승인을 받아 run text=`python -m pip install %s` 를 실행하세요." % (pip_name, pip_name))


def open_reader(path):
    reader = PdfReader(must_exist(path))
    if reader.is_encrypted:
        try:
            if not reader.decrypt(""):
                fail("암호가 걸린 PDF입니다. 사용자가 직접 풀어서 주세요.")
        except Exception:
            fail("암호가 걸린 PDF입니다. 사용자가 직접 풀어서 주세요.")
    return reader


def page_list(spec, count):
    if spec in ("all", "전체"):
        return list(range(1, count + 1))
    pages = []
    for part in str(spec).split(","):
        if "-" in part:
            a, b = part.split("-", 1)
            pages += list(range(int(a), int(b) + 1))
        else:
            pages.append(int(part))
    for p in pages:
        if not 1 <= p <= count:
            fail("쪽 번호가 맞지 않습니다. 이 파일은 1~%d쪽입니다." % count)
    return pages


def korean_font():
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    for path in (r"C:\Windows\Fonts\malgun.ttf", "/usr/share/fonts/truetype/nanum/NanumGothic.ttf",
                 "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", "/System/Library/Fonts/AppleSDGothicNeo.ttc"):
        if os.path.isfile(path):
            try:
                pdfmetrics.registerFont(TTFont("KR", path))
                return "KR"
            except Exception:
                continue
    return "Helvetica"


def field_values(writer_or_reader):
    out = {}
    for name, f in (writer_or_reader.get_fields() or {}).items():
        out[name] = f.get("/V")
    return out


def main(argv):
    if len(argv) < 2:
        fail("사용법은 이 파일 맨 위 설명을 보세요.")
    action, args = argv[0], argv[1:]
    if action == "info":
        reader = PdfReader(must_exist(args[0]))
        fields = 0
        try:
            fields = len(reader.get_fields() or {})
        except Exception:
            pass
        print("쪽수: %d · 암호: %s · 양식 칸: %d개" % (len(reader.pages), "있음" if reader.is_encrypted else "없음", fields))
        box = reader.pages[0].mediabox
        print("첫 쪽 크기: %.0f x %.0f mm" % (float(box.width) * 25.4 / 72, float(box.height) * 25.4 / 72))
    elif action == "text":
        reader = open_reader(args[0])
        pages = ["[%d쪽]\n%s" % (n + 1, page.extract_text() or "") for n, page in enumerate(reader.pages)]
        text = "\n\n".join(pages)
        if not "".join(text.split()).replace("[", "").replace("]", "").replace("쪽", "").strip("0123456789"):
            print("글자를 찾지 못했습니다. 스캔한 그림 PDF일 수 있습니다. render 로 쪽을 그림으로 보고 읽으세요.")
        if len(args) > 1:
            with open(keep_existing(args[1]), "w", encoding="utf-8") as handle:
                handle.write(text)
            print("저장: %s (%d쪽)" % (os.path.abspath(args[1]), len(reader.pages)))
        else:
            print(text)
    elif action == "render":
        dpi = 110
        if "--dpi" in args:
            i = args.index("--dpi"); dpi = int(args[i + 1]); del args[i:i + 2]
        if len(args) != 3:
            fail("render <파일.pdf> <쪽|all|1-3> <출력폴더> 형식으로 주세요.")
        pdfium = need("pypdfium2", "pypdfium2")
        doc = pdfium.PdfDocument(must_exist(args[0]))
        pages = page_list(args[1], len(doc))
        if len(pages) > 30:
            fail("한 번에 30쪽까지만 그림으로 만듭니다. 쪽 범위를 줄이세요.")
        os.makedirs(args[2], exist_ok=True)
        base = os.path.splitext(os.path.basename(args[0]))[0]
        saved = []
        for p in pages:
            out = os.path.join(args[2], "%s-%d쪽.png" % (base, p))
            doc[p - 1].render(scale=dpi / 72).to_pil().save(out)
            saved.append(out)
        print("저장: %d개 그림\n%s\n→ read path=<그림 경로> 로 한 장씩 보고 잘림·겹침·빈 쪽을 확인하세요." % (len(saved), "\n".join(saved)))
    elif action == "tables":
        if len(args) != 3:
            fail("tables <파일.pdf> <쪽> <출력.csv> 형식으로 주세요.")
        pdfplumber = need("pdfplumber", "pdfplumber")
        with pdfplumber.open(must_exist(args[0])) as pdf:
            pages = page_list(args[1], len(pdf.pages))
            rows, found = [], 0
            for p in pages:
                for table in pdf.pages[p - 1].extract_tables():
                    found += 1
                    if rows:
                        rows.append([])
                    rows += [[(c or "").replace("\n", " ") for c in r] for r in table]
        if not found:
            fail("표를 찾지 못했습니다. 그림으로 된 표면 render 로 보고 직접 옮기세요.")
        with open(keep_existing(args[2]), "w", encoding="utf-8-sig", newline="") as f:
            csv.writer(f).writerows(rows)
        print("저장: %s · 표 %d개, %d줄" % (os.path.abspath(args[2]), found, len([r for r in rows if r])))
    elif action == "merge":
        if len(args) < 3:
            fail("합칠 PDF를 두 개 이상 주세요.")
        writer, total = PdfWriter(), 0
        for source in args[1:]:
            reader = open_reader(source)
            for page in reader.pages:
                writer.add_page(page)
            total += len(reader.pages)
        with open(keep_existing(args[0]), "wb") as handle:
            writer.write(handle)
        print("저장: %s (%d개 파일, 모두 %d쪽)" % (os.path.abspath(args[0]), len(args) - 1, total))
    elif action == "split":
        if len(args) != 4:
            fail("split <파일.pdf> <시작쪽> <끝쪽> <출력.pdf> 형식으로 주세요.")
        reader = open_reader(args[0])
        first, last = int(args[1]), int(args[2])
        if first < 1 or last > len(reader.pages) or first > last:
            fail("쪽 범위가 맞지 않습니다. 이 파일은 1~%d쪽입니다." % len(reader.pages))
        writer = PdfWriter()
        for index in range(first - 1, last):
            writer.add_page(reader.pages[index])
        with open(keep_existing(args[3]), "wb") as handle:
            writer.write(handle)
        print("저장: %s (%d~%d쪽, %d쪽)" % (os.path.abspath(args[3]), first, last, last - first + 1))
    elif action == "rotate":
        if len(args) not in (3, 4):
            fail("rotate <파일.pdf> <90|180|270> <출력.pdf> [쪽들] 형식으로 주세요.")
        angle = int(args[1])
        if angle not in (90, 180, 270):
            fail("각도는 90, 180, 270 중 하나입니다.")
        reader = open_reader(args[0])
        targets = set(page_list(args[3], len(reader.pages))) if len(args) == 4 else set(range(1, len(reader.pages) + 1))
        writer = PdfWriter()
        for n, page in enumerate(reader.pages, 1):
            if n in targets:
                page.rotate(angle)
            writer.add_page(page)
        with open(keep_existing(args[2]), "wb") as handle:
            writer.write(handle)
        print("저장: %s · %d쪽 회전(%d도)" % (os.path.abspath(args[2]), len(targets), angle))
    elif action == "watermark":
        if len(args) != 3:
            fail('watermark <파일.pdf> "<글자>" <출력.pdf> 형식으로 주세요.')
        need("reportlab", "reportlab")
        import io
        from reportlab.pdfgen import canvas as rl_canvas
        from reportlab.lib.colors import Color
        reader = open_reader(args[0])
        font = korean_font()
        writer = PdfWriter()
        for page in reader.pages:
            w, h = float(page.mediabox.width), float(page.mediabox.height)
            buf = io.BytesIO()
            c = rl_canvas.Canvas(buf, pagesize=(w, h))
            c.setFillColor(Color(0.5, 0.5, 0.5, alpha=0.18))
            c.setFont(font, min(w, h) / 9)
            c.translate(w / 2, h / 2); c.rotate(35)
            c.drawCentredString(0, 0, args[1])
            c.save(); buf.seek(0)
            page.merge_page(PdfReader(buf).pages[0])
            writer.add_page(page)
        with open(keep_existing(args[2]), "wb") as handle:
            writer.write(handle)
        print("저장: %s · %d쪽에 워터마크" % (os.path.abspath(args[2]), len(reader.pages)) + ("" if font == "KR" else " (한글 글꼴을 찾지 못해 한글이 깨질 수 있음)"))
    elif action == "images":
        if len(args) != 2:
            fail("images <파일.pdf> <출력폴더> 형식으로 주세요.")
        reader = open_reader(args[0])
        os.makedirs(args[1], exist_ok=True)
        count = 0
        for n, page in enumerate(reader.pages, 1):
            for img in page.images:
                count += 1
                out = os.path.join(args[1], "%d쪽-%d-%s" % (n, count, img.name))
                with open(out, "wb") as f:
                    f.write(img.data)
        print("저장: 그림 %d개 → %s" % (count, os.path.abspath(args[1])))
    elif action == "fields":
        reader = open_reader(args[0])
        fields = reader.get_fields() or {}
        if not fields:
            print("양식 칸이 없습니다. 칸이 그려져 있을 뿐인 PDF라면 채울 수 없습니다(인쇄용 서식).")
            return
        kinds = {"/Tx": "글자", "/Btn": "체크/선택", "/Ch": "목록", "/Sig": "서명"}
        for name, f in fields.items():
            extra = ""
            if f.get("/FT") == "/Btn" and f.get("/_States_"):
                extra = " · 고를 수 있는 값: " + ", ".join(str(s) for s in f["/_States_"])
            print("%s · %s · 현재: %s%s" % (name, kinds.get(f.get("/FT"), f.get("/FT")), f.get("/V", ""), extra))
        print("모두 %d칸. 값 JSON 예: {\"%s\": \"값\"}" % (len(fields), next(iter(fields))))
    elif action == "fill":
        flatten = "--flatten" in args
        args = [a for a in args if a != "--flatten"]
        if len(args) != 3:
            fail("fill <파일.pdf> <값.json> <출력.pdf> [--flatten] 형식으로 주세요.")
        reader = open_reader(args[0])
        with open(must_exist(args[1]), encoding="utf-8-sig") as f:
            expected = json.load(f)
        out = keep_existing(args[2])
        writer = PdfWriter()
        writer.clone_document_from_reader(reader)
        try:
            writer.reattach_fields()
        except Exception:
            pass
        fields = writer.get_fields() or {}
        missing = sorted(set(expected) - set(fields))
        if missing:
            fail("PDF에 없는 칸 이름: %s (fields 로 실제 이름을 확인하세요)" % ", ".join(missing))
        values = dict(expected)
        if flatten:
            values = {n: f.get("/V", "/Off" if f.get("/FT") == "/Btn" else "") for n, f in fields.items()}
            values.update(expected)
        writer.update_page_form_field_values(None, values, auto_regenerate=False, flatten=flatten)
        if flatten:
            writer.remove_annotations(subtypes="/Widget")
            from pypdf.generic import NameObject
            writer.root_object.pop(NameObject("/AcroForm"), None)
        else:
            writer.set_need_appearances_writer(True)
        with open(out, "wb") as handle:
            writer.write(handle)
        # 다시 열어서 값이 실제로 들어갔는지 확인
        check = PdfReader(out)
        if flatten:
            widgets = sum(1 for p in check.pages for a in (p.get("/Annots") or []) if a.get_object().get("/Subtype") == "/Widget")
            print("저장: %s · 칸 %d개 채우고 고정(남은 입력칸 %d개)" % (os.path.abspath(out), len(expected), widgets))
        else:
            got = field_values(check)
            wrong = [n for n, v in expected.items() if str(got.get(n, "")).lstrip("/") != str(v).lstrip("/")]
            if wrong:
                fail("저장은 됐지만 값이 안 들어간 칸: %s" % ", ".join(wrong))
            print("저장: %s · 칸 %d개 채움, 다시 열어 값 확인 완료. render 로 보이는 모습도 확인하세요." % (os.path.abspath(out), len(expected)))
    elif action == "encrypt":
        if len(args) != 3:
            fail("encrypt <파일.pdf> <출력.pdf> <암호> 형식으로 주세요.")
        reader = open_reader(args[0])
        writer = PdfWriter()
        writer.append(reader)
        writer.encrypt(args[2], algorithm="AES-256")
        with open(keep_existing(args[1]), "wb") as handle:
            writer.write(handle)
        print("저장: %s · 암호 걸림(AES-256)" % os.path.abspath(args[1]))
    else:
        fail("모르는 동작입니다: " + action)


if __name__ == "__main__":
    main(sys.argv[1:])
