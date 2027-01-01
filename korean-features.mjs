import {meaning} from './request-meaning.mjs';
// Vocabulary only. Never substitute into user text, file names, quotes or tool arguments.
const vocabulary={
 list:'폴더목록|디렉터리조회|폴더안보기',organize_folder:'폴더정리|파일정리|종류별로나눠|종류별로정리|다운로드정리|바탕화면정리',read:'파일읽기|문서열람|파일내용확인',write:'파일작성|파일저장|새파일만들기',edit:'파일수정|문서편집|파일고쳐',run:'명령실행|터미널실행|커맨드실행',
 delete:'파일삭제|파일지워|파일제거',rename:'파일명변경|파일이름바꿔|파일이름변경',restore:'파일복원|변경되돌리기|파일복구',
 web_search:'인터넷검색|웹검색|온라인검색|웹서핑|구글링|인터넷에서찾아',web_read:'웹문서읽기|링크내용확인|사이트읽기',open_url:'주소열기|링크열어|링크열기',
 enable_tools:'도구활성화|기능불러오기',user_action:'직접입력요청|사용자에게질문|사용자확인요청',skill:'스킬실행|기술불러오기|스킬사용',rename_chat:'대화제목변경|채팅이름바꿔|채팅제목변경',extra_tool:'전문도구|추가기능호출',installed_apps:'설치목록|깔린프로그램|설치된앱',
 plan:'계획세우기|작업계획|계획짜',step_done:'단계완료|단계마치기',read_tool_result:'도구결과더보기|실행결과이어읽기',cloud_review:'외부검토|교차검증|다른AI검토',
 windows:'창목록|열린창|떠있는창',focus:'창전환|창앞으로|창활성화',look:'화면확인|화면갈무리|스크린샷|화면캡처|화면캡쳐|화면봐',click:'왼쪽클릭|좌클릭|한번눌러',double_click:'더블클릭|두번눌러|두번클릭',right_click:'우클릭|오른쪽클릭|보조클릭',type:'문자입력|타이핑|글자입력',key:'키입력|단축키누르기|키보드조작',scroll:'스크롤|휠내려|화면내려',drag:'드래그|끌어다놓기|끌어서옮겨',
 open_app:'프로그램실행|앱열어|어플실행|어플켜|앱띄워',open_file:'파일열기|문서열어|파일열어',open_page:'페이지열기|사이트띄워',find_file:'파일탐색|파일찾아|파일검색|문서찾기',record_screen:'화면녹화|스크린레코딩|화면녹화해|화면영상으로찍어',discover_tools:'도구찾기|사용가능한기능|사용가능한도구',app_script:'앱스크립트|프로그램스크립트',wait_for:'나타날때까지기다려|화면대기',ui_steps:'화면자동조작|화면연속조작',do_sequence:'순차실행|연속동작',save_app_note:'앱사용법기억|프로그램사용법저장',
 browser_open:'브라우저열기|누리집|웹페이지열어|홈페이지띄워|사이트접속',browser_read:'탭내용읽기|브라우저읽기|현재페이지읽기',browser_click:'링크클릭|웹버튼눌러',browser_type:'웹입력|검색창에입력',browser_key:'브라우저단축키|웹키입력',browser_scroll:'페이지내려|웹스크롤',browser_back:'이전페이지|브라우저뒤로|뒤로가기',browser_wait_for:'로딩대기|페이지기다려',browser_media:'동영상재생|영상틀어|음악재생',browser_preview:'사이트미리보기|웹미리보기',browser_capture:'페이지캡처|웹갈무리|페이지캡쳐',
 calc:'산수|계산해|연산해|셈해|사칙연산',analyze_table:'표계산|표합계|합계내줘|표분석|가계부계산|매출집계',make_xlsx:'엑셀|엑쎌|엑셀시트|xlsx|스프레드시트|스프레드쉬트|스프레드싯',make_ppt:'피피티|파워포인트|발표자료|슬라이드제작|프리젠테이션|프레젠테이션|ppt',canvas:'캔버스|대시보드|시각화',
 service_search:'서비스검색|연결서비스찾기|주소록|전화번호부|전자우편|이메일|스케쥴|스케줄|구글달력|지메일|구글드라이브|노션|깃허브',service_call:'서비스호출|연동서비스사용',service_repeat:'서비스반복|연동작업반복',plugin_list:'플러그인목록|연결목록',plugin_search:'플러그인검색|확장기능찾기',plugin_call:'플러그인호출|확장기능실행',
 schedule_add:'리마인더|알림설정|알람맞춰|알림걸어|일정예약|예약추가|정기작업|반복작업|알람설정',schedule_list:'예약목록|알림목록|알람목록|예약조회|예약보여',schedule_remove:'예약취소|알림해제|알람꺼|예약삭제|알람취소',
 unlock_app:'잠금해제|앱잠금풀어',find_free_tool:'무료도구|공짜프로그램',generate_image:'이미지생성|그림그려|그림생성|이미지만들어|그려줘',lookup_word:'사전검색|맞춤법확인|단어뜻|표준국어대사전',project_check:'프로젝트검사|코드점검|프로젝트검증',media_convert:'포맷변환|영상변환|미디어변환|음원변환|인코딩',photo_search:'사진검색|이미지찾아|사진찾아',photo_save:'사진저장|이미지다운로드|사진받아',photo_view:'사진열기|이미지보기|사진보여',photo_cutout:'누끼|배경제거|배경지워|배경없애|배경투명',photo_background:'배경교체|배경합성|배경바꿔',
 note:'메모남겨|노트작성|메모해',recall:'기억조회|기억검색|메모리조회|기억꺼내|뭐기억',remember:'기억해|외워|메모리에저장|기억해둬|기억저장',profile:'프로필저장|내정보저장',deploy_site:'사이트배포|웹게시|홈페이지올려',review_result:'결과검토|최종검증',reply:'답변해|대답해',check:'진행점검|완료확인',delegate:'작업위임|하위에이전트|분담해',wait:'잠깐기다려|잠시대기',ask_gemini:'제미나이한테물어|제미나이질문',gemini_code:'제미나이코드검사|제미나이코드검토'
};
export const names=Object.fromEntries(Object.entries(vocabulary).map(([k,v])=>[k,v.split('|')]));
const compact=s=>s.normalize('NFKC').toLowerCase().replace(/\s+/gu,'');
const index=Object.entries(names).flatMap(([id,words])=>words.map(w=>[compact(w),id])).sort(([a],[b])=>b.length-a.length);
export function matchFeatures(input){
 const raw=String(input??''),found=scan(raw),plain=meaning(raw);
 // 원문에서 찾은 것이 먼저이고, 표준 말로 바꾼 문장에서 더 찾은 것을 뒤에 붙입니다(최대 5개).
 return plain===raw?found:[...new Set([...found,...scan(plain)])].slice(0,5);
}
function scan(raw){
 if(raw.length>2000||/하지\s*마|지\s*말|지\s*마(?:세요|요)?(?:\s|$|[.!])|말고|금지|하지않|안\s*해|취소하지/.test(raw))return [];
 const text=compact(raw.replace(/https?:\/\/\S+|[^\s]+[\\/][^\s]+|["“][^"”]*["”]|\x60[^\x60]*\x60|'[^']*'/gu,' '));
 const plain=text.replace(/(화면|파일|사진|페이지|문서|배경|이미지|사이트|알람|알림|기억|창|링크|앱|예약|채팅|이름)(?:을좀|를좀|을|를|좀)/gu,'$1').replace(/(을|를)좀/g,'');
 const found=[];
 for(const [alias,id] of index){
   if(!text.includes(alias)&&!plain.includes(alias))continue;
   if(found.some(([s,k])=>k===id||s.includes(alias)))continue;
   found.push([alias,id]);
   if(found.length===5)break;
 }
 return found.map(([,id])=>id);
}
export function featureHint(text,allowed){
 const ids=matchFeatures(text).filter(id=>allowed(id));
 return ids.length?'\n한국어 표현에 대응하는 기능 후보 (실행 지시 아님, 원문과 권한 우선) '+ids.map(id=>names[id][0]+'='+id).join(', '):'';
}
