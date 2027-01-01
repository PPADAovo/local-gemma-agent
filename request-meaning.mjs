// 말을 바꿔도 같은 명령으로 알아듣기 (2026-12-23, 초안: 제미나이, 검토·재구성: Claude)
// 이 앱은 요청 문장의 낱말로 도구 영역·앱 고르기·읽기 전용 여부를 정합니다. 그래서 "지워줘"는 되는데 "없애줘·지우자"는 안 되고,
// "유튭·멜·30분 이따"는 필요한 도구가 열리지 않았습니다. 여기서 같은 뜻의 말을 표준 말로 바꿔, 판정할 때만 원문과 함께 봅니다.
// - 사용자의 원문, 파일 이름, 도구에 넘기는 값은 바꾸지 않습니다. 결과를 화면이나 모델에게 보여 주지도 않습니다.
// - 삭제·보내기·결제의 승인 판단(trashIntent, service-approval, file-approval)에는 쓰지 않습니다. 넓게 알아듣는 것이 허락이 되면 안 됩니다.
// - 예문을 하나씩 나열하지 않고 "말뿌리 + 끝맺음"으로 만듭니다. 새 말을 더할 때는 아래 FAMILIES에 말뿌리만 넣으세요.

import path from 'node:path';

const MAX=2000;

