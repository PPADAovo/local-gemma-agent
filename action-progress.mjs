// Progress text describes the observable action. Raw arguments remain in diagnostic logs.
import {gmailActivity} from './gmail-outcome.mjs';
import {toolLabel} from './work-progress.mjs';

// Use operation identifiers from the executor. Never render raw service names or argument values.
const providers=new Map(Object.entries({
 gmail:'Gmail',google_calendar:'Google 캘린더',google_contacts:'Google 주소록',google_drive:'Google Drive',
 github:'GitHub',notion:'Notion',slack:'Slack',outlook_email:'Outlook',outlook_calendar:'Outlook 일정',
 google_docs:'Google 문서',google_sheets:'Google 스프레드시트',google_slides:'Google 프레젠테이션',
 dropbox:'Dropbox',onedrive:'OneDrive',youtube:'YouTube'
}));
const operations=new Map(Object.entries({
 get:'조회',list:'목록 조회',read:'읽기',search:'검색',find:'검색',fetch:'조회',lookup:'조회',query:'조회',
 create:'생성',add:'추가',insert:'추가',update:'수정',modify:'변경',edit:'편집',replace:'교체',set:'설정',rename:'이름 변경',
 delete:'삭제',remove:'제거',archive:'보관',restore:'복구',move:'이동',copy:'복사',upload:'업로드',download:'다운로드',
 send:'발송',post:'게시',publish:'게시',deploy:'배포',share:'공유',invite:'초대',approve:'승인',merge:'병합',
 cancel:'취소',reply:'답장',forward:'전달',mark:'표시',apply:'적용',export:'내보내기',import:'가져오기',
 open:'열기',close:'닫기',check:'검사',build:'빌드',run:'실행',start:'시작',stop:'중지',connect:'연결'
}));
const subjects=new Map(Object.entries({
 event:'일정',calendar:'캘린더',email:'메일',attached_email:'첨부 메일',file:'파일',folder:'폴더',label:'라벨',
 message:'메시지',thread:'대화',draft:'초안',issue:'이슈',pull_request:'풀 리퀘스트',pr:'풀 리퀘스트',
 page:'페이지',document:'문서',spreadsheet:'스프레드시트',sheet:'시트',presentation:'발표 자료',slide:'슬라이드',
 contact:'연락처',comment:'댓글',task:'작업',channel:'채널',attachment:'첨부 파일',repository:'저장소',branch:'브랜치'
}));
export function serviceActivity(name,args={}){
 const path=String(name||'').trim();
 const mail=gmailActivity({tool:'plugin_call',path,args});
 if(mail)return mail;
 if(path==='gmail.inbox_cleanup'){
   if(args?.mode==='preview')return 'Gmail 메일 정리 미리보기';
   if(args?.mode==='apply')return 'Gmail 메일 정리 적용';
 }
 const match=/^([\w-]+)\.(?:batch_)?([a-z]+)(?:_([a-z_]+))?$/i.exec(path);
 if(!match)return '연결 서비스 요청';
 const [,service,verb,what='']=match;
 const provider=providers.get(service)||'연결 서비스';
 const operation=operations.get(verb);
 if(!operation)return provider+' 요청';
 const subject=subjects.get(what)||subjects.get(what.replace(/s$/,''));
 return [provider,subject,operation].filter(Boolean).join(' ');
}
const codeFile=/\.(?:[cm]?js|jsx|ts|tsx|py|cs|cpp|c|h|rs|go|java|ps1|sh)\b/i;
const object=noun=>noun+((noun.at(-1)?.charCodeAt(0)-0xac00)%28===0?'를':'을');
function fileRole(value){
 const source=String(value||'').replace(/\\/g,'/');
 if(/(?:^|\/)tests?\/|[.-](?:test|spec)\.[a-z]+\b/i.test(source))return /watch|시계/i.test(source)?'시계 검증 항목':'검증 항목';
 if(/watch[-_]kinematics/i.test(source))return '시계의 움직임';
 if(/watch[-_]physics/i.test(source))return '시계 부품의 물리적 관계';
 if(/watch[-_]model/i.test(source))return '시계 구조';
 if(/\.(?:css|scss|sass)\b/i.test(source))return /watch|시계/i.test(source)?'시계 디자인':'화면 디자인';
 if(/(?:^|\/)graphics\.[a-z]+\b|\.(?:html|vue|svelte)\b/i.test(source))return '화면을 구성하는 코드';
 if(/\.(?:png|jpe?g|webp|gif|bmp|svg)\b/i.test(source))return '이미지';
 if(/\.(?:json|ya?ml|toml|ini)\b/i.test(source))return '데이터 파일';
 if(codeFile.test(source))return '코드 구성';
 return '파일 내용';
}
function destination(value){
 try{return new URL(String(value)).hostname.toLowerCase()==='github.com'?'깃허브':'사이트';}catch{return '사이트';}
}
function commandParts(command){
 const commands=[];let words=[],word='',quote='';
 const flush=()=>{if(word){words.push(word);word='';}};
 for(let i=0;i<command.length;i++){
  const c=command[i];
  if(c==='`'&&i+1<command.length){word+=command[++i];continue;}
  if(quote){
   if(c===quote){if(command[i+1]===quote){word+=c;i++;}else quote='';}
   else word+=c;
  }else if(c==='"'||c==="'")quote=c;
  else if(/[;|&\r\n]/.test(c)){flush();if(words.length)commands.push(words);words=[];}
  else if(/\s/.test(c))flush();
  else word+=c;
 }
 flush();if(words.length)commands.push(words);
 return commands;
}
function firstArgument(args,withValue){
 for(let i=0;i<args.length;i++){
  if(args[i]==='--')return args[i+1]||'';
  if(withValue.has(args[i])){i++;continue;}
  if(!args[i].startsWith('-'))return args[i];
 }
 return '';
}
function nodeMode(args){
 for(let i=0;i<args.length;i++){
  const arg=args[i];
  if(arg==='--'||!arg.startsWith('-')||['-e','--eval','-p','--print'].includes(arg)||/^--(?:eval|print)=/.test(arg))break;
  if(arg==='--test'||arg.startsWith('--test='))return 'test';
  if(arg==='--check'||arg==='-c')return 'check';
  if(['-r','--require','--import','--loader','--experimental-loader','--conditions','-C','--input-type','--inspect-port'].includes(arg))i++;
 }
 return '';
}
// Only describe recognized commands. A script name or the model's plan does not prove what ran.
function describeCommand(parts){
 const [file,...args]=parts,exe=file.replace(/\\/g,'/').split('/').at(-1).replace(/\.(?:exe|cmd)$/i,'').toLowerCase();
 const text=parts.join(' '),role=fileRole(text);
 const mode=exe==='node'?nodeMode(args):'';
 const packageCommand=['npm','pnpm','yarn'].includes(exe)?firstArgument(args,new Set(['--prefix','--workspace','-w','--userconfig','--cwd'])):'';
 const packageTask=packageCommand==='run'?args[args.indexOf('run')+1]:packageCommand;
 if(mode==='test'||exe==='pytest'||exe==='cargo'&&args[0]==='test'||packageTask==='test')return /watch|시계/i.test(text)?'시계 동작 검사':'동작 검사';
 if(mode==='check')return '코드 문법 확인';
 const git=exe==='git'?firstArgument(args,new Set(['-C','-c','--git-dir','--work-tree','--namespace','--config-env','--exec-path'])):'';
 if(git==='show')return '기존에 저장된 '+role+' 확인';
 if(git==='diff')return role+'의 변경 내용 비교';
 if(git==='status')return '저장소에서 바뀐 파일 확인';
 if(git==='log')return '저장소의 변경 이력 확인';
 if(git==='clone')return '저장소 가져오기';
 if(git==='fetch'||git==='pull')return '저장소의 최신 변경 내용 가져오기';
 if(git==='push')return '원격 저장소에 변경 내용 올리기';
 if(git==='commit')return '저장소에 변경 내용 기록';
 if(['rg','grep','select-string'].includes(exe))return role+'에서 필요한 부분 찾기';
 if(['get-content','cat','type'].includes(exe))return role+' 확인';
 if(['get-childitem','ls','dir'].includes(exe))return '폴더의 파일 목록 확인';
 if(['remove-item','rm','del','erase'].includes(exe))return '항목 삭제';
 if(['copy-item','cp','copy'].includes(exe))return '항목 복사';
 if(['move-item','mv','move'].includes(exe))return '항목 이동';
 if(['set-content','add-content','out-file'].includes(exe))return '파일 쓰기';
 if(exe==='rename-item')return '항목 이름 변경';
 if(exe==='new-item')return '항목 생성';
 if(['install','ci'].includes(packageCommand)||exe==='pip'&&args[0]==='install')return '패키지 설치';
 if(packageTask==='build')return '프로젝트 빌드';
 return '일반 명령';
}
function commandLabel(action){
 const commands=commandParts(String(action.text||action.command||''));
 const labels=[...new Set(commands.map(describeCommand))];
 if(!labels.length)return '터미널 명령';
 return labels.slice(0,3).join(' · ')+(labels.length>3?' 외 '+(labels.length-3)+'종':'');
}
function normalizedTool(action){
 return String(action.tool==='extra_tool'?action.name||action.options?.name||'':action.tool||'');
}
function actionLabel(action,tool){
 if(tool==='run'||tool==='terminal')return commandLabel(action);
 if(tool==='plugin_call'||tool==='service_call'){
  let args=action.args;
  if(!args&&action.text)try{args=JSON.parse(action.text);}catch{}
  return serviceActivity(action.path||action.name,args);
 }
 if(tool==='browser_media'){
  if(action.text==='play')return '웹페이지 미디어 재생';
  if(action.text==='pause')return '웹페이지 미디어 일시정지';
  return '웹페이지 미디어 상태 조회';
 }
 return toolLabel(tool);
}

