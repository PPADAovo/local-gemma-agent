---
name: pdf
description: PDF를 만들거나 읽기·쪽 그림 보기·표 뽑기·합치기·나누기·회전·워터마크·양식(신청서) 칸 채우기·암호 걸기를 해 달라는 요청에 사용한다.
---
# PDF

도구 실행 형식:
run text=`& '<스킬폴더>\..\_공통\py.ps1' '<스킬폴더>\pdf-tools.py' <동작> <인자들>`
| 하고 싶은 일 | 동작 |
|---|---|
| 쪽수·양식 칸 수 | `info '<파일.pdf>'` |
| 글자 뽑기 | `text '<파일.pdf>' ['<출력.txt>']` |
| 쪽을 그림으로 보기 | `render '<파일.pdf>' <1|1-3|all> '<폴더>'` → read path=<그림> 으로 본다 |
| 표 뽑기 | `tables '<파일.pdf>' <쪽> '<출력.csv>'` |
| 합치기 | `merge '<출력.pdf>' '<입력1.pdf>' '<입력2.pdf>'` (적은 순서대로) |
| 나누기 | `split '<파일.pdf>' <시작쪽> <끝쪽> '<출력.pdf>'` |
| 돌리기 | `rotate '<파일.pdf>' 90 '<출력.pdf>' [1,3]` |
| 워터마크 | `watermark '<파일.pdf>' "대외비" '<출력.pdf>'` |
| 그림 꺼내기 | `images '<파일.pdf>' '<폴더>'` |
| 양식 칸 보기 | `fields '<파일.pdf>'` |
| 양식 채우기 | `fill '<파일.pdf>' '<값.json>' '<출력.pdf>' [--flatten]` |
| 암호 걸기 | `encrypt '<파일.pdf>' '<출력.pdf>' '<암호>'` |
원본은 바뀌지 않고, 이미 있는 출력 파일은 덮어쓰지 않는다.

## 읽기
- 사용자가 PDF를 첨부하면 글자로 읽힌다. 경로만 있으면 text 로 뽑는다.
- 표·그래프·배치가 중요하면 글자 뽑기만 믿지 말고 render 로 해당 쪽을 그림으로 본다.
- "글자를 찾지 못했습니다"가 나오면 스캔 PDF다. render 로 그림을 보고 읽는다.

## 만들기 (HTML → PDF)
1. write path=<이름>.html 로 인쇄용 HTML을 쓴다. style 에 `@page{size:A4;margin:18mm}`, `body{font-family:"Malgun Gothic";font-size:11pt;line-height:1.6}`, `tr{break-inside:avoid}`, `h2{break-after:avoid}` 를 넣는다.
2. run text=`& '<스킬폴더>\html-to-pdf.ps1' '<이름>.html' '<이름>.pdf'`
3. render 로 모든 쪽을 보고 잘림·겹침·빈 쪽·깨진 글자(□)를 고친다. 문제가 없어야 넘긴다.
4. open_file 로 연다.
Word·PPT·엑셀 파일을 PDF로 바꾸려면: run text=`& '<스킬폴더>\..\_공통\office-com.ps1' to-pdf '<파일>' '<출력.pdf>'`

## 양식(신청서) 채우기
1. fields 로 칸 이름과 종류를 본다. "양식 칸이 없습니다"면 채울 수 없는 인쇄용 서식이다 → 사용자에게 알린다.
2. 값 JSON 을 write 로 만든다. 칸 이름은 fields 출력 그대로. 체크칸은 fields 가 보여 준 값(예: "/Yes")을 쓴다.
3. fill 을 실행한다. 도구가 다시 열어 값이 들어갔는지 확인한다. 그다음 render 로 보이는 모습도 확인한다(한글이 □로 보이면 알린다).
4. 사용자가 "고정", "수정 못 하게", "인쇄용"이라고 했을 때만 --flatten 을 쓴다. 서명된 PDF는 고정하지 않는다.
5. 주민번호·계좌번호·카드번호 같은 칸은 채우지 않고 사용자가 직접 넣게 비워 둔다.

## 못 하는 것
스캔 글자 인식(OCR) 파일 만들기, 걸린 암호 풀기, 전자 서명. 요청받으면 못 한다고 말한다.