// ── 1. 건드리면 안 되는 글(따옴표·주소·경로·파일 이름) 가리기 ──
const MASKS=[
  /"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|「[^」\n]*」|`[^`\n]*`|(?<![A-Za-z0-9])'[^'\n]*'/g,
  /(?:https?:\/\/|www\.)[^\s"'<>]+/gi,
  /(?:[A-Za-z]:[\\/]|\\\\|~[\\/]|\.{1,2}[\\/])[^\s"'<>|]+/g,
  /[A-Za-z0-9가-힣_()-]+(?:\.[A-Za-z0-9가-힣_()-]+){0,4}\.(?:[A-Za-z][A-Za-z0-9]{0,4}|7z|3mf|3ds)(?![A-Za-z0-9])/g
];
const OPEN='\uE000',CLOSE='\uE001',DONE='\uE002',SET='\uE003';
function mask(text){
  const kept=[];let out=text.replace(/[\uE000-\uE003]/g,'');
  for(const re of MASKS)out=out.replace(re,m=>{kept.push(m);return OPEN+(kept.length-1)+CLOSE;});
  return {out,kept};
}
const unmask=(text,kept)=>{let out=text;for(let i=0;i<3&&out.includes(OPEN);i++)out=out.replace(/\uE000(\d+)\uE001/g,(_,n)=>kept[Number(n)]??'');return out;};

// ── 2. 오타: 자주 쓰는 3글자 이상 이름에서 글자 하나의 첫소리·가운뎃소리·받침 중 하나만 틀린 것 ──
const NAMES=['다운로드','메모장','유튜브','네이버','지메일','카카오톡','캘린더','바탕화면','스크린샷','파워포인트','브라우저','계산기','그림판','탐색기','프로그램','대시보드','드라이브','디스코드','포토샵','프리미어','인스타그램','스프레드시트','플러그인','휴지통','알람시계'];
const REAL=new Set(['다운로더','유튜버','네이처','그림만','드라이버','프리미엄','이메일','메모지','계산서','휴지통','다운로드','탐색키']);
const parts=ch=>{const c=ch.charCodeAt(0)-0xAC00;return c>=0&&c<11172?[Math.floor(c/588),Math.floor(c%588/28),c%28]:null;};
function oneSlip(a,b){
  let diff=0;
  for(let i=0;i<b.length;i++){
    if(a[i]===b[i])continue;
    const x=parts(a[i]),y=parts(b[i]);if(!x||!y)return false;
    diff+=(x[0]!==y[0])+(x[1]!==y[1])+(x[2]!==y[2]);
    if(diff>1)return false;
  }
  return diff===1;
}
const AFTER_NAME=/^(?:$|폴더|파일|목록|앱|어플|창|에서|에다가?|에게|에|으?로|을|를|이|가|은|는|의|도|만|좀|랑|하고)/;
function fixNames(text){
  return text.replace(/[가-힣]{3,}/g,word=>{
    const hits=NAMES.filter(name=>word.length>=name.length&&!word.startsWith(name)&&oneSlip(word,name)&&!REAL.has(word.slice(0,name.length))&&AFTER_NAME.test(word.slice(name.length)));
    return hits.length===1?hits[0]+word.slice(hits[0].length):word;
  });
}

// ── 3. 시간: "반시간 뒤, 삼십분 이따, 세시, 낼" → 숫자와 표준 말 ──
const HOURS={한:1,두:2,세:3,네:4,다섯:5,여섯:6,일곱:7,여덟:8,여덜:8,아홉:9,열:10,열한:11,열두:12};
const HOUR_WORD='열한|열두|다섯|여섯|일곱|여덟|여덜|아홉|한|두|세|네|열';
const SINO={일:1,이:2,삼:3,사:4,오:5,육:6,칠:7,팔:8,구:9};
const sino=word=>{const [ten,one]=word.includes('십')?word.split('십'):['',word];return (word.includes('십')?(ten?SINO[ten]:1)*10:0)+(one?SINO[one]:0);};
const LATER='뒤|후|있다가?|이따가?|지나서';
// 예약 시간을 읽는 쪽에서도 씁니다. 시간 표현만 바꾸고 나머지 글자는 그대로 둡니다.
export function timeWords(text){
  const value=String(text??'');
  if(!value||value.length>MAX)return value;
  const {out,kept}=mask(value);
  return unmask(spellTime(out),kept);
}
function spellTime(text){
  return text
    .replace(new RegExp('(?<![가-힣])반\\s?시간(?=\\s*(?:'+LATER+'|마다|간격))','g'),'30분')
    .replace(new RegExp('(?<![가-힣])((?:[일이삼사오육칠팔구]?십)?[일이삼사오육칠팔구]?)\\s?(분|초)(?=\\s*(?:'+LATER+'|마다|간격))','g'),(m,n,unit)=>!n||m==='이분'&&!/알람|알림|알려|깨워|예약|실행|시작/.test(text)?m:sino(n)+unit)
    .replace(new RegExp('(?<![가-힣])('+HOUR_WORD+')\\s?시간(?:\\s?반)?(?=\\s*(?:'+LATER+'|마다|간격))','g'),(m,n)=>/반$/.test(m)?HOURS[n]*60+30+'분':HOURS[n]+'시간')
    .replace(/(\d+)\s*시간\s*반(?=\s*(?:뒤|후|있다|이따|지나))/g,(_,n)=>Number(n)*60+30+'분')
    .replace(new RegExp('(?<![가-힣])('+HOUR_WORD+')\\s?시(?=\\s|$|[.,!?~]|에|쯤|까지|부터|반|정각|마다|전|로)','g'),(_,n)=>HOURS[n]+'시')
    .replace(/(\d+(?:\.\d+)?)\s*(초|분|시간)\s*(?:있다가?|이따가?|지나서|지나면)(?:에)?(?![가-힣]*(?:는|던)\s)/g,'$1$2 뒤')
    .replace(/(?<![가-힣])(?:낼|냴|내일모래)(?=\s|$|까지|부터|\d|아침|오전|오후|저녁|밤)/g,m=>m==='내일모래'?'모레':'내일')
    .replace(/(?<![가-힣])(?:날마다|하루에\s?한\s?번씩?|(?:매일같이))/g,'매일')
    .replace(/(?<![가-힣])(아침|저녁|점심|밤|새벽)마다/g,'매일 $1');
}

// ── 4. 이름씨: 같은 것을 가리키는 다른 말 ──
const HAS=(re,text)=>re.test(text);
function nouns(text){
  let t=text
    .replace(/(?:다운|내려)\s?받은\s*(?:파일\s*)?(?:폴더|것들?|거|파일들?)/g,m=>/파일|것|거/.test(m)&&!/폴더/.test(m)?'다운로드 폴더 파일':'다운로드 폴더')
    .replace(/받은\s*파일\s*폴더|다운\s?폴더|다운로드함|download(?:s)?\s*폴더/gi,'다운로드 폴더')
    .replace(/다운로드\s?(?:방|칸|디렉[토터]리)|다운\s?디렉[토터]리/g,'다운로드 폴더').replace(/디렉[토터]리/g,'폴더').replace(/쓰레기통/g,'휴지통')
    .replace(/바탕\s화면/g,'바탕화면').replace(/모니터\s*(?:화면)?|스크린(?!\s?[샷숏])/g,'화면').replace(/레코딩/g,'녹화').replace(/리네임|rename/gi,'이름 변경')
    .replace(/(?:타입|유형|형식|확장자|종류|카테고리|포맷)\s?(?:별로?|대로)|끼리끼리/g,'종류별로').replace(/하루도\s*빠짐없이|평일\s*주말\s*(?:다|모두|전부)?/g,'매일')
    .replace(/인공지능/g,'AI').replace(/깃\s?헙|깃헙브|(?<![A-Za-z])github/gi,'깃허브').replace(/비디오/g,'영상').replace(/디코(?=\s|$|를|에|로)/g,'디스코드').replace(/컴터|피씨|(?<![A-Za-z])pc(?![A-Za-z])/gi,'컴퓨터').replace(/회신/g,'메일 답장').replace(/(?<!뉴스\s?)기사(?!님)/g,'뉴스 기사').replace(/일기\s?예보/g,'날씨').replace(/미열람|안\s?본|확인\s?안\s?한/g,'안 읽은')
    .replace(/엑쎌|액셀|엑셀시트|엑샐|스프레드\s?(?:시트|쉬트)/g,'엑셀')
    .replace(/노트\s?패드|메모\s장|notepad/gi,'메모장')
    .replace(/유튜?브|유투브|유튭|유툽|(?<![A-Za-z])youtube/gi,'유튜브')
    .replace(/카톡|까톡|카카오\s톡/g,'카카오톡')
    .replace(/피디에프/g,'pdf').replace(/파워\s?포인트|파포(?!인)|피피티|발표\s?덱|발표본|pptx|프[레리]젠테이션|발표\s?자료/gi,'발표 ppt')
    .replace(/지멜|쥐메일|구글\s?메일|(?<![A-Za-z])gmail/gi,'지메일').replace(/이멜|전자\s?우편|이\s?메일|(?<![A-Za-z])e-?mail/gi,'메일')
    .replace(/(?:편지|받은\s?편지)함/g,'메일함')
    .replace(/노콰|녹와(?=해|\s|$)/g,'녹화').replace(/날시|날쒸/g,'날씨').replace(/캡쳐|켑처|켑쳐|캡춰|캡쳐|갈무리|스샷|스크린\s?[샷숏]/g,'화면 캡처')
    .replace(/(?:화면\s*(?:을|를)?\s*){2,}캡처/g,'화면 캡처')
    .replace(/스케[쥴줄]/g,'일정').replace(/(?<![가-힣])달력/g,'캘린더').replace(/누리집|홈피/g,'사이트').replace(/에러|버그/g,'오류')
    .replace(/파일\s?(?:명|이름)|제목명/g,'파일 이름').replace(/몇\s?일/g,'며칠').replace(/리스트/g,'목록');
  // 뜻이 갈리는 말은 함께 나온 말을 보고 바꿉니다.
  if(!HAS(/체육관|헬스|운동|트레이너|근력|다이어트|레슨/,t))t=t.replace(/(?<![A-Za-z가-힣])(?:피티|PT|(?:발표\s*)?슬라이드(?!\s*쇼))(?=\s|$|를|을|로|좀|파일|하나|한|만)/g,'발표 ppt');
  if(!HAS(/가방|끈|어깨|배낭|메고/,t))t=t.replace(/(?<![가-힣])멜(?=\s|$|을|로|이|함|좀|온|안|보)/g,'메일');
  if(HAS(/자료|소식|뉴스|동향|트렌드|유행|이슈/,t))t=t.replace(/(?<![가-힣])(?:요즘|요새|근래|최신)(?!\s?최근)/g,'최근');
  else if(HAS(/정보|리포트|보고서|기술|업계|시장|모델|제품/,t))t=t.replace(/(?<![가-힣])(?:요즘|요새|근래|최신|최근)(?=\s)/g,'최근 자료');
  return t;
}

// ── 5. 끝맺음과 말뿌리 ──
// 끝맺음을 먼저 "…줘"로 맞춘 뒤(지워죠·지워줄래·지워 주실 수 있나요 → 지워줘), 말뿌리를 표준 말로 바꿉니다.
// "아/어"로 끝나는 글자(받침 없고 ㅏㅐㅑㅓㅔㅕㅘㅙㅝㅞ). 동사를 하나씩 적지 않고 글자 모양으로 알아봅니다: 추려·꾸며·빚어·걸어·묶어 …
const OPEN_VOWEL='['+Array.from({length:19},(_,i)=>[0,1,2,4,5,6,9,10,14,15].map(v=>String.fromCharCode(0xAC00+(i*21+v)*28)).join('')).join('')+']';
// 띄어 썼을 때는 동사가 분명한 글자만 봅니다("이거 봐줘", "뭐있나 봐줘"의 거·나는 동사가 아님).
const POLITE=new RegExp('(?:('+OPEN_VOWEL+')(?<![거나게데네래개대서])|([해헤햬어아여려워와겨켜꿔춰쳐써펴떠놔내줘]) )(?:'+[
  '줘(?:라|요|봐|잉|용|욥|염)?','주라(?:고|니까)?','죠','쥬','줭','쥐','줬으면(?:\\s*(?:좋겠|해|한)[가-힣]*)?','주면\\s*(?:좋겠|돼|안)[가-힣]*','주(?:세|쎄)[요여용염유]','주십시[오요]','주삼','주셈','줄래[요용]?','줄랭','주실래요?','주시겠(?:어요|습니까)','주시(?:면|길)[가-힣\\s]{0,14}','주[실시]\\s*수\\s*있[가-힣]{1,4}','줄\\s*수\\s*있[가-힣]{1,4}','달라(?:고|니까)?','다오',
  '봐(?:줘(?:라|요)?|줄래|라|요|봐|주라)?','보(?:자|셈|세요)','버려(?:줘|라)?','버리자','놔(?:줘|줄래|라|봐|주라)?','놓아(?:줘|라)','둬(?:줘|라)?'
].join('|')+')(?=\\s|$|[.,!?~ㅋㅎㅠㅜ]|\\uE000)','g');
const JO=/(해|워|려|켜|꿔|들어|열어|넣어|찾아)조(?=\s*(?:$|[.!?~]))/g; // "해조"처럼 끝에 온 "조"만. "해조류"·"조사"는 그대로 둡니다.
const NEG=/지\s?(?:마(?![가-힣])|마[요세라시]|말[고아자라]|않|못)|하지\s?마|(?:안|못)\s?(?:하|해|돼|되|할)|금지|필요\s?없/;
// 까닭·방법·사실을 묻는 말. "~해줄 수 있나요?"는 앞에서 이미 "…줘"로 바뀌어 여기 걸리지 않습니다.
const ASKS=/(?:^|\s)(?:왜|어떻게|뭐|뭘로?|무엇|어디|몇|누구|어째서|어떡해|언제|누가|무슨)(?=\s|$|야|지|임|예요|인가|을|를|에|로)|방법|하는\s*법|뜻이|차이(?:가|는|점)|[었았했졌갔왔됐]\s?(?:어|지|나|니|냐|는지|는데|나요|어요|습니까)\s*\??\s*$|(?:된|한|운|은|던)\s*(?:거|것)(?:야|임|이야|인가)\s*\??\s*$/;
const DOC=/엑셀|ppt|pdf|문서|표(?:로|를|\s|$)|보고서|파일|그래프|차트|가계부|일정표|계획|목록|이력서|자소서|포스터|코드|프로그램|스크립트|대본|초안|한글|워드|\uE000/i;
const FILEY=/파일|배경|폴더|문서|메모|메일|사진|이미지|영상|동영상|기록|캐시|목록|항목|데이터|첨부|바탕화면|다운로드|앱|프로그램|일정|예약|알람|채팅|\uE000/;
const APPY=/앱|어플|프로그램|카카오톡|크롬|디스코드|스팀|포토샵|블렌더|파이썬|노드|게임|플러그인|확장|드라이버|폰트|글꼴|줌|한글|오피스|브라우저|클로드|챗?지피티|제미나이|\b(?:vs\s?code|obs|node|python|git|chrome|zoom|steam|discord)\b/i;
const MEDIA=/노래|음악|곡(?![가-힣])|플리|플레이리스트|브금|bgm|영상|동영상|라디오|팟캐스트|뮤비|영화|드라마/i;
const WEB=/유튜브|네이버|사이트|페이지|웹|링크|주소|구글|지메일|인스타|깃허브|다음|쿠팡|크롬|브라우저/;
const FORMAT=/(?:pdf|워드|docx|엑셀|xlsx|csv|jpg|jpeg|png|webp|mp3|mp4|gif|wav|한글|hwpx?|txt|텍스트|이미지|음원)\s*(?:파일)?(?:으?로)\s/;
const STOP='(?=\\s*(?:$|[.,!~;)\\n]|ㄱ+|ㅋ|ㅎ|ㅠ|ㅜ|\uE000|좀|제발|부탁|빨리|당장|바로|지금|얼른)|\\s+(?:그리고|그다음|그런\\s*다음|이제|다음))';
const JOIN='(?:고(?=\\s+(?!싶|있|나|난|계))|(?:서|고서|고나서|고\\s나서)(?=\\s)|(?:은|ㄴ)?\\s*(?:다음|뒤|후)(?:에)?(?=\\s))';
// link: "지워" 꼴, stem: "지우" 꼴, noun: "삭제(하다)" 꼴. need가 있으면 그 말이 함께 나올 때만 바꿉니다.
const FAMILIES=[
  {to:'프로그램 종료해줘',need:/크롬|브라우저|창(?:\s|$|을|들|도|만)|앱|어플|프로그램|프로세스|메모장|엑셀|한글|워드|디스코드|카카오톡|게임|스팀|엣지|탐색기/,not:/알람|알림|노래|음악|소리|불(?:\s|$)|녹화|화면/,link:'꺼|닫아|종료해|강제종료해|죽여',stem:'끄|닫|종료하',noun:'종료|강제종료'},
  {to:'합쳐줘',link:'합쳐|병합해|머지해|이어\\s?붙여|(?:합본|하나|한\\s?파일)(?:으)?로\\s*(?:묶어|만들어|뭉쳐)',stem:'합치|병합하',noun:'병합|머지'},
  {to:'화면 캡처해줘',need:/화면/,not:/\d+\s*(?:초|분)|영상|녹화/,link:'찍어|캡처해|캡처|따|찰칵해|(?:사진|이미지)(?:으로|로)\\s*(?:저장해|남겨)',stem:'찍',noun:'캡처'},
  {to:'화면 녹화해줘',need:/화면|스크린/,also:/\d+\s*(?:초|분)|영상|녹화/,link:'찍어|녹화해|담아|따|기록해|돌려|걸어',stem:'찍|녹화하|따',noun:'녹화|기록'},
  {to:'틀어줘',need:MEDIA,not:/녹화|파일|업로드|\uE000/,link:'틀어|들려|켜|재생해|돌려|걸어|올려|나오게\\s?해',stem:'틀|들려주|재생하',noun:'재생'},
  {to:'지워줘',need:/\uE000/,link:'치워',stem:'치우'},
  {to:'정리해줘',need:/폴더|파일|바탕화면|다운로드|사진|메일|문서|목록|책갈피|북마크|탭/,link:'정리해|정리헤|정돈해|치워|청소해|분류해|분리해|구분해',stem:'정리하|정돈하|치우|청소하|분류하|분리하|구분하',noun:'정리|정돈|분류|분리'},
  {to:'정리해줘',need:/(?:종류|날짜|확장자|이름|월|주제|크기)별(?:로)?/,link:'모아|묶어',stem:'모으|묶'},
  {to:'지워줘',need:FILEY,link:'지워|없애|없에|날려|버려|제거해|삭제해|비워|파기해|폐기해|밀어|(?:휴지통(?:으로|에)\\s*(?:보내|넣어|버려|옮겨|던져))',stem:'지우|없애|날리|버리|제거하|삭제하|비우|파기하|밀',noun:'삭제|제거|파기|폐기'},
  {to:'변환해줘',need:new RegExp(FORMAT.source,'i'),link:'바꿔|변환해|변경해|전환해|컨버팅해|컨버트해|내보내',stem:'바꾸|변환하|전환하|내보내',noun:'변환|전환|컨버팅'},
  {to:'변환해줘',need:new RegExp('\\uE001[^\\uE000]{0,12}'+FORMAT.source,'i'),link:'만들어|뽑아|저장해',stem:'만들|뽑'},
  {to:'바꿔줘',link:'바꿔|바꺼|변경해|교체해|갈아',stem:'바꾸|변경하|교체하',noun:'변경|교체'},
  {to:'만들어줘',need:/초안|틀|양식|개요|뼈대|목차/,link:'잡아|짜|써',stem:'잡|짜'},
  {to:'만들어줘',need:DOC,link:'짜|뽑아|꾸며|꾸려|그려|써|작성해|작업해|세팅해|구성해|빚어|파',stem:'짜|뽑|꾸미|구성하',noun:'작업|세팅|구성|작성'},
  {to:'만들어줘',link:'만들어|만드러|맹글어|맨들어|제작해|생성해',stem:'만들|만드|제작하|생성하',noun:'제작|생성'},
  {to:'고쳐줘',need:/오류|문제|고장|코드|사이트|앱|안\s?[돼되]|깨[져진지]/,link:'잡아|해결해|손봐|디버깅해|패치해|바로잡아|수리해',stem:'잡|해결하|손보',noun:'해결|디버깅|패치|수리'},
  {to:'고쳐줘',link:'고쳐|코쳐|곤쳐|고처|손봐|수정해|보수해|수리해|바로잡아',stem:'고치|손보|수정하',noun:'수정'},
  {to:'설치해줘',need:APPY,link:'깔아|설치해|받아|다운\\s?받아|다운로드해|다운해|인스톨해',stem:'깔|설치하|다운받',noun:'설치|다운로드'},
  {to:'열어줘',need:WEB,link:'가|들어가|접속해|이동해|연결해|띄워|켜|열어',stem:'가|들어가|접속하|이동하|띄우|켜|열',noun:'접속|이동'},
  {to:'열어줘',link:'열어|띄워|띠워|켜|실행해|실행시켜|가동해|불러|불러와|틀어|오픈해',stem:'열|띄우|켜|실행하|실행시키',noun:'실행|오픈|가동'},
  {to:'보내줘',link:'보내|쏴|부쳐|전송해|발송해|전달해',stem:'보내|쏘|부치|전송하|발송하|전달하',noun:'전송|발송'},
  {to:'추가해줘',need:/일정|약속|예약|캘린더|회의|미팅|기념일|생일|할\s?일|\d\s?시/,link:'잡아|넣어|등록해|추가해|적어|올려|박아|기입해|기록해',stem:'잡|넣|등록하|추가하',noun:'등록|추가'},
  {to:'저장해줘',need:/\uE000|파일로|폴더에|바탕화면에|저장/,link:'저장해|남겨|세이브해|담아',stem:'저장하|남기',noun:'저장'},
  {to:'그려줘',link:'그려',stem:'그리(?!고)'},
  {to:'잘라줘',need:/영상|동영상|사진|이미지|\uE000|앞부분|뒷부분|구간/,link:'잘라|컷해|트리밍해|잘러',stem:'자르|컷하',noun:'컷|트리밍'},
  {to:'조사해줘',need:/자료|동향|트렌드|시장|사례|통계|논문|최근/,link:'찾아|알아|뒤져|검색해|서치해|조사해|리서치해|수집해|모아',stem:'찾|알아보|조사하|검색하',noun:'조사|리서치|검색|서치'},
  {to:'찾아줘',link:'찾아|뒤져|검색해|서치해|알아',stem:'찾|검색하|알아보',noun:'검색|서치'},
  {to:'요약해줘',need:/메일|뉴스|기사|글|문서|핵심|내용|회의|영상|\uE000/,link:'추려|간추려|훑어|요약해',stem:'추리|간추리|요약하',noun:'요약'},
  {to:'알려줘',link:'알려|말해|가르쳐|갈쳐|읊어',stem:'알리'}
];
// 뜻이 하나뿐인 "이름씨+하다". 문장 끝에 이름씨만 와도 명령으로 봅니다("노트북 가격 비교", "화면 녹화").
const DO='강제\\s?종료|종료|병합|머지|추출|푸[시쉬]|커밋|스캔|진단|파악|축소|확대|리사이징|회전|취소|해제|조회|대조|체크|정리|편집|요약|번역|비교|분석|계산|검색|조사|설치|실행|삭제|저장|복사|이동|변환|압축|백업|녹화|캡처|예약|등록|추가|수정|변경|교정|검토|확인|점검|작성|생성|제작|업로드|다운로드|전송|발송|재생|정렬|분류|복구|브리핑|해석|추천|측정|최적화|배포|테스트|검사|인쇄|스캔';
const END_NOUN=new RegExp('('+DO+')\\s*(?:을|를)?\\s*(?:좀\\s*)?(?:해(?:라|요|봐|주|봐라)?|하(?:자|셈|삼|시오|세요|십시오|라고|라니까|고\\s*싶어(?:요)?|기)|ㄱ+|고고|부탁(?:해|해요|드려요|드립니다|합니다)?|요망|바람|바랍니다|시작|진행|(?:해\\s*)?(?:주|줘))?\\s*(?=$|[.,!?~\\n;])','g');
const JOIN_NOUN=new RegExp('('+DO+')\\s*(?:을|를)?\\s*(?:하고|해서|한\\s*(?:다음|뒤|후)(?:에)?)(?=\\s)(?!\\s*(?:싶|있|나서\\s*왜))','g');
const built=FAMILIES.map(f=>{
  const before='(?<![가-힣])(?<!(?:안|못)\\s)';
  const rules=[
    // 지워줘 / 지워 / 지워버려 (끝맺음은 앞에서 "줘"로 맞춰 둠)
    new RegExp(before+'(?:'+f.link+')\\s?줘'+'(?![가-힣])','g'),
    new RegExp(before+'(?:'+f.link+')(?:라|라고|요|야지|야겠다)?'+STOP,'g'),
    new RegExp(before+'(?:'+f.stem+')(?:자|셈|세요|십시오|시오|래|ㄹ래|기|라고|고\\s*싶어(?:요)?)'+STOP,'g'),
    new RegExp(before+'(?:'+f.stem+')'+JOIN,'g'),
    new RegExp(before+'(?:'+f.link+')(?:서|다가)(?=\\s)','g')
  ];
  return {...f,rules};
});
const FUTURE={지울래:'지워줘',없앨래:'없애줘',만들래:'만들어줘',보낼래:'보내줘',열래:'열어줘',고칠래:'고쳐줘',바꿀래:'바꿔줘'};

// "메모장열어줘", "파일지워", "메일보내줘"처럼 붙여 쓴 말을 띄웁니다. 앞이 아래 낱말이거나 을/를일 때만.
const verbs=[...new Set(FAMILIES.flatMap(f=>[...f.link.split('|'),...f.stem.split('|').map(x=>x.replace(/\(.*/,'')+'기')]))].filter(v=>/^[가-힣]{2,}$/.test(v)&&!/^캡처/.test(v)).sort((a,b)=>b.length-a.length);
const GLUED=new RegExp('(메모장|유튜브|네이버|지메일|메일|카카오톡|크롬|화면|파일|폴더|사진|영상|노래|음악|일정|약속|예약|알람|알림|이름|코드|오류|엑셀|ppt|pdf|표|가계부|문서|보고서|창|앱|탭|사이트|링크|브라우저|그림판|계산기|탐색기|설정|자료|뉴스|(?<=[가-힣])[을를])(?='+verbs.join('|')+')','g');
const RENAME=/(이름[^\uE000\n]{0,8}\uE000\d+\uE001\s*(?:으)?로)\s*(?=$|[.!~])/g;

function clause(part,whole){
  let t=part.replace(/\s*좀(?=\s|$|[.!?~]|해|부탁)/g,' ')
    .replace(/([가-힣]{2})\s?부탁(?:해(?:요|줘)?|드려요|드립니다|드릴게요?|할게요?|합니다)?(?=\s*(?:$|[.!?~]))/g,(m,x)=>/[을를기]$/.test(x)?x.slice(0,-1)+(x.endsWith('기')?'기':' 해줘'):x+'해줘')
    .replace(/([가-힣]{2})\s?(?:시작|진행)\s?해줘/g,(m,x)=>x.endsWith('기')?x:x+'해줘')
    .replace(GLUED,'$1 ').replace(RENAME,'$1 바꿔줘').replace(POLITE,(m,a,b)=>{const x=a||b;return x==='놔'||x==='둬'?m:x+'줘';}).replace(JO,'$1줘').replace(/(?<![가-힣])[가-힣]{1,3}래(?=\s*(?:$|[.!?~]))/g,m=>FUTURE[m]??m);
  if(/(?:^|\s)(?:왜|어떻게|어째서)(?=\s|$|야|지|임)/.test(t)||ASKS.test(t)&&!/[가-힣]줘/.test(t))return t;
  // 하지 말라는 말이 든 마디는 그 앞뒤를 나눠, 시킨 일만 바꿉니다("지우지 말고 따로 모아줘").
  const cut=/^(.*?(?:말고|말아줘|않고|대신)[,\s]+)([\s\S]+)$/.exec(t);
  if(cut&&NEG.test(cut[1]))return cut[1]+clause(cut[2],whole);
  if(NEG.test(t))return t;
  t=t.replace(JOIN_NOUN,'$1해줘 그리고').replace(END_NOUN,'$1해줘');
  const done=[]; // 표준 말은 자리표로 넣어 두고 끝에 채웁니다. 뒤 규칙이 다시 바꾸지 않게("틀어줘"가 "열어줘"로, "그리고"의 '그리'가 그림으로 읽히던 문제).
  for(const f of built){
    if(f.need&&!f.need.test(whole)||f.also&&!f.also.test(whole)||f.not&&f.not.test(whole))continue;
    const to=f.to.startsWith('화면 ')?f.to.slice(3):f.to;
    const put=(more='')=>{done.push(to+more);return DONE+(done.length-1)+SET;};
    f.rules.forEach((re,i)=>{t=t.replace(re,()=>put(i===3||i===4?' 그리고':''));});
    if(f.noun)t=t.replace(new RegExp('(?<![가-힣])(?:'+f.noun+')\\s*(?:을|를)?\\s*(?:해줘|해(?=\\s*(?:$|[.!?~]))|하자|하셈|좀(?=\\s*$)|ㄱ+|부탁[가-힣]*)','g'),()=>put());
  }
  return t.replace(/\uE002(\d+)\uE003/g,(_,n)=>done[Number(n)]).replace(/프로그램(?:을|를)?\s+프로그램/g,'프로그램');
}

// 묻는 말로 시키는 조회: 날씨와 값
function lookups(text,asked=text){
  let t=text;
  if(!/날씨/.test(t)&&/(?<![가-힣])비\s?(?:와|오|올까|온대|많이\s*와)\s*(?:나요?|냐|니|려나|요|는지|지)?\s*(?:\?|$|알려)|눈\s?(?:와|올까|온대)\s*(?:\?|$)|몇\s*도(?:야|지|임|니|나|예요|인가|까지|쯤|\s*\?|\s*$)|우산\s*(?:필요|챙|가져|들고)|(?:춥|추워|더워|덥)[가-힣]{0,3}\s*(?:\?|$)|기온|미세\s?먼지|(?:뭐|어떻게)\s*입(?:지|을까|어야)|(?:맑|흐[려리]|춥|덥)[가-힣]{0,2}(?:\s|\?|$)/.test(t))t+=' 날씨 알려줘';
  // "30분짜리 알람", "30분 카운트다운", "8시마다", "루틴"
  if(/\d+\s*(?:초|분|시간)/.test(t)&&/타이머|카운트\s?다운|알람|알림|울리|소리\s?나/.test(t)&&!/(?:뒤|후|마다)/.test(t))t+=' '+/\d+\s*(?:초|분|시간)/.exec(t)[0]+' 뒤에 알람 맞춰줘';
  else if(/\d+\s*(?:초|분|시간)\s*(?:뒤|후)/.test(t)&&/(?:알람|알림|타이머|알려줘|말해줘|깨워줘|불러줘)[.!?~\s]*$/.test(t))t+=' 알람 맞춰줘';
  if(/용량|무거운|기가|큰\s?파일/.test(t)&&/찾|스캔|검색|뽑|순(?:서|으로)|어딨|어디|뭐\s?있|차지|잡아먹/.test(t)&&/파일|용량/.test(t)&&!/어떻게|방법|명령어|사진|이미지|큰 파일 찾아줘/.test(t))t+=' 큰 파일 찾아줘';
  if(/누끼|배경/.test(t)&&/따|제거|날려|없애|지워|투명|빼/.test(t)&&/줘(?=\s|$|[.!?~])/.test(t)&&!/배경\s?음악|배경화면|사진 배경지워줘/.test(t))t+=' 사진 배경지워줘';
  if(/답장/.test(t)&&!/메일|카카오톡|문자|댓글|디스코드/.test(t))t+=' 메일 답장';
  // "문구 좀 바꿀 수 있어?"처럼 '좀'을 붙여 물으면 부탁입니다. '좀' 없이 물으면 할 수 있는지 묻는 말일 수 있어 그대로 둡니다.
  if(/(?:^|\s)좀\s[^?\n]{0,20}수\s?있(?:어|나|니|냐|음|을까)[가-힣]{0,2}\s*\??\s*$/.test(asked)&&!/줘(?=\s|$|[.!?~])/.test(t))t+=' 해줘';
  if(/(?:문서|사진|영상|음악|이미지)(?:이?랑|하고|과|와|,)\s*(?:문서|사진|영상|음악|이미지)[^.\n]{0,12}(?:나눠|따로|구분|분리)/.test(t)&&!/종류별로/.test(t))t+=' 종류별로';
  if(!/매일|매주/.test(t)&&/\d{1,2}\s*시\s*마다|루틴/.test(t))t+=' 매일 예약';
  if(!/가격|최저가/.test(t)&&/얼마(?:야|임|에|나|지|예요|인가|쯤|\s*\?|\s*$)|(?:젤|제일|가장|더)\s*(?:싼|저렴)|싸게\s*(?:파|사|살)|시세|가격선|가격대|금액대|가성비|견적\s*비교/.test(t)&&
     !/\d\s*[-+*×÷/]\s*\d|합계|총|평균|수량|단가|영수증|매출|정산|용량|크기|길이|파일|폴더|엑셀|표|시간|잔액|사용량|한도|토큰|남[았은]|더하|빼|곱|나누|플러스|마이너스|합(?:치|쳐|하면|해서|산)|(?:다|전부|모두|싹)\s*해서|지출|수입|가계부|용돈|월급|썼|쓴\s|벌었|냈/.test(t))t+=' 가격 알려줘';
  if(!/계산/.test(t)&&(/^\s*\d[\d,.]*\s*(?:[-+*×÷/]|더하|빼|곱하|나누|플러스|마이너스)/.test(t)||/얼마|몇|더하|곱하|나누/.test(t))&&/(?<![\d.-])\d[\d,.]*\s*(?:[-+*×÷/]|더하기|빼기|곱하기|나누기|플러스|마이너스)\s*\d/.test(t)&&!/\d{2,4}[-/]\d{1,2}[-/]\d{1,2}/.test(t))t+=' 계산해줘';
  return t;
}

// 판정용 표준 문장. 바꿀 것이 없으면 원문과 같습니다.
export function meaning(text){
  let value=String(text??'');
  // 앱이 뒤에 붙인 첨부 글은 자료입니다. 사용자가 직접 쓴 말만 봅니다.
  const attached=value.search(/\s*(?:\[첨부 (?:파일|자료)|📎\s*첨부)/);
  if(attached>0)value=value.slice(0,attached);
  if(!value.trim()||value.length>MAX)return value;
  const {out,kept}=mask(value.normalize('NFC'));
  const base=nouns(spellTime(fixNames(out)));
  const whole=base+(kept.some(k=>/^(?:https?:|www\.)/i.test(k))?' 주소':'');
  const done=base.split(/(?<=[.!?\n])(?=\s|$)|(?<=\n)/).map(part=>clause(part,whole)).join('');
  return unmask(lookups(done,out),kept).replace(/[ \t]{2,}/g,' ').trim();
}
// 원문과 표준 문장을 함께 봅니다. 원래 되던 말이 표준 문장 때문에 안 되는 일이 없게, 둘 중 하나라도 맞으면 됩니다.
let last=['',''];
export function said(text){
  const value=String(text??'');
  if(last[0]!==value)last=[value,meaning(value)];
  return last[1]===value.trim()?value:value+'\n'+last[1];
}

// 마지막에 시킨 일만 볼 때 씁니다. "장바구니를 열고 상품을 확인해 줘"의 '열고'는 앱을 고르라는 말이 아닙니다.
export const mainAsk=text=>said(text).replace(/[가-힣]+줘 그리고/g,' ');

// 동사가 처음 보는 말이어도 "…줘"로 끝나면 시킨 일입니다. 여기에 없는 동사는 무언가를 바꾸는 일로 봅니다.
const READS=/(?:^(?:봐|들어|정해|골라|알아|도와|세어|긁어)|알려|말해|설명해|가르쳐|보여|읽어|읊어|요약해|추려|간추려|번역해|해석해|비교해|대조해|따져|분석해|찾아|뒤져|검색해|조사해|확인해|체크해|살펴|훑어|검토해|추천해|계산해|브리핑해|평가해|답해|이해해|생각해)\s?줘$/;
const orders=text=>[...meaning(text).matchAll(/[가-힣]+\s?줘(?![가-힣])/g)].map(m=>m[0]);
export const asksDoing=text=>orders(text).some(w=>!/(?:^(?:봐|도와|들어)|알려|말해|설명해|가르쳐|보여|읊어|답해|이해해|생각해)\s?줘$/.test(w));
export const wantsChange=text=>orders(text).some(w=>!READS.test(w));

// 작업 전에 표시할 접근 후보를 계산합니다. 파일 시스템 조회나 권한 부여는 호출부의 책임입니다.
const ACCESS_REFERENCE=/"([^"\r\n]+)"|'([^'\r\n]+)'|`([^`\r\n]+)`|“([^”\r\n]+)”|(?<![\p{L}\p{N}_:/\\])((?:(?:[A-Za-z]:[\\/]|\\\\|\/|\.{1,2}[\\/]|[\p{L}\p{N}_.-]+[\\/])[^\s"'`“”<>|?*;,]*|[\p{L}\p{N}_-][\p{L}\p{N}_.-]*\.[A-Za-z][A-Za-z0-9]{0,9}(?:에서|으로|에다가|에|을|를)?)(?![\p{L}\p{N}_.-]))/gu;
const WINDOWS_ABSOLUTE=/^(?:[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/;
const READ_PATH=/읽|열어|열기|열고|열어서|조회|목록|요약|번역|비교|분석|살펴|확인|검토|\b(?:read|open|list|review|summari[sz]e|compare|inspect)\b/i;
const EDIT_PATH=/수정|고쳐|고치|편집|변경|교체|(?:파일|폴더)\s*정리|이름\s*바꿔|\b(?:edit|fix|modify|update|replace|rename)\b/i;
const WRITE_PATH=/저장|내보내|내보내기|써\s*줘|쓰기|작성|만들|생성|제작|출력|\b(?:save|write|export|create|generate|build)\b/i;
const COPY_PATH=/복사|\bcopy\b/i;
const FILE_SUBJECT=/파일|폴더|디렉터리|문서|소스|코드|로컬|\b(?:files?|folders?|director(?:y|ies)|source|code|local)\b/i;
const FILE_OUTPUT=/파일로|로컬|문서|스프레드시트|엑셀|\b(?:files?|pdf|csv|xlsx|docx|pptx|local)\b/i;
const FILE_CREATION=/파일\s*(?:(?:하나|한\s*개)\s*)?[을를]?\s*(?:새로\s*)?(?:만들|생성|제작|작성|써\s*줘|쓰기)/;
const PROJECT_SUBJECT=/(?:(?:선택한|현재|이)\s*(?:프로젝트|작업\s*폴더)|프로젝트\s*(?:폴더|코드|소스|에|에서|로|를)|\b(?:selected|current|this)\s+(?:project|workspace)\b)/i;
const ATTACHMENT_SUBJECT=/첨부|\battach(?:ed|ments?)\b/i;
const NAMED_LOCATION=/바탕\s*화면|다운로드\s*폴더|문서\s*폴더|지정한\s*폴더|\b(?:desktop|downloads folder|documents folder)\b/i;
const APP_CONTEXT=/^\s*(?:\[첨부\s*(?:파일|자료)|📎\s*첨부|\[(?:웹(?:\s*(?:응답|검색))?|검색)\s*(?:결과|응답)\])/m;

function accessAction(text){
  const actions=[[READ_PATH,['read']],[EDIT_PATH,['read','write']],[WRITE_PATH,['write']]];
  const first=actions.map(([pattern,permissions])=>({at:text.search(pattern),permissions})).filter(action=>action.at>=0).sort((a,b)=>a.at-b.at)[0];
  return first?.permissions;
}

function accessPath(value){
  if(typeof value!=='string'||!value||/[\u0000-\u001f]/.test(value))return null;
  const format=WINDOWS_ABSOLUTE.test(value)?path.win32:path.posix;
  return format.isAbsolute(value)?{format,full:format.resolve(value)}:null;
}

// "폴더(C:\\작업\\앱)의 코드"처럼 괄호 안에 적은 경로는 짝이 없는 닫는 괄호에서 끝납니다. 이름에 든 괄호("보고서(최종)")는 짝이 맞으므로 그대로 둡니다.
// (2026-12-26: "에이전트)의"까지 폴더 이름으로 읽어 회의실이 요청을 보내지 못함)
function openEnd(value){
  const pair={')':'(',']':'[','}':'{'},stack=[];
  for(let i=0;i<value.length;i++){
    if('([{'.includes(value[i]))stack.push(value[i]);
    else if(pair[value[i]]&&stack.pop()!==pair[value[i]])return i;
  }
  return value.length;
}
function accessReferences(request){
  return [...request.matchAll(ACCESS_REFERENCE)].flatMap(match=>{
    const [,double,single,tick,curly,bare]=match;
    const after=request.slice(match.index+match[0].length);
    let value=double??single??tick??curly??bare,particle='';
    if(bare){
      const cut=openEnd(value),tail=value.slice(cut+1);
      value=value.slice(0,cut).replace(/[.,:!]+$/u,'');
      particle=tail.match(/^(?:에다가|에서|으로|에|을|를)/u)?.[0]??'';
      const suffix=cut<match[0].length?'':value.match(/(?:에다가|에서|으로|에|을|를)$/u)?.[0];
      if(suffix&&(/^(?:에다가|에서|으로)$/.test(suffix)||accessAction(after.split(/[\r\n.!?;]/,1)[0]))){
        particle=suffix;
        value=value.slice(0,-suffix.length);
      }
    }
    if(!accessPath(value)&&!/^(?:\.{1,2}[\\/]|[\p{L}\p{N}_.-]+[\\/])|\.[A-Za-z][A-Za-z0-9]{0,9}$/u.test(value))return [];
    return [{value,particle,at:match.index,end:match.index+match[0].length}];
  });
}

export function planFolderAccess({request='',projectRoot,defaultWorkspace,attachments=[],mode='local',selectedFolder}={}){
  // 요청 원문만 받습니다. 앱에서 함께 넘긴 첨부는 경로 필드만 읽습니다.
  const raw=String(request??'');
  const contextAt=raw.search(APP_CONTEXT);
  const text=(contextAt<0?raw:raw.slice(0,contextAt)).replace(/(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s"'`<>]+/gi,match=>' '.repeat(match.length));
  const selected=accessPath(selectedFolder);
  const project=accessPath(projectRoot),workspace=accessPath(defaultWorkspace);
  const candidates=new Map();
  let needsLocation=false;
  const add=(location,kind,permissions,reason)=>{
    const {format,full}=location;
    const key=kind+'\0'+(format===path.win32?full.toLowerCase():full);
    const candidate=candidates.get(key)??{path:full,kind,permissions:[],reasons:[]};
    candidate.permissions=[...new Set([...candidate.permissions,...permissions])].sort();
    if(!candidate.reasons.includes(reason))candidate.reasons.push(reason);
    candidates.set(key,candidate);
  };
  for(const attachment of attachments){
    const location=accessPath(typeof attachment==='string'?attachment:attachment?.original??attachment?.path);
    if(location)add(location,'file',['read'],'앱에 등록된 첨부 파일 읽기');
  }

  const refs=accessReferences(text);
  const actionText=refs.reduceRight((input,{at,end})=>input.slice(0,at)+' '.repeat(end-at)+input.slice(end),text);
  const writes=WRITE_PATH.test(actionText),edits=EDIT_PATH.test(actionText),reads=READ_PATH.test(actionText);
  const hasAttachment=candidates.size>0;
  const projectRequested=PROJECT_SUBJECT.test(actionText);
  const namedLocation=NAMED_LOCATION.test(actionText);
  const existingSubject=FILE_SUBJECT.test(actionText);
  const attachmentRequested=ATTACHMENT_SUBJECT.test(actionText);
  const localOutput=writes&&(/저장|내보내|\b(?:save|export)\b/i.test(actionText)||FILE_OUTPUT.test(actionText)||FILE_CREATION.test(actionText)||refs.length>0||projectRequested);
  const copying=COPY_PATH.test(actionText);
  const sameFolder=mode==='local'&&writes&&/(?:같은|동일한|그)\s*(?:폴더|디렉터리)|\b(?:the\s+)?same\s+(?:folder|directory)\b/i.test(actionText);
  const requestInputs=[];
  let explicitWrite=false,explicitRead=false;
  for(const [i,ref] of refs.entries()){
    const before=text.slice(refs[i-1]?.end??0,ref.at).split(/[\r\n.!?;]/).at(-1);
    const after=ref.particle+text.slice(ref.end,refs[i+1]?.at??text.length).split(/[\r\n.!?;]/,1)[0];
    const source=/\bfrom\s*$/i.test(before)||copying&&/^\s*에서/.test(after);
    const destination=/\b(?:to|into)\s*$/i.test(before)||/^\s*(?:에다가|으로|에)\s*(?=$|저장|내보내|쓰|만들|생성|복사)/.test(after);
    const leading=before.match(/\b(?:read|open|edit|fix|review|list|write|save|create|export|copy)\s*(?:the\s+)?$/i)?.[0];
    const editInPlace=refs.length===1&&!writes&&EDIT_PATH.test(after)&&!PROJECT_SUBJECT.test(after)&&!NAMED_LOCATION.test(after);
    const permissions=source||COPY_PATH.test(leading??'')?['read']:destination&&(writes||copying)?['write']:editInPlace?['read','write']:
      accessAction(leading??'')??accessAction(after)??accessAction(before)??(refs.length===1?accessAction(actionText):undefined);
    if(!permissions)continue;
    const isWrite=permissions.includes('write'),isRead=permissions.includes('read');
    explicitWrite||=isWrite;
    explicitRead||=isRead;
    let location=accessPath(ref.value);
    const sameOutput=sameFolder&&isWrite&&!isRead&&!location&&requestInputs.length===1;
    const defaultOutput=!isRead&&!project&&mode==='local'&&workspace&&!namedLocation&&!sameOutput&&!/^\.\.[\\/]/.test(ref.value);
    const base=sameOutput?requestInputs[0]:project??(defaultOutput?null:selected);
    if(!location&&base){
      const {format,full}=base;
      const relative=format===path.win32?ref.value:ref.value.replaceAll('\\','/');
      const resolved=format.resolve(full,relative),within=format.relative(full,resolved);
      if(within!=='..'&&!within.startsWith('..'+format.sep)&&!format.isAbsolute(within))location={format,full:resolved};
    }
    if(!location){
      if(defaultOutput)add(workspace,'folder',['write'],'새 파일의 기본 저장 위치');
      else needsLocation=true;
      continue;
    }
    const kind=/[\\/]$/.test(ref.value)||/^\s*(?:폴더|디렉터리|directory|folder)/i.test(after)?'folder':
      /(?:^|\s)(?:파일|file)\s*$/i.test(before)||/^\s*(?:파일|file\b)/i.test(after)||location.format.extname(location.full)?'file':'folder';
    add(location,kind,permissions,isRead?(isWrite?'요청에 지정된 대상 읽기 및 수정':'요청에 지정된 입력 읽기'):'요청에 지정된 위치에 저장');
    if(isRead){
      const full=kind==='folder'?location.full:location.format.dirname(location.full);
      if(!requestInputs.some(input=>input.full===full))requestInputs.push({...location,full});
    }
  }

  const inputFolder=project??selected;
  const projectInput=!explicitRead&&(projectRequested&&edits||!attachmentRequested&&!hasAttachment&&(projectRequested&&reads||inputFolder&&(reads||edits)&&/소스|코드|\b(?:source|code)\b/i.test(actionText)));
  if(projectInput){
    if(inputFolder){
      const label=project?'선택한 프로젝트':'직접 선택한 폴더';
      add(inputFolder,'folder',edits?['read','write']:['read'],label+(edits?' 읽기 및 수정':' 읽기'));
    }else needsLocation=true;
  }else if(!explicitRead&&(reads||edits)&&!hasAttachment&&(attachmentRequested||existingSubject&&(!localOutput||FILE_SUBJECT.test(actionText.split(WRITE_PATH,1)[0])))){
    const location=selected??(mode==='local'?project:null);
    if(location&&!attachmentRequested)add(location,'folder',edits?['read','write']:['read'],edits?'선택한 폴더에서 대상 읽기 및 수정':'선택한 폴더에서 대상 읽기');
    else needsLocation=true;
  }
  if(localOutput&&!explicitWrite){
    if(sameFolder&&requestInputs.length===1){
      add(requestInputs[0],'folder',['write'],'요청에 지정된 입력과 같은 폴더에 결과 저장');
    }else if(namedLocation){
      if(selected)add(selected,'folder',['write'],'직접 선택한 폴더에 결과 저장');
      else needsLocation=true;
    }else if(project)add(project,'folder',['write'],'선택한 프로젝트에 결과 저장');
    else if(mode==='local'&&workspace&&!projectRequested)add(workspace,'folder',['write'],'새 파일의 기본 저장 위치');
    else if(selected)add(selected,'folder',['write'],'직접 선택한 폴더에 결과 저장');
    else needsLocation=true;
  }
  return {candidates:[...candidates.values()],needsLocation};
}

// ── 6. 짧은 말: 멈춤, 다시, 계속. 문장 전체가 그 말일 때만 봅니다 ──
// 군말(아까, 하던 거, 작업, 좀, 해줘 …)을 걷어 냈을 때 멈춤·다시·계속 낱말만 남아야 합니다. "비가 멈춰서 다행이다"는 다른 말이 남아 걸리지 않습니다.
const WORDS={
  resume:'계속|이어서|이어가?|마저|재개|나머지도?',
  retry:'(?:맨|처음|첨)(?:단계)?(?:부터|으로)|다시|또한번|한번만?더?|재시도|리트라이|재실행|재도전|새로|retry|again|ektl',
  stop:'홀드|브레이크|(?:일시)?정지|(?:더이상)?(?:진행|실행|작업)하지마|그만|멈춰|멈춤|멈추(?:라고|라니까|자)?|중단|중지|올?스[톱탑]|취소|관둬|때려치워|stop'
};
const FILLER='아까|방금|지금|이제|잠깐만?|잠시만?|일단|제발|당장|빨리|얼른|그냥|그대로|아니|야|혹시|거기서?부터|여기서?부터|(?:멈춘|끊긴|중단된|하던|남은)(?:데|곳|부분)?서?부터|'+
  '(?:하던|했던|하는|하고있는|도는|돌아가는|돌던|실패한|안된|끊긴|멈춘|멈춰둔|중단된|중단한|남은|방금한)|(?:거|것|그거|이거|그것|이것|일|작업|단계|부분|실행|요청|명령|결과|지점|전부|모두|다|데|곳)(?:을|를|은|는|도|이|가|부터|에서부터|에서)?|여기서|더이상|(?:실행|진행|작업)?중(?:인|이던)|아|별로네|망했네|망함|리셋하고|초기화하고|바로|멈췄던|끊어둔|멈춰놓은|걸어|굴려|뽑아|'+
  '(?:이상하게|잘못)됐네|이제됐어|줄수있(?:어|나|나요|을까|음|니)|엎고|(?:취소|중단|중지|그만|스톱|스탑)하고|돌려|시도|실행|진행|처리|시작|완료|끝내|작업|이어|시켜|가자?|고고|ㄱ+|꺼|버려|좀|'+
  '해(?:줘|봐|죠|줭|라|요|주라|주세요|줄래|봐줘)?|하(?:자|라고|라니까|세요|셈|고|던)|줘|줄래|주라|주세요|주면돼|봐줘?|라|도돼|돼|부탁(?:해|해요|드려요)?|홰|요|자|둬|만|를|을';
const only=kind=>new RegExp('^(?:'+WORDS[kind]+'|'+FILLER+')+$');
const FITS={resume:new RegExp('^(?:'+[WORDS.resume,WORDS.retry,FILLER].join('|')+')+$'),retry:only('retry'),stop:only('stop')};
const HASCORE=Object.fromEntries(Object.entries(WORDS).map(([k,v])=>[k,new RegExp('(?:'+v+')')]));
const bare=text=>String(text??'').normalize('NFC').toLowerCase().replace(/[\s.!?~,ㅋㅎㅠㅜ]+/g,'');
function shortKind(text){
  const t=bare(text);
  if(!t||t.length>24)return '';
  // "작업 다 됐어?", "계속 해도 돼?"는 묻는 말입니다. 물음표가 있으면 부탁하는 끝맺음(줄래, 줄 수 있어)일 때만 봅니다.
  if(/[?？]\s*$/.test(String(text))&&!/(?:줄래|줄랭|할래|볼래|주라|줄수있|주실|줘)/.test(t))return '';
  // "됐어"와 "끝내"는 그 말만 했을 때만 멈춤입니다. "다 됐어"는 끝났다는 말, "빨리 끝내줘"는 서둘러 마치라는 말입니다.
  if(/^(?:아니|그냥|이제|그만|여기서|야)*(?:됐어|끝내(?:줘|자)?)$/.test(t))return 'stop';
  if(/^(?:이거|그거|그건|이건)?하지(?:마|말)(?:세요|라|아|고|라고)?$/.test(t)||/^(?:지금)?(?:하는|도는|돌아가는|(?:실행|진행)중인)?(?:거|것|작업|실행)(?:을|를)?(?:바로|당장)?(?:꺼|끄|끊어)(?:줘|버려|자|라)?$|^(?:여기서|여기까지만?)(?:컷|끊어|끝)(?:해|줘|내)?$/.test(t))return 'stop';
  for(const kind of ['resume','retry','stop'])if(HASCORE[kind].test(t)&&FITS[kind].test(t))
    return kind==='retry'&&/멈춘|멈췄던|멈춰둔|끊긴|끊어둔|중단된|중단한/.test(t)?'resume':kind; // "멈춘 데부터 다시"는 처음부터가 아니라 이어서 하라는 말입니다.
  return '';
}
export const wantsStop=text=>shortKind(text)==='stop';
export const wantsRetry=text=>shortKind(text)==='retry';
export const wantsResume=text=>shortKind(text)==='resume';