const pending={
 list:'폴더에 어떤 파일이 있는지 확인하고 있어요.',find_file:'파일을 찾고 있어요.',
 delete:'파일 삭제 요청을 처리하고 있어요.',rename:'파일 이름 변경을 요청하고 있어요.',
 browser_read:'열린 웹페이지의 내용을 확인하고 있어요.',web_read:'웹페이지의 내용을 읽고 있어요.',
 browser_click:'웹페이지에서 클릭을 요청하고 있어요.',browser_type:'웹페이지에 글자를 입력하고 있어요.',
 browser_key:'웹페이지에 키 입력을 보내고 있어요.',browser_scroll:'웹페이지를 스크롤하고 있어요.',browser_back:'브라우저에서 뒤로 가기를 요청하고 있어요.',
 browser_preview:'웹페이지 미리보기를 요청하고 있어요.',browser_capture:'현재 웹페이지의 모습을 기록하고 있어요.',
 web_search:'웹에서 정보를 찾고 있어요.',photo_view:'사진의 내용을 확인하고 있어요.',open_image:'이미지를 열고 있어요.',
 photo_search:'사진을 찾고 있어요.',photo_save:'사진 저장을 요청하고 있어요.',
 photo_background:'사진의 배경 편집을 요청하고 있어요.',photo_cutout:'사진에서 피사체와 배경을 분리하고 있어요.',
 generate_image:'이미지 생성을 요청하고 있어요.',media_convert:'사진이나 영상의 형식 변환을 요청하고 있어요.',
 project_check:'프로젝트에 오류가 있는지 검사하고 있어요.',check_js:'코드에 문법 오류가 없는지 확인하고 있어요.',
 look:'현재 화면을 확인하고 있어요.',capture:'현재 화면의 모습을 기록하고 있어요.',
 windows:'열려 있는 창을 확인하고 있어요.',focus:'창 전환을 요청하고 있어요.',open_app:'앱을 열도록 요청하고 있어요.',
 open_file:'파일을 열도록 요청하고 있어요.',click:'화면에 클릭 입력을 보내고 있어요.',double_click:'화면에 더블클릭 입력을 보내고 있어요.',
 right_click:'화면에 오른쪽 클릭 입력을 보내고 있어요.',type:'글자를 입력하고 있어요.',key:'키 입력을 보내고 있어요.',
 scroll:'화면을 스크롤하고 있어요.',drag:'화면에서 드래그하고 있어요.',
 skill:'스킬 사용 방법을 확인하고 있어요.',plugin_search:'연결된 서비스의 기능을 찾고 있어요.',
 installed_apps:'설치된 앱을 확인하고 있어요.',discover_tools:'사용할 수 있는 기능을 확인하고 있어요.',
 make_ppt:'발표 자료를 만들고 있어요.',make_xlsx:'스프레드시트를 만들고 있어요.',analyze_table:'표를 계산하고 있어요.',organize_folder:'폴더를 정리하고 있어요.',calc:'값을 계산하고 있어요.',
 deploy_site:'사이트 게시를 요청하고 있어요.',wait:'지정된 시간 동안 기다리고 있어요.'
};
export function actionProgress(action={}){
 action=action||{};
 const tool=normalizedTool(action);
 if(['read','edit','write'].includes(tool)){
  const verb=tool==='read'?'확인':tool==='edit'?'수정':'저장';
  return object(fileRole(action.path))+' '+verb+'하고 있어요.';
 }
 if(['browser_open','open_url','open_page','show_page'].includes(tool))return destination(action.url||action.text||action.path)+'를 열고 있어요.';
 if(Object.hasOwn(pending,tool))return pending[tool];
 const label=actionLabel(action,tool);
 if(typeof action?.python==='string')return '파이썬으로 처리하고 있어요.';
 if(tool==='run'||tool==='terminal')return (label==='일반 명령'?'':label+' ')+'명령을 처리하고 있어요.';
 if(label==='기타 도구')return '도구의 응답을 기다리고 있어요.';
 return object(label.endsWith('요청')?label:label+' 요청')+' 처리하고 있어요.';
}

// A successful invocation confirms a response, not the intended external effect.
export function actionDone(action={},ok=true){
 action=action||{};
 const tool=normalizedTool(action),label=actionLabel(action,tool);
 if(ok!==true)return label+' 실패 또는 미확인';
 if(tool==='run'||tool==='terminal')return label+' · 명령 응답을 확인했어요';
 return label+' · 응답 확인';
}

// 단계 줄을 펼쳤을 때 "요청" 칸에 보여 줄 내용(2026-12-08): 무엇을 어떻게 시켰는지(명령·경로·주소·누른 요소 등)를 짧게 적습니다.
export function actionRequest(action={}){
 const skip=new Set(['tool','thought','reason','quiet','passive','image','images','cleanImage','__id','approved','confirmed']);
 const lines=[];
 for(const [k,v] of Object.entries(action)){
  if(skip.has(k)||v===undefined||v===null||v==='')continue;
  let text=typeof v==='string'?v:JSON.stringify(v);
  if(text.length>3000)text=text.slice(0,3000)+'…';
  lines.push((k==='command'||k==='text'&&/^(?:run|terminal)$/.test(String(action.tool||''))?'':k+': ')+text);
 }
 return lines.join('\n').slice(0,4000);
}
