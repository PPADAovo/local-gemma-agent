---
name: presentations
description: 발표 자료(PPT, .pptx)를 만들거나, 받은 발표 자료를 읽고 요약·글 수정·발표자 노트 추가를 해 달라는 요청에 사용한다.
---
# 발표 자료 (PPT .pptx)

도구 실행 형식:
run text=`& '<스킬폴더>\..\_공통\py.ps1' '<스킬폴더>\pptx-tool.py' <동작> <인자들>`
- 읽기: `read '<자료.pptx>'` → 장별 제목·글·표·차트 값·노트
- 만들기: `create '<설계.json>' '<출력.pptx>'` (16:9, 편집 가능한 차트·표)
- 글 바꾸기(서식 유지): `replace '<원본>' '<출력>' "<찾을 글>" "<바꿀 글>"`
- 발표자 노트: `notes '<원본>' '<노트.json>' '<출력>'` → `{"2":{"notes":["말할 내용"],"sources":["출처"]}}`
간단한 글머리표만 있는 자료는 make_ppt 도구로 바로 만들어도 된다.

## 설계 JSON
```
{"theme":"blue","slides":[
 {"title":"2026년 3분기 실적 보고","subtitle":"영업팀","date":"2026-12-08"},
 {"title":"3분기 매출이 18% 늘었습니다","subtitle":"광고 효과가 가장 컸음","bullets":["매출 4,000만원","  - 광고 1,200만원"],"source":"회계팀 결산","notes":{"notes":["강조할 점"],"sources":["결산 시트 B2:D5"]}},
 {"type":"chart","title":"월별 매출","chart":{"type":"column","categories":["7월","8월"],"series":[{"name":"매출(만원)","values":[1200,1500]}]},"bullets":["옆에 붙일 설명"]},
 {"type":"table","title":"항목별 금액","table":[["항목","금액(만원)"],["광고","1,200"]]},
 {"type":"two_column","title":"잘된 점과 고칠 점","left":{"heading":"잘된 점","bullets":["…"]},"right":{"heading":"고칠 점","bullets":["…"]}},
 {"type":"image","title":"현장 사진","image":"C:\\…\\사진.png","caption":"설명","bullets":["옆 설명(선택)"]},
 {"type":"section","title":"4분기 계획"},
 {"type":"quote","title":"고객 의견","quote":"…","by":"설문 응답자"}]}
```
- theme: blue, dark, green, warm. 첫 장은 자동으로 표지가 된다(title·subtitle·date만 있을 때).
- 차트 type: column, bar, line, pie, doughnut, stacked, area. values 개수는 categories 개수와 같아야 한다.

## 순서
1. 청중, 발표 시간, 꼭 들어갈 내용을 확인한다. 모르면 한 번만 묻고, 시간이 없으면 표지 + 8~10장.
2. 장별 제목부터 정한다: 표지 → 핵심 결과 한 장 → 근거 3~5장 → 다음 할 일. 제목만 이어 읽어도 이야기가 되게.
3. create 를 실행하고 "확인:" 줄(긴 제목 등)이 있으면 고친다.
4. 반드시 눈으로 확인한다:
   run text=`& '<스킬폴더>\..\_공통\office-com.ps1' pptx-png '<출력.pptx>' '<확인폴더>'` (PowerPoint 없으면 to-pdf 후 pdf 스킬 render)
   각 장 그림을 read path=<그림> 으로 보고 넘친 글, 겹침, 빈 차트, 두 줄로 넘친 제목을 고친 뒤 다시 만든다.
5. open_file path=<출력.pptx> 로 열어 준다.

## 쓰는 법
- 제목은 한 줄. 결과가 분명하면 결과를 문장으로("3분기 매출이 18% 늘었습니다"), 아니면 주제 이름("항목별 비용"). 근거 없는 구호형 제목 금지. 제목·부제 끝 마침표 금지(도구가 지움).
- 부제는 제목을 해석하는 데 필요한 비교·조건이 있을 때만.
- 한 장에 한 가지 주장. 글머리표는 3~5줄, 한 줄 25자 안팎. 길면 장을 나눈다.
- 숫자 비교는 그림이 아니라 편집 가능한 chart 나 table 로. 단위와 기간을 적는다(%, %p 구분).
- 출처는 source 에 한 줄로, 자세한 위치(시트·쪽)는 notes 의 sources 에.
- 발표자가 말할 내용은 notes 에. 화면 글을 그대로 반복하지 않는다.
- 사용자가 주지 않은 숫자는 넣지 않고 `<숫자 필요>` 로 비워 두고 알린다.

## 고치기
read 로 읽고 → 바꿀 글을 그대로 복사해 replace. 디자인을 새로 바꾸는 요청이면 내용을 읽어 create 로 새 파일을 만들고, 원본 그림·애니메이션은 옮겨지지 않는다고 알린다.
