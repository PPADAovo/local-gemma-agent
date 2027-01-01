// 실행 1회에만 유효한 기록. 모델의 계획·설명·승인·기존 대화는 기록을 만들 수 없습니다.
import path from 'node:path';
import fs from 'node:fs/promises';
import {actionDone} from './action-progress.mjs';
import {assertServiceResult,serviceVerb,serviceVerbs,serviceTargetIds} from './service-results.mjs';
import {isRestore} from './gmail-outcome.mjs';
import {batchReceipt} from './service-receipts.mjs';
import {watchPaths} from './task-guards.mjs';

export const GMAIL_RECEIPT=Symbol('gmail-specific outcome');
export const REPEAT_ACTION=Symbol('validate batch response');
const native={
  write:'save create edit', edit:'save edit', delete:'delete', rename:'rename move', restore:'restore',
  photo_save:'save', photo_background:'edit', photo_cutout:'edit', media_convert:'convert',
  make_xlsx:'save create edit', make_ppt:'save create edit', canvas:'save create', generate_image:'create',
  capture:'capture', browser_capture:'capture', record_screen:'record', deploy_site:'publish',
  open_file:'open', open_image:'open', browser_open:'open move', open_page:'open', open_url:'open', show_page:'open',
  open_app:'open run', close_windows:'close', focus:'focus', schedule_add:'schedule', schedule_remove:'cancel delete',
  rename_chat:'rename', save_app_note:'save', remember:'save', note:'save', profile:'save', run:'run', terminal:'run', run_js:'run',
  click:'click', double_click:'click', right_click:'click', browser_click:'click', type:'type', browser_type:'type',
  key:'click type', browser_key:'click type', scroll:'scroll', browser_scroll:'scroll', drag:'drag',
  app_script:'run', blender_python:'run', ui_steps:'click', gemini_code:'run', browser_media:'media'
};
const service=a=>a.tool==='plugin_call'||a.tool==='service_call';
function object(raw){
  if(typeof raw==='string')try{raw=JSON.parse(raw);}catch{return {};}
  return raw&&typeof raw==='object'?raw:{};
}
function canonical(a){
  return a.tool==='extra_tool'?{...a,...a.options,tool:a.name||a.options?.name}:a;
}
function operations(a){
  if(a.tool==='analyze_table')return a.save_as?['save','create','edit']:[];
  if(!service(a))return Object.hasOwn(native,a.tool)?native[a.tool].split(' '):[];
  const name=String(a.path||a.name||''),verb=serviceVerb(name);
  if(!Object.hasOwn(serviceVerbs,verb))return [];
  const types=serviceVerbs[verb].split(' ');
  if(/(?:calendar|event)/.test(name)&&types.includes('create'))types.push('schedule');
  return types;
}
const uiAction=tool=>/^(?:browser_)?(?:click|double_click|right_click|key|type|ui_steps)$/.test(tool);
const shell=tool=>tool==='run'||tool==='terminal';
const localFile=tool=>/^(?:write|edit|delete|rename|restore|photo_save|make_xlsx|make_ppt|canvas|open_file|read)$/.test(tool);
function failedResult(r){
  return r.ok===false||r.success===false||r.failed===true||r.isError===true||Boolean(r.error)||
    (r.exitCode!=null&&Number(r.exitCode)!==0)||/^(?:error|failed|failure|cancelled|rejected|pending|partial|queued)$/i.test(r.status);
}
// 읽은 파일이나 웹 문서의 본문은 실행 상태가 아닙니다. 서비스와 묶음 조작은 전용 판정기를 사용합니다.
export function validateExecution(action,result){
  const a=canonical(action),t=a.tool;
  if(a[REPEAT_ACTION]){a[REPEAT_ACTION](result);return result;}
  if(service(a))return assertServiceResult(a.path||a.name||'',result,a.args||a.text);
  if(!Object.hasOwn(native,t)||t==='ui_steps')return result;
  const data=object(result),text=typeof result==='string'?result.trim():String(data.report||'');
  // 검사를 통과하지 못해도 어댑터가 확인한 결함과 저장 경로는 다음 수정에 필요합니다.
  if((t==='app_script'||t==='blender_python')&&data.ok===false){
    const report=typeof data.report==='string'?data.report.trim():'';
    const warnings=Array.isArray(data.warnings)?data.warnings.filter(w=>typeof w==='string').join(' / '):'';
    const reason=report||warnings||(typeof data.error==='string'?data.error.trim():'');
    if(reason)throw Error(actionDone(a,false)+' · '+reason.slice(0,3500));
  }
  if(t==='close_windows'&&/창이?\s*0개/.test(text))throw Error('닫을 대상 창이 0개입니다.');
  // 이미 켜져 있던 프로그램이면 새 창이 없는 것이 정상입니다. 그 창이 실제로 조작 대상이 됐으면 성공입니다.
  const boundExisting=/이미 열려 있던 창이 있습니다/.test(text)&&/조작 대상 창으로 지정함: ".+" \(HWND:[1-9]\d*\)/.test(text);
  if(t==='open_app'&&!boundExisting&&/여는 대신|plugin_search로|새 창은? 뜨지 않|요청만 보냈|새 창을 확인하지 못|창이 나타나지 않/.test(text))
    throw Error('새 앱 창이 열렸는지 확인하지 못했습니다.');
  if((localFile(t)&&(typeof result==='object'||text.startsWith('{'))&&!Object.keys(data).length)||
    (!shell(t)&&/^(?:.*(?:을|를) )?(?:저장|수정|변경|삭제|실행|완료|처리|등록)(?:하지|되지|하지는) (?:못|않)/.test(text))||
    result===false||failedResult(data)||/^((?:작업|저장|실행|처리|등록|수정|삭제|발송|요청|변경|설치|배포)\s*)?(?:실패|오류|모의 실행|취소|failed\b|error\b|false$|dry[ -]?run\b)/i.test(text)||
    /^(?:종료 코드|exit code)\s*:?\s*(?!0\b)[1-9-]/i.test(text)||/^알람 창을 띄우지 못/.test(text)||
    (!uiAction(t)&&!['scroll','browser_scroll','focus','drag'].includes(t)&&(result==null||result===''))){
    throw Error(actionDone(a,false)+' · 실행 결과를 확인하지 못했습니다.');
  }
  return result;
}

// 완료를 표현하는 서술어와 동작을 분리합니다. “제출 버튼을 눌렀습니다”의 동작은 클릭입니다.
const verbs={
  save:'저장|기록|saved',edit:'수정|편집|변경|반영|적용|갱신|업데이트|updated|modified|edited',
  delete:'삭제|제거|폐기|deleted|removed|trashed',restore:'복구|복원|되돌리기|restored',
  rename:'이름\\s*변경|renamed',move:'이동|옮기기|moved',copy:'복사|copied',
  send:'발송|전송|송신|송부|발신|전달|sent|emailed',submit:'제출|신청|접수|결제|구매|주문|submitted|purchased|paid',
  create:'생성|추가|등록|제작|created|added|registered',publish:'배포|게시|발행|공개|deployed|published|posted',
  merge:'병합|merged',share:'공유|shared',invite:'초대|invited',approve:'승인|approved',
  archive:'보관|archived',upload:'업로드|uploaded',download:'다운로드|downloaded',install:'설치|installed',
  schedule:'예약|scheduled',cancel:'취소|해제|cancelled|canceled',connect:'연결|connected',
  run:'실행|구동|executed|launched',build:'빌드|built',open:'열기|접속|opened',close:'닫기|종료|closed',
  click:'클릭|선택|clicked',type:'입력|작성란 기입|typed',capture:'캡처|captured',record:'녹화|recorded',
  convert:'변환|converted',export:'내보내기|exported',import:'가져오기|imported',scroll:'스크롤|scrolled',drag:'드래그|dragged',
  play:'재생|played',pause:'일시정지|paused',test:'통과|passed'
};
const past='(?:[이가을를도]|까지)?\\s*(?:(?:정상적으로|성공적으로|모두|진행|처리)\\s*)?(?:했|하였|해\\s*두었|해\\s*뒀|해\\s*드렸|됐|되었|됨|함|완료|성공|마쳤|끝냈|끝났|마무리했)';
const ko=new RegExp('('+Object.values(verbs).join('|')+')'+past,'gi');
const english=new RegExp('\\b('+Object.values(verbs).flatMap(v=>v.split('|')).filter(v=>/^[a-z]+$/.test(v)).join('|')+')\\b','gi');
const irregular={send:/보냈|보내드렸|보내졌/,delete:/지웠|지워졌|비웠/,move:/옮겼|옮겨졌/,edit:/고쳤|바꿨|바뀌었/,create:/만들었|만들어졌|만들어\s*드렸/,open:/열었|열렸|띄웠/,close:/닫았|닫혔/,click:/눌렀/,upload:/올렸/,download:/내려받았/};
const byWord=new Map(Object.entries(verbs).flatMap(([op,words])=>words.split('|').map(w=>[w.replace('\\s*',''),op])));
function asserted(sentence,match){
  const before=sentence.slice(0,match.index),after=sentence.slice(match.index+match[0].length);
  if(/^(?:나요|습니까|는가)\s*(?:[?？]|$)/.test(after))return false;
  if(/(?:^|[\s,.:!?을를이가])(?:안|못)\s*$/.test(before)||
     /(?:not|never|no|wasn't|wasn’t|hasn't|failed to|couldn't)\s+(?:been\s+)?$/i.test(before))return false;
  return !/^(?:다면|을 때|는지|는가|다고|했다고|라고|하려면|하지|될|할|\s*(?:여부|되(?:지|면)|해(?:야|도)|하(?:지|려면|면)|예정|조건|알림|버튼|문구|메시지|예시|하지 않|되지 않|하지 못|되지 못|실패|불가|미확인|확인 불가|할 수 없))/.test(after);
}
const informal=Object.entries(irregular).map(([op,re])=>[op,new RegExp(re.source,'g')]);
function claims(sentence){
  const ops=new Set();
  // “설치 완료는 확인되지 않았습니다”는 긍정적인 설치 보고가 아닙니다.
  if(/(?:완료|성공)(?:되지|하지) (?:않|못)|(?:완료|성공)(?:는|를|가| 여부를)?\s*(?:아직\s*)?확인(?:되지|하지|할 수) (?:않|못|없)/.test(sentence))
    sentence=sentence.split(/(?:완료|성공)/)[0];
  // "중복 파일 리스트 생성 완료: a.docx, b.docx"는 파일을 만든 것이 아니라 답에 쓸 목록을 뽑은 것입니다(파일로 저장했다는 말이 없을 때만).
  if(!/파일로|문서로|저장|기록|엑셀|시트/.test(sentence))
    sentence=sentence.replace(/(?:목록|리스트|요약|요약문|분류|초안|문구|질문|결론|브리핑|추천안?|계획)(?:을|를)?\s*(?:생성|추출|작성)(?=\s*(?:을|를)?\s*(?:완료|했|하였|됨|되었|됐|함))/g,' ');
  // "사용자가 12장 구성을 선택함"은 에이전트가 화면을 클릭했다는 말이 아닙니다.
  if(/^\s*(?:사용자|고객|가온씨)\s*(?:님)?(?:이|가|께서)\s/.test(sentence))
    sentence=sentence.replace(/(?:선택|입력|승인|신청|제출|등록)(?=\s*(?:을|를)?\s*(?:했|하였|하셨|함|됨|완료|되었|됐))/g,' ');
  for(const pattern of [ko,english])for(const m of sentence.matchAll(pattern)){
    if(!asserted(sentence,m))continue;
    const op=byWord.get(m[1].toLowerCase().replace(/\s/g,''));
    if(op)ops.add(op);
  }
  for(const [op,re] of informal){
    for(const m of sentence.matchAll(re))if(asserted(sentence,m)){ops.add(op);break;}
  }
  if(/(?:테스트|검사|검증).{0,25}통과(?!하지| 여부)/.test(sentence))ops.add('test');
  if(/(?:모듈|\.[cm]?js).{0,45}(?:로드|임포트|불러오기).{0,30}(?:\bOK|성공|정상|확인함)/i.test(sentence)&&
     !/미확인|못|않|실패|불가|여부|NOT OK/i.test(sentence))ops.add('moduleLoad');
  if(/(?:파일|문서|자료|\.([a-z0-9]{1,9})(?:을|를)|\d+개).{0,30}읽(?:었|음|기 완료)/i.test(sentence))ops.add('read');
  return ops;
}
const generic=/(?:모든|전체|전부|모두|요청|처리|작업|진행|정리|건|개).{0,16}(?:완료|마쳤|끝냈|끝났|처리했|처리됐|처리되었)|^\s*(?:완료(?:했습니다|했어요|됐습니다|되었습니다)?|처리했습니다|다 했습니다|끝냈습니다|마쳤습니다|done|completed)\s*[.!]*$/i;
const proseOnly=input=>/번역|영작|문구|예문|예시|대사|소설|문장.{0,8}(?:다듬|바꿔|교정)|(?:코드|스크립트|메일|이메일|편지|답장|초안).{0,6}(?:작성|써\s*줘|써줘|보여)/.test(input)&&
  !/(?:실제로|(?:발송|보내|실행|저장|적용|수정|삭제|올려|제출|배포).{0,4}(?:해|줘|하라))/.test(input);
const connected=new RegExp('('+Object.values(verbs).join('|')+')(?:하고|한 뒤|한 후| 및 )(?!\\s*(?:싶|있|계시|하려|말고))','gi');
function clauses(sentence){
  // 동작을 나눠 “원본을 읽고 사본을 저장”에서 각각 다른 파일 이름과 건수를 비교합니다.
  if(!claims(sentence).size)return [sentence];
  // “a.mjs 구문 검사, b.mjs 모듈 로드 OK, 테스트 37개 통과”의 파일과 개수는 각각 별개입니다.
  return sentence.replace(/((?:구문|문법)\s*검사|모듈\s*(?:로드|임포트)\s*(?:OK|성공|확인함))\s*,\s*(?=[^,]{0,90}(?:모듈\s*(?:로드|임포트)|테스트))/gi,'$1\n')
    .replace(/읽고\s+/g,'읽었습니다\n').replace(connected,'$1했습니다\n').split('\n');
}
function sentences(answer){
  return String(answer).replace(/```[\s\S]*?(?:```|$)|^>.*$|“[^”]*”|「[^」]*」|["'][^"'\n]*["'](?=\s*(?:라고|라는|이라고|이라는))/gm,'')
    .replace(/^(?:📄|↩|▶|☐).*$/gm,'').replace(/[*`]/g,'').split(/(?:[.!?。](?=\s|$)|[\n;])+/).filter(s=>s.trim()).flatMap(clauses);
}
function count(sentence){
  // “7번 폴더에서 5개 중 2개”에서 실행 수는 2개입니다. 순번과 전체 모수는 세지 않습니다.
  const numbers={한:1,두:2,세:3,네:4,다섯:5};
  let total=0;
  for(const match of sentence.matchAll(/(\d[\d,]*|한|두|세|네|다섯)\s*(개|건|통|명|회|장|번|files?\b|tests?\b|items?\b)/gi)){
    const tail=sentence.slice(match.index+match[0].length);
    if(/^\s*(?:중(?:에서)?|가?\s*아니라|가운데|중에|중의)/.test(tail))continue;
    if(match[2]==='번'&&/^\s*(?:째|폴더|파일|문서|항목|행|열|창|탭|버튼|메뉴|방|페이지|단계|그룹)/.test(tail))continue;
    total=Math.max(total,numbers[match[1]]??Number(match[1].replaceAll(',','')));
  }
  return total;
}

// 복합 설치 명령은 마지막 종료 코드만으로 판정할 수 없습니다. 앱의 관리 폴더와
// 작업 폴더 안에서 실제로 바뀐 직접 의존성만 전후 버전과 잠금 파일로 대조합니다.
const npmTarget=/(?:^|[;\r\n])\s*npm(?:\.cmd)?\s+install\s+((?:@[\w.-]+\/)?[\w.-]+)(?=\s*(?:;|$))/ig;
async function packageVersion(dir,name){
  try{
    const pkg=path.join(dir,'node_modules',name);
    const read=async file=>{
      const stat=await fs.lstat(file);
      if(!stat.isFile()||stat.size>8000000||path.resolve(await fs.realpath(file))!==path.resolve(file))throw Error();
      return JSON.parse(await fs.readFile(file,'utf8'));
    };
    const manifest=await read(path.join(pkg,'package.json'));
    const root=await read(path.join(dir,'package.json'));
    const lock=await read(path.join(dir,'package-lock.json'));
    if(manifest.name===name&&typeof manifest.version==='string'&&root.dependencies?.[name]&&
       lock.packages?.['node_modules/'+name]?.version===manifest.version)return manifest.version;
  }catch(error){
    if(error.code==='ENOENT')return null;
  }
  return undefined;
}
async function watchInstall(action,workspace){
  if(!shell(action.tool))return;
  const command=String(action.text||action.command||'');
  if(!/[;\r\n]/.test(command)||/--dry-run|-whatif|--help|\buninstall\b/i.test(command))return;
  const names=[...command.matchAll(npmTarget)].map(m=>m[1]).filter(n=>!n.split('/').some(s=>s==='.'||s==='..'));
  if(names.length!==1)return;
  const dirs=[];
  if(workspace&&path.isAbsolute(workspace))dirs.push(workspace);
  if(process.env.LOCALAPPDATA&&/GemmaBrowserTools/i.test(command)){
    const root=path.join(process.env.LOCALAPPDATA,'GemmaBrowserTools');
    dirs.push(root,path.join(root,'mcp-client'));
  }
  const name=names[0],before=await Promise.all(dirs.map(d=>packageVersion(d,name)));
  return async result=>{
    if(!npmSuccess(String(result)))return;
    for(const [i,dir] of dirs.entries()){
      const version=await packageVersion(dir,name);
      if(version&&before[i]!==undefined&&version!==before[i])return name;
    }
  };
}
const npmSuccess=text=>/^종료 코드 0\b/.test(text)&&/^(?:added|changed) [1-9]\d* packages?\b/im.test(text)&&
  !/npm (?:err!|error\b)|^error\b|dry[ -]?run/im.test(text);
function commandProof(a,text,installed){
  const command=String(a.text||a.command||'').trim(),ops=[];
  if(installed)return {ops:['install'],packageName:installed};
  // 독립적인 구문 검사와 동적 import의 성공 분기만 인식합니다. echo OK 등은 근거가 아닙니다.
  const node=command.replace(/^Set-Location\s+(?:-LiteralPath\s+)?'[^';\r\n]+'\s*;\s*/i,'');
  const load=node.match(/^node(?:\.exe)?\s+(?:--input-type=module\s+)?-e\s+"import\('((?:\.\/)?[\w./가-힣-]+\.[cm]?js)'\)\.then\(\(\)\s*=>\s*console\.log\('OK'\)\)"$/);
  if(load&&/^종료 코드 0\r?\nOK$/.test(text.trim()))return {ops:['moduleLoad'],checkedFile:load[1]};
  const syntax=node.match(/^node(?:\.exe)?\s+--check\s+([\w.\/\\가-힣-]+\.[cm]?js)$/);
  if(syntax&&text.trim()==='종료 코드 0')return {ops:['syntax'],checkedFile:syntax[1]};
  if(/(?:--dry-run|-whatif|--check-only|--help)|[;|&\r\n]/i.test(command)||!/^종료 코드 0\b/.test(text))return {ops};
  const test=/^(?:node(?:\.exe)?\s+--test\b|(?:npm|pnpm|yarn)\s+(?:run\s+)?test\b|(?:python\s+-m\s+)?pytest\b|cargo\s+test\b|dotnet\s+test\b)/i;
  if(test.test(command)){
    // Node의 기본 spec 출력은 TAP과 다릅니다. 종료 코드와 전체 요약을 함께 확인합니다.
    const spec=/^ℹ tests (\d+)\r?\nℹ suites \d+\r?\nℹ pass (\d+)\r?\nℹ fail 0\r?\nℹ cancelled 0\r?\nℹ skipped (\d+)\r?\nℹ todo (\d+)\r?\nℹ duration_ms [\d.]+\s*$/m;
    if(/^node(?:\.exe)?\s+--test\b/i.test(command)&&/^ℹ (tests|pass|fail|cancelled) /m.test(text)){
      const output=text.trimEnd(),summary=output.match(spec);
      if(summary&&summary.index+summary[0].length===output.length&&!/^ℹ (?:fail|cancelled) [1-9]/m.test(text)){
        const [total,passed,skipped,todo]=summary.slice(1).map(Number);
        if(passed>0&&total===passed+skipped+todo)return {ops:['test'],n:passed};
      }
      return {ops};
    }
    const n=Number(text.match(/^# pass (\d+)\b/m)?.[1]??text.match(/\b(\d+) passed\b/i)?.[1]);
    if(n>0&&!/(?:^# (?:fail|cancelled) [1-9]|\b[1-9]\d* (?:failed|errors?)\b)/im.test(text))return {ops:['test'],n};
  }
  if(/^(?:(?:npm|pnpm|yarn)\s+(?:run\s+)?build|dotnet build|cargo build)\b/i.test(command))ops.push('build');
  if(/^(?:(?:npm(?:\.cmd)?|pnpm|yarn|pip)\s+install|npm\s+ci)\b/i.test(command)&&(npmSuccess(text)||/^successfully installed .+/im.test(text)))
    return {ops:['install'],packageName:[...command.matchAll(npmTarget)][0]?.[1]};
  return {ops};
}
// UI 결과는 조작 후 관찰한 상태 문구에 한정합니다. 문서, 검색 결과, 버튼 이름은 영수증이 아닙니다.
function confirmations(result){
  const text=typeof result==='string'?result:[result?.text,result?.statusText,...(Array.isArray(result?.texts)?result.texts:[])].filter(Boolean).join('\n');
  const evidence=new Set();
  for(const line of text.split(/\r?\n/)){
    if(/이전|과거|이미|예전에|버튼|button|선택|입력란|목록|예시|도움말|실패|오류|취소|않|못|[?？]|https?:|^\s*[A-Z]\d+\b/i.test(line))continue;
    if(!/(?:되었습니다|됐습니다|완료했습니다|성공했습니다|성공적으로|완료됨|successfully|confirmed\b|상태\s*:\s*.*완료)/i.test(line))continue;
    for(const op of claims(line))evidence.add(op);
  }
  return [...evidence];
}
function receipt(a,result,ok,rows,installed){
  const previous=rows.at(-1);
  const windowId=a.tool==='look'&&result?.window?.handle&&result.window.pid
    ? String(result.window.pid)+':'+String(result.window.handle) : '';
  const savedStatus=Boolean(windowId&&Array.isArray(result.texts)&&
    result.texts.some(t=>/^\s*(?:저장\s*완료(?:\s*\/\s*Saved)?|Saved)\s*$/i.test(t)));
  const tool=a.tool,types=operations(a),s=service(a)?String(a.path||a.name||''):'';
  const target=tool==='analyze_table'?a.save_as:localFile(tool)?a.path:tool==='record_screen'?result?.file:tool==='look'?result?.capturePath:'';
  const file=String(target||'').replaceAll('\\','/').toLowerCase();
  const args=s?object(a.args||a.text):{},data=object(result);
  const ids=s?serviceTargetIds(s,args):[];
  if(s==='gmail.batch_modify_email'&&args.add_labels?.includes('IMPORTANT'))types.push('important');
  let n=ids.length||1;
  if(s==='gmail.batch_modify_email'&&isRestore(args)){
    const verified=ok&&data.success===true&&Array.isArray(data.verified_inbox_ids)&&ids.length>0?
      batchReceipt(data,ids,'message_ids','restore'):{complete:false,confirmed:[]};
    if(verified.complete){types.push('restore');n=verified.confirmed.length;}
    else{ok=false;n=verified.confirmed.length;}
  }
  let label=actionDone(a,ok);
  if(file)label+=' ('+path.posix.basename(file).replace(/[\r\n`*[\]]/g,'').slice(0,90)+')';
  const direct=types.length>0&&!a[REPEAT_ACTION];
  const output=typeof result==='string'?result:'';
  const observed=tool==='browser_read'||tool==='look'||uiAction(tool)?confirmations(result):[];
  const title=String(data.window?.title||'');
  const destination=tool==='rename'&&a.text?path.posix.join(path.posix.dirname(file),String(a.text).toLowerCase()):'';
  let partial=false,packageName,checkedFile;
  if(ok){
    if(tool==='read'||tool==='analyze_table'||tool==='web_read'||tool==='browser_read'||/\.(?:read|get)_/.test(s))types.push('read');
    if(tool==='look'&&data.capturePath)types.push('capture','save','create');
    if(tool==='record_screen'&&data.file&&data.bytes>0&&data.seconds>0)types.push('save','create');
    if(tool==='look'&&title&&previous?.tool==='run'&&previous.ok&&/\.[a-z0-9]{2,7} [-—]/i.test(title))types.push('open');
    if(shell(tool)){
      const checked=commandProof(a,String(result),installed);
      packageName=checked.packageName;
      checkedFile=checked.checkedFile?.replaceAll('\\','/').replace(/^\.\//,'').toLowerCase();
      if(packageName)label='패키지 설치 확인 ('+packageName+')';
      if(checkedFile)label=(checked.ops.includes('syntax')?'구문 검사 확인':'모듈 로드 확인')+' ('+path.posix.basename(checkedFile)+')';
      types.push(...checked.ops);n=checked.n||1;
    }
    if(tool==='schedule_add'){
      if(/^알람 창을 띄웠습니다/.test(output))types.splice(0,types.length,'open','alarm');
      else if(/^이미 같은 예약/.test(output)){types.length=0;label='예약 중복 · 새로 추가하지 않음';}
      else if(/^같은 예약 줄/.test(output))types.splice(0,types.length,'edit');
      else if(/^(?:예약함 \[|예약 영수증 \d)/.test(output)||data.id)types.push('create');
      else types.length=0;
    }
    if(tool==='browser_media'){
      types.length=0;
      if(a.text==='play'&&/^재생했습니다/.test(output))types.push('play');
      if(a.text==='pause'&&/^일시정지했습니다/.test(output))types.push('pause');
    }
    if(tool==='deploy_site'&&/^파일은 올렸지만/.test(output)){
      types.splice(0,types.length,'upload');
      label='파일 업로드 완료 · 사이트 공개 여부 미확인';partial=true;
    }
    if(tool==='ui_steps'){
      types.length=0;
      const steps=Array.isArray(data.steps)?data.steps:[];
      ok=steps.length>0&&steps.length===(a.steps?.length||steps.length)&&steps.every(step=>step.ok);
      if(steps.some(step=>step.ok&&/^(?:press|select|click|choose)$/.test(step.do)))types.push('click');
    }
    if(['app_script','blender_python'].includes(tool)&&data.ok===true){
      if(data.image||data.file||data.objects?.length||data.document||data.blend)types.push('create','edit');
      if(data.file||data.document||data.blend)types.push('save');
    }
    if(uiAction(tool)||(tool==='browser_read'||tool==='look')&&previous?.ui){
      const before=rows.findLast(r=>r.tool==='browser_read'||r.tool==='look');
      for(const op of observed)if(!before?.observed.includes(op))types.push(op);
      if(savedStatus&&before?.ok&&before.windowId===windowId&&previous?.ok&&
         previous.tool==='click'&&rows.at(-2)===before&&!before.savedStatus)types.push('save');
      if(tool==='look'&&before?.title&&title!==before.title&&/\.[a-z0-9]{2,6}\s*[-—]/i.test(title)&&
        rows.some(r=>r.tool==='key'&&r.ok&&r.savedKey))types.push('save');
    }
  }
  const ui=uiAction(tool)||(tool==='browser_read'||tool==='look')&&previous?.ui;
  return {tool,s,types,file,source:tool==='analyze_table'?String(a.path||'').replaceAll('\\','/').toLowerCase():'',destination,n,ok,label,direct,ui,observed,title,partial,packageName,checkedFile,windowId,savedStatus,
    command:shell(tool)?String(a.text||a.command||''):'',
    visibleContent:tool==='look'&&Boolean(data.image||data.texts?.some?.(t=>String(t).trim())||data.elements?.length),
    screenText:tool==='look'&&Array.isArray(data.texts)?data.texts.join('\n').slice(0,4000):'',
    savedKey:tool==='key'&&/^ctrl\+s$/i.test(a.text),
    key:[tool,file||s||'',s?JSON.stringify(ids.length?ids:args.id||args.event_id||args.file_id||''):''].join('|')};
}
function sameSubject(r,sentence){
  if(r.tool==='look'&&r.types.includes('open')&&/[\w-]+\.[a-z0-9]+/i.test(sentence)&&
      !sentence.toLowerCase().includes(r.title.split(/ [-—] /)[0].toLowerCase()))return false;
  if(r.ui)return true;
  if(r.tool==='schedule_add'&&/(?:메일|문자|메시지|파일|문서)/.test(sentence)&&!/(?:예약|알림|알람)/.test(sentence))return false;
  if(['remember','note','profile','save_app_note'].includes(r.tool)&&/파일|문서|이미지|\.[a-z0-9]{2,6}/i.test(sentence))return false;
  if(r.s){
    for(const [word,name] of [[/노션|notion/i,/notion/],[/슬랙|slack/i,/slack/],[/아웃룩|outlook/i,/outlook/],
      [/지메일|gmail/i,/gmail/],[/구글\s*드라이브|google\s*drive/i,/google_drive/],[/구글\s*문서|google\s*docs/i,/google_docs/]]){
      if(word.test(sentence)&&!name.test(r.s))return false;
    }
  }
  if(/캘린더|회의 일정|calendar\b/i.test(sentence)&&!/(?:event|calendar)/.test(r.s))return false;
  if(/메일|이메일|gmail|e-?mail\b/i.test(sentence)&&r.s&&!/(?:mail|outlook|email|draft)/.test(r.s))return false;
  if(/GitHub|깃허브|풀 리퀘스트|\bPR\b/i.test(sentence)&&r.s&&!/(?:github|pull_request)/.test(r.s))return false;
  if(/(?:파일|문서)/.test(sentence)&&r.s&&!/(?:file|drive|docs|document|sheet|attachment|dropbox|slide)/.test(r.s))return false;
  return true;
}
// A Korean operation label followed by a separator is part of the instruction.
const fileToken=/(?:^|[\s(,·\[])(?:[가-힣]+(?:[:：→]|\[(?=[^\s"'“”‘’(),<>\[\]]+\.[a-z0-9]{1,10}\](?=$|[\s,)]))))?(?:["'“‘]([^"'”’\n]+\.[a-z0-9]{1,10})["'”’]|([^\s"'“”‘’(),<>]+\.[a-z0-9]{1,10})(?=$|[^a-z0-9]))/gi;
function fileNames(text){
  const names=[];
  for(const m of String(text).matchAll(fileToken)){
    const name=(m[1]||m[2]).replaceAll('\\','/').replace(/^\.\//,'').toLowerCase();
    if(!/^(?:https?:|www\.)|@|^\d+\.\d+$/i.test(name))names.push(name);
  }
  return names;
}
function sameFile(file,name){
  return file===name||file?.endsWith('/'+name);
}
// 처리 개수나 대상이 생략된 완료 보고도 요청의 명시적인 범위를 벗어날 수 없습니다.
// 앞선 읽기·검색이나 별도의 작업에 언급된 경로는 이 변경의 대상에서 제외합니다.
function requestedScope(input,op){
  const parts=String(input).split(/\n|(?:읽고|찾고|참고해|확인하고|읽어서|참고해서|바탕으로|한 뒤|한 후|하고)\s+/);
  const matching=parts.filter(part=>requestedActions(part).has(op));
  return matching.length===1?matching[0]:'';
}
// 변환 원본은 읽기 기록과 대조하고, 변환 결과만 이번 단계에서 새로 저장한 대상으로 봅니다.
const wasRead=(name,history)=>history.some(r=>r.ok&&(r.tool==='read'&&sameFile(r.file,name)||sameFile(r.source,name)));
// "숫자1.txt, 숫자2.txt에 적힌 개수를 더해 합계.txt에 저장"의 앞 두 파일은 읽을 자료이고, "a.test.mjs 시험이 통과하도록 a.mjs를 고쳐"의 a.test.mjs는 기준입니다.
// 이것까지 저장·수정할 대상으로 세면, 제대로 끝낸 일도 "완료를 확인하지 못했다"가 됩니다(2026-12-23 로컬 모델 시험). 실제로 읽은 파일일 때만 뺍니다.
const nameRun=/(?:[^\s"'`“”‘’(),<>\[\]]+\.[a-z0-9]{1,10}["'`”’]?\s*(?:,|·|와|과|및|이랑|랑|하고)?\s*)+/gi;
const asGuide=/^(?:파일|자료|문서)?(?:들)?\s*(?:에\s*(?:맞게|맞춰|맞추어|따라)|처럼|대로|(?:을|를)\s*(?:참고|바탕|기반|비교|기준)|(?:의\s*)?(?:시험|테스트)(?:이|가|을|를)?\s*[^.!?\n]{0,12}(?:통과|성공))/;
const asSource=/^(?:파일|자료|문서)?(?:들)?\s*(?:에\s*(?:적힌|적혀|있는|담긴|들어|나온|쓰인|기록된)|에서|의\s|(?:(?:을|를)\s*)?(?:(?:모두|전부|다|같이|함께|하나로)\s*)?(?:읽|보고(?!서)|이어\s*붙|합쳐|합친|합치|합산|병합|더해|더한|더하|모아|모은|묶어|묶은|분석|집계|요약|취합|세어|계산|변환|번역))/;
// "앞.txt 뒤.txt 이어붙여서 합본.txt로"처럼 조사가 없는 입말도 자료로 봅니다. 실제로 읽은 파일일 때만 빠지므로 안 읽은 파일을 읽었다고 넘어가지는 않습니다.
// 일을 제대로 끝내고도 말투 때문에 "완료를 확인하지 못했습니다"라고 하던 것들(2026-12-23 새 말투 시험, 초안: 제미나이, 검토·간추림: Claude).
// "c.txt와 d.csv 파일만 남았습니다", "b.txt는 그대로 두었습니다"의 파일은 바꾼 대상이 아닙니다.
const LEFT=/^(?:파일|자료|문서)?(?:들)?\s*(?:은|는|이|가|만|도)?\s*(?:(?:아직|모두|전부|계속)\s*)?(?:남았|남아\s*있(?!지)|남겨|그대로(?:\s*(?:두|뒀|있(?!지)|유지|남|놓|놔)|입|예)|유지(?:됩|되(?!지)|됐|했)|(?:건드리|바꾸|옮기|지우)지\s*않)/;
const withoutLeft=text=>String(text).replace(nameRun,(run,at,all)=>LEFT.test(all.slice(at+run.length).trimStart())?' ':run);
// 옮기기만 한 일을 "모음 폴더에서 사진이 제거되었습니다"라고 한 말은 지웠다는 뜻이 아닙니다. 지워 달라는 요청이거나 지웠다고 분명히 말하면 그대로 삭제 기록을 요구합니다.
function movedOut(sentence,input,rows){
  const done=rows.filter(r=>r.ok),asked=String(input).replace(/[가-힣]+지\s*(?:말고|말아|마세요|마라|마(?![가-힣])|않고|않게)[가-힣]*/g,' ');
  return done.some(r=>r.types.includes('move'))&&!done.some(r=>r.types.includes('delete'))&&/제거|비웠|비워졌/.test(sentence)&&
    !/삭제|지웠|지워졌|폐기|버렸/.test(sentence)&&!/삭제|제거|지워|지우|없애|버려|버리|비워/.test(asked);
}
// "할일.txt에서 빨래 항목을 삭제했습니다"는 파일이 아니라 저장한 문서 안의 내용을 뺀 것입니다.
function cutInside(sentence,rows){
  const saved=rows.filter(r=>r.ok&&r.file&&r.types.some(type=>type==='save'||type==='edit'));
  return saved.length>0&&/(?:항목|줄|행|열|문구|문장|내용|단어|글자|부분|할\s*일|공백|이름|데이터)(?:들)?\s*(?:이|가|을|를|은|는|도)?\s*(?:(?:모두|전부|정상적으로|성공적으로|깔끔하게)\s*)*(?:삭제|제거|지웠|지워)/.test(sentence)&&
    !/(?:파일|폴더|문서)(?:들)?\s*(?:이|가|을|를|은|는|도)?\s*(?:(?:모두|전부|정상적으로|성공적으로)\s*)*(?:삭제|제거|지웠|지워)/.test(sentence)&&
    fileNames(sentence).every(name=>saved.some(r=>sameFile(r.file,name)));
}
function withoutSources(text,op,history){
  return String(text).replace(nameRun,(run,at,all)=>{
    const rest=all.slice(at+run.length).trimStart();
    if(!asGuide.test(rest)&&(op==='edit'||!asSource.test(rest)))return run;
    return fileNames(run).every(name=>wasRead(name,history))?' ':run;
  });
}
function targetClause(text,op,history){
  if(!['save','create','edit'].includes(op))return text;
  // "매출.csv 파일 분석을 마치고 엑셀로 저장했습니다"의 매출.csv는 저장한 파일이 아니라 읽은 자료입니다. 실제로 읽은 파일일 때만 뺍니다.
  text=String(text).replace(/([^\s"'`“”‘’(),<>\[\]]+\.[a-z0-9]{1,10})["'`”’]?\s*(?:파일|자료|문서)?\s*(?:의|을|를|에서|에|로)?\s*(?=분석|집계|정리|비교|요약|검토|읽|바탕|기반|내용|데이터|계산)/gi,(all,name)=>wasRead(name.replaceAll('\\','/').toLowerCase(),history)?' ':all);
  const conversion=String(text).match(/^(.+?)(?:을|를)\s*(?:변환|가공|편집|요약)(?:해(?:서)?|한 뒤|하여)\s+(.+)$/);
  if(!conversion)return text;
  const sources=fileNames(conversion[1]);
  return sources.length&&sources.every(name=>wasRead(name,history))?conversion[2]:text;
}
// "파일명을 변경했습니다", "초안.txt의 이름을 여행계획.txt로 바꿨습니다"는 파일 내용을 고쳤다는 말이 아니라 이름을 바꿨다는 말입니다
// (2026-12-23: 이름을 제대로 바꿔 놓고도 "완료를 확인하지 못했습니다"라고 답함). 초안: 제미나이, 보완: Claude.
// strong = 파일·폴더 이름이 분명함, weak = 문서 안의 이름일 수도 있음, '' = 이름 말고 다른 것도 고쳤다고 함.
const CHANGED='(?:변경|수정|교체|바꿨|바꾸|바꿔|바뀌었|바뀐|고쳤)';
// 이름과 "바꿨다" 사이에는 "여행계획.txt로", "성공적으로" 같은 말만 옵니다. "이름을 적은 표를 수정"은 표를 고친 것입니다.
const BETWEEN='(?:(?!'+CHANGED+'|[^\\s]*(?:을|를)(?:\\s|$))[^\\s,;]+\\s+){0,6}?';
const NAMED=name=>new RegExp('(?:'+name+')(?:(?:을|를|이|가|도|은|는)\\s+'+BETWEEN+'|\\s*)'+CHANGED+'[가-힣]*','g');
const FILE_RENAME=NAMED('(?:파일|폴더|문서|사진|이미지|영상|동영상)\\s*(?:의\\s*)?(?:명|이름)|<f>\\s*(?:파일|폴더|문서)?(?:의)?\\s*이름|확장자');
const ANY_RENAME=NAMED('이름|명칭');
const ARROW_RENAME=new RegExp('<f>\\s*(?:파일)?(?:→|->|=>|을|를|에서|이|가)\\s*<f>\\s*(?:으로|로)?\\s*'+BETWEEN+CHANGED+'[가-힣]*','g');
export function nameChange(sentence){
  let text=String(sentence).replace(/[`*]/g,' ');
  text=text.replace(fileToken,(all,quoted,plain)=>all.replace(quoted||plain,'<f>')).replace(/["'“”‘’]/g,' ').replace(/<f>\s+(?=의|을|를|에서|이\s|가\s|으?로)/g,'<f>');
  for(const [kind,patterns] of [['strong',[FILE_RENAME,ARROW_RENAME]],['weak',[ANY_RENAME]]]){
    const rest=patterns.reduce((left,re)=>left.replace(re,' '),text);
    // 이름을 뺀 나머지에도 고쳤다는 말이 있으면("이름을 바꾸고 오타도 고쳤습니다") 그 근거를 그대로 요구합니다.
    if(rest!==text)return claims(rest).has('edit')?'':kind;
  }
  return '';
}
// 새 이름으로 저장하고 예전 파일을 지운 것도 이름을 바꾼 결과와 같습니다.
function renamedByCopy(sentence,rows){
  const folder=file=>path.posix.dirname(file);
  const gone=rows.filter(r=>r.ok&&r.file&&r.types.includes('delete')),made=rows.filter(r=>r.ok&&r.file&&(r.types.includes('create')||r.types.includes('copy')));
  return gone.some(old=>made.some(now=>(now.destination||now.file)!==old.file&&folder(now.destination||now.file)===folder(old.file)&&
    fileNames(sentence).every(name=>sameFile(old.file,name)||sameFile(now.destination||now.file,name))));
}
function supported(op,sentence,rows,input='',history=rows){
  const renamed=op==='edit'?nameChange(sentence):'';
  if(renamed){
    if(supported('rename',sentence,rows,input,history)||renamedByCopy(sentence,rows))return true;
    // 파일 이름이 분명하면 그 파일의 내용을 고친 기록으로는 인정하지 않습니다. 화면이나 연결 서비스에서 바꾼 것은 예전처럼 봅니다.
    if(renamed==='strong')rows=rows.filter(r=>!r.file);
  }
  if(op==='send'&&/알람|알림/.test(sentence)&&!/메일|메시지|문자/.test(sentence))op='alarm';
  if(op==='move'&&/중요\s*편지함/.test(sentence))op='important';
  // "데이터 4건이 입력되었습니다"의 입력은 키보드가 아니라 저장한 문서의 내용입니다.
  if(op==='type'&&/데이터|자료|행|열|표|시트|수식|항목|정보|내용|금액/.test(sentence)&&rows.some(r=>r.ok&&r.file&&r.types.includes('save')&&['write','edit','make_xlsx','make_ppt','analyze_table','artifact'].includes(r.tool)))op='save';
  const matching=rows.filter(r=>r.ok&&r.types.includes(op)&&sameSubject(r,sentence));
  if(!matching.length)return false;
  if(op==='install'){
    const named=String(sentence).match(/@[\w.-]+\/[\w-]+(?:\.[\w-]+)*/g)||[];
    if(named.some(name=>!matching.some(r=>r.packageName===name)))return false;
  }
  if(op==='moduleLoad'&&fileNames(sentence).some(name=>!matching.some(r=>r.checkedFile&&sameFile(r.checkedFile,name))))return false;
  const files=matching.filter(r=>r.file);
  if(files.length){
    const claimed=fileNames(targetClause(withoutSources(withoutLeft(sentence),op,history),op,history));
    const intended=fileNames(targetClause(withoutSources(requestedScope(input,op),op,history),op,history));
    const has=name=>files.some(r=>sameFile(r.file,name)||sameFile(r.destination,name));
    if(claimed.some(name=>!has(name)))return false;
    if(!claimed.length&&intended.some(name=>!has(name)))return false;
  }
  const total=new Set(files.map(r=>r.file)).size+matching.filter(r=>!r.file).reduce((x,r)=>x+r.n,0);
  // "데이터 4건을 표로 저장"의 4는 저장한 파일 수가 아니라 문서에 담은 내용의 수입니다.
  const inside=['save','create','edit','type'].includes(op)&&matching.some(r=>['write','edit','make_xlsx','make_ppt','analyze_table','artifact'].includes(r.tool));
  const stated=count(inside?String(sentence).replace(/(?:데이터|항목|내역|자료|할\s*일|행|문제|질문|업체|상품|영수증|거래|출처)\s*(?:총\s*)?\d[\d,]*\s*(?:개|건|가지|줄|행)|\d[\d,]*\s*(?:개|건|가지|줄|행)(?:의)?\s*(?:데이터|항목|내역|자료|할\s*일|행|문제|질문|업체|상품|영수증|거래|출처)(?!\s*(?:파일|문서))/g,' '):sentence);
  const scope=requestedScope(input,op);
  const expected=/(?:파일|문서|항목|메일|이메일|메시지|일정|보고서|사진|이미지)\s*(?:을|를)?\s*(?:\d[\d,]*|한|두|세|네|다섯)\s*(?:개|건|통|장)|(?:\d[\d,]*|한|두|세|네|다섯)\s*(?:개|건|통|장)(?:의)?\s*(?:파일|문서|항목|메일|메시지|일정|보고서|사진|이미지)/.test(scope)?count(scope):0;
  return stated<=total&&(stated>0&&!/(?:모두|전체|전부|모든)/.test(sentence)||expected<=total);
}

// 요청은 완료 주장의 범위를 좁히는 데만 씁니다. 성공 여부는 도구 기록으로만 정합니다.
function requestedActions(input){
  // A path can contain verbs (e.g. 추가주문.txt). Mask names only for intent
  // detection. Keep the original step and paths for evidence matching.
  input=String(input).replace(/^\s*\(작업 중 추가\)\s*/,'').replace(fileToken,(match,quoted,plain)=>{
    const name=quoted||plain;
    if(/^(?:https?:|www\.)|@|^\d+\.\d+$/i.test(name))return match;
    return match.replace(name,'<file>');
  });
  const required=new Set();
  // "한 줄 요약 생성", "예상 문제 만들기"는 파일이 아니라 답에 글을 쓰는 일입니다. 파일·문서라고 하지 않았으면 만든 파일을 요구하지 않습니다.
  if(!/파일|문서|엑셀|한셀|시트|폴더|저장|<file>|\.[a-z0-9]{2,5}\b/i.test(input))
    input=input.replace(/(?:요약|분류|문구|문장|초안|답변|답|목록|리스트|표|문제|질문|해설|브리핑|추천안?|결론|제목)(?:문|본|안)?(?:\s*\d+\s*(?:개|가지|문항|줄)(?:를|을)?|을|를)?(?:\s*[가-힣]+(?:이랑|랑|와|과|하고)?\s*(?:같이|함께))?\s*(?:생성|만들어|만들기|추가)/g,' ');
  if(/확인해|여부|어떻게|하는 법|방법|예시|번역|검색|찾아|하지 마|하지마/.test(input))return required;
  // "지우지 말고 따로 모아줘"는 삭제 요청이 아닙니다. 하지 말라는 동작은 완료 근거로 요구하지 않습니다.
  input=input.replace(/[가-힣]+지\s*(?:는\s*)?(?:말고|말아|마세요|마라|마(?![가-힣])|않고|않게|않은)[가-힣]*/g,' ');
  for(const [op,re] of Object.entries({
    save:/저장/,edit:/수정|고쳐|고친|고치기|편집/,delete:/삭제|지워|지우기/,create:/만들어|만들기|생성|추가|등록/,
    restore:/복구|복원/,publish:/배포|게시|공개해/,send:/발송|보내|전송/,submit:/제출|신청|결제/,
    install:/설치|깔아/,upload:/업로드|올려/,share:/공유/,connect:/연결/,download:/다운로드(?:를|을)?\s*(?:해|받|하[고여기]|시켜|[.!?\s]*$)|내려받/ // "다운로드 폴더 정리"의 다운로드는 폴더 이름
  }))if(re.test(input))required.add(op);
  return required;
}
function currentReceipts(rows){
  const superseded=new Set(),valid=[];
  for(let i=rows.length-1;i>=0;i--){
    const r=rows[i];
    if(!r.file||r.tool==='read'||!superseded.has(r.file))valid.push(r);
    if(r.ok&&r.file&&r.direct&&r.tool!=='open_file')superseded.add(r.file);
  }
  return valid.reverse();
}
// "수정 사항 검증"은 별도의 검사입니다. 수정 단계에서 쓴 증거를 다시 사용하지 않습니다.
const verificationStep=(title,condition)=>/검증|검사|테스트|확인/.test(title)&&
  /구문\s*검사|문법\s*검사|테스트|모듈\s*(?:로드|임포트)/.test(condition||'')&&!readingStep(title,condition);
// "시험 내용 확인"(시험 파일을 읽고 요구사항 파악)은 시험을 돌리는 단계가 아닙니다. 고친 내용을 확인하는 단계나 통과·성공을 조건으로 건 단계는 그대로 검사 기록을 요구합니다.
const readingStep=(title,condition)=>/(?:내용|요구\s*사항|코드|파일|구조|상태|목록|원본|케이스)\s*(?:을|를)?\s*(?:확인|파악|읽|검토|분석|조회)/.test(title)&&!/수정|변경|고친|고침|바꾼|적용|반영|결과/.test(title)&&
  /파악|읽|이해|확인|분석/.test(condition||'')&&!/통과|성공|실행|구문\s*검사|문법\s*검사|모듈\s*(?:로드|임포트)|오류\s*(?:가\s*)?없/.test(condition||'');
const verifiedCommand=r=>r.ok&&shell(r.tool)&&r.types.some(t=>['moduleLoad','syntax','test'].includes(t));
// 찾고 읽고 확인하는 단계. 조회한 기록이 있으면 충분합니다.
const lookupTitle=/확인|조회|파악|읽기|읽어|검색|찾기|찾아|목록|분석|식별|검토|추출|비교/;
const alternativeInstall=condition=>/(?:모듈|패키지|의존성).{0,15}설치\s*(?:또는|혹은|아니면|or)\s*.{0,20}(?:수정|편집)/i.test(condition||'');
// 파일을 바꾸거나 보내 달라는 말이 없는 조회·정리 요청입니다. "15개로 나눠 요약, 보기만 해"의 완료 근거는 읽은 기록입니다.
const answerOnly=input=>{
  // "보내거나 지우거나 읽음 처리하지 마"처럼 하지 말라는 부분은 그 앞까지만 지웁니다(뒤에 붙은 진짜 지시는 남김).
  const text=String(input).replace(fileToken,' ').replace(/[^.!?\n]*?(?:지\s*마(?:세요|라|요)?|지\s*말고|지\s*말아(?:줘|요)?)(?![가-힣])/g,' ');
  return /요약|분류|나눠|나누어|알려|설명|비교|추천|브리핑|조사|찾아/.test(text)&&
    !/메일함|휴지통|비워|청소|폴더|파일|저장|만들|옮기|옮겨|이동|삭제|지워|보내|발송|등록|추가|수정|바꿔|고쳐|올려|제출|예약|설치|배포|실행/.test(text);
};
// 페이지를 여는 것이 목적인지("네이버 열어줘"), 읽으려고 연 것인지("열어서 제목 알려줘") 가릅니다. 읽는 일이면 작업 창 대신 글만 읽어도 끝난 것입니다(2026-12-23, 초안: 제미나이).
export function opensToRead(input){
  const text=String(input||'').trim();
  if(/(?:열어|띄워|켜)\s*(?:놓|두|둔|놔|둬)|화면에|보여\s*(?:줘|주|달|봐)|브라우저(?:로|에서)?\s*(?:열|띄)/.test(text))return false;
  if(/로그인|클릭|누르|눌러|입력|작성(?!자|일)|제출|결제|다운|스크린샷|캡처|캡쳐|녹화|재생|틀어|댓글|구독|좋아요|신청|예약/.test(text))return false;
  return /(?:열어|열고|열기|들어가)(?:서|\s|,)[^\n]*(?:알려|말해|찾아|찾고|읽|요약|정리|추출|확인|비교|번역|가져와|뽑아|적어|설명|무엇|뭐|뭔|몇|얼마|언제|누구)/.test(text);
}
function makeProof(input){
  const rows=[],batches=[];
  // 단계가 이미 근거로 쓴 (기록, 동작) 짝. 저장 한 번으로 저장 단계 두 개를 끝낼 수는 없습니다.
  const claimed=new Map();
  const isClaimed=(row,op)=>claimed.get(row)?.has(op);
  // 앞 단계를 하다가 미리 끝낸 일. 그 단계가 근거로 쓰지 않은 변경만 다음 단계로 넘깁니다.
  // 파일 하나에 "데이터 입력"과 "합계 수식 추가"를 한 번에 담아 저장한 경우는, 근거에 그 파일 이름을 적었을 때만 다시 인정합니다.
  // 읽은 기록은 바꾼 것이 아니므로 뒤 단계에서도 그대로 근거가 됩니다.
  // 시험·구문 검사·빌드처럼 결과를 확인한 명령은 앞 단계를 표시하기 전에 미리 돌렸어도 뒤 단계의 근거가 됩니다(작은 모델은 일을 다 하고 단계를 몰아서 표시함).
  // 그 뒤에 파일을 다시 바꿨으면 낡은 결과이고, 앞 단계가 이미 근거로 쓴 것도 넘기지 않습니다.
  const checkedEarlier=(op,from)=>rows.slice(0,from).filter((r,i)=>r.ok&&shell(r.tool)&&r.types.includes(op)&&!isClaimed(r,op)&&
    !rows.slice(i+1).some(later=>later.ok&&later.types.some(type=>CHANGES.includes(type)))); // 명령으로 바꿔 파일 이름이 안 남은 것도 셉니다
  const CHECKS=['test','syntax','moduleLoad','build'],CHANGES=['save','edit','create','delete','rename','move'];
  const carried=(op,from,said='')=>CHECKS.includes(op)?checkedEarlier(op,from):op==='read'?rows.slice(0,from).filter(r=>r.ok&&r.types.includes('read')):rows.slice(0,from).filter(r=>r.ok&&!r.ui&&r.types.includes(op)&&r.file&&(!isClaimed(r,op)||fileNames(said).some(name=>sameFile(r.file,name)))&&
    ['write','edit','make_xlsx','make_ppt','canvas','artifact','rename','delete'].includes(r.tool)&&
    !rows.slice(rows.indexOf(r)+1).some(later=>!later.ok&&later.file===r.file));
  let safe='',pendingClaims=[];
  // 계산용 명령이 실패한 뒤 다른 도구로 결과 문서를 저장했으면 그 실패는 해결된 것입니다(파이썬이 안 돼서 앱 계산으로 바꾼 경우).
  // 시험·빌드·설치·배포 명령의 실패는 그 명령이 다시 성공해야만 해결로 봅니다.
  // 작업 창을 못 열었어도 앱이 그 페이지의 글을 대신 읽었으면, 읽는 일은 해결된 것입니다("열어 줘", "보여 줘"처럼 여는 것이 목적이면 아님).
  const settled=(r,later)=>later.some(next=>next.ok&&!next.partial&&next.key===r.key)||
    r.tool==='browser_open'&&(!/열어|열기|열고|띄워|띄우|보여|켜\s*줘/.test(String(input||''))||opensToRead(input))&&later.some(next=>next.ok&&next.tool==='web_read')||
    shell(r.tool)&&!/\b(?:test|--check|npm|pnpm|yarn|build|git|install|deploy|tsc|dotnet|cargo|gradle|msbuild|Remove-Item|Move-Item|Copy-Item)\b/i.test(r.command)&&
    later.some(next=>next.ok&&['make_xlsx','make_ppt','analyze_table','write'].includes(next.tool)&&next.types.includes('save')&&/\.(?:xlsx|pptx|csv|md|txt|html?)$/i.test(next.file));
  // title: 단계 완료를 판정할 때 그 단계의 제목. "3개 파일 확인 완료" 같은 말은 요청 전체가 아니라 그 단계의 일로 봅니다.
  function check(answer,from=0,title=''){
    if(safe&&String(answer).startsWith(safe))return '';
    if(!rows.some(r=>r.direct)&&proseOnly(input))return '';
    const current=rows.slice(from);
    const valid=currentReceipts(current);
    const problem=current.some((r,i)=>r.direct&&!r.ok&&!settled(r,current.slice(i+1)));
    const confirmedText=valid.filter(r=>r.ok&&r.screenText).map(r=>r.screenText).at(-1);
    const body=confirmedText?String(answer).replace(/"([^"\n]+)"(?:이|가)?\s*(?:정확히\s*)?입력되었습니다/g,
      (full,value)=>confirmedText.includes(value)?'':full):answer;
    // "메일 15개를 나눠 요약해줘(보기만)"의 목록 줄은 읽은 자료의 내용입니다. "보안 경고가 전송되었습니다"를 에이전트가 보냈다는 말로 보지 않습니다.
    // 목록 밖에서 직접 했다고 말하는 문장은 그대로 확인합니다.
    const readOnly=!from&&answerOnly(input)&&rows.some(r=>r.ok&&(r.types.includes('read')||['web_search','web_read','browser_read','list','plugin_call','service_call'].includes(r.tool)))&&!rows.some(r=>r.ok&&r.types.some(type=>['send','delete','move','edit','submit'].includes(type)));
    const checkedBody=readOnly?String(body).split('\n').filter(line=>!/^\s*(?:[-*•]\s+|\d+[.)]\s+|\|)/.test(line)||/(?:제가|에이전트가|요청하신)/.test(line)).join('\n'):body;
    for(const sentence of sentences(checkedBody)){
      const requested=claims(sentence);
      const excuse=()=>{if(requested.has('delete')&&(movedOut(sentence,input,rows)||cutInside(sentence,rows)))requested.delete('delete');};excuse();
      if(!requested.size&&(!generic.test(sentence)||/(?:완료|성공)(?:는|를|가| 여부를)?\s*(?:아직\s*)?확인(?:되지|하지|할 수) (?:않|못|없)/.test(sentence)||/답만\s*(?:알려|해)|그대로\s*(?:말|써)/.test(input)||
         /(?:완료|성공)(?:하지|되지|되면|했는지)|(?:완료|성공) (?:여부|조건|알림|예정|버튼|문구)/.test(sentence)))continue;
      if(!requested.size){
        for(const op of requestedActions(title||input))requested.add(op);
        if(requested.has('delete')&&cutInside(title||input,rows))requested.delete('delete');
      }
      if(title&&!requested.size&&!problem&&lookupTitle.test(title)&&valid.some(r=>r.ok&&!(r.types.length&&r.types.every(type=>CHANGES.includes(type)))))continue; // 쓰기만 한 기록은 조회한 근거가 아닙니다
      if(!requested.size&&!problem&&answerOnly(input)&&rows.some(r=>r.ok&&(r.types.includes('read')||['web_search','web_read','look','browser_read','list','calc','plugin_call'].includes(r.tool))))continue;
      if(problem||[...requested].some(op=>!supported(op,sentence,valid,from?'':input,rows)&&!(from&&supported(op,sentence,[...carried(op,from,answer),...valid],'',rows)))||
        (!requested.size&&!valid.some(r=>r.ok&&r.types.some(type=>type!=='read')&&(!uiAction(r.tool)||/버튼|클릭|눌러/.test(input))&&!shell(r.tool)))){
        return report();
      }
    }
    return '';
  }
  function report(){
    const recent=rows.filter(r=>r.direct||!r.ok||['list','read','browser_read','plugin_call','web_search','look'].includes(r.tool)).slice(-8);
    return '이번 실행 기록으로는 요청한 작업의 완료를 확인하지 못했습니다.'+
      (recent.length?'\n'+recent.map(r=>'• '+r.label).join('\n'):'');
  }
  return {check,report,get size(){return rows.length;},get labels(){return rows.map(r=>r.label);},
    artifact(file){
      if(!rows.some(r=>r.tool==='run'&&r.ok)||rows.some(r=>r.file===file.toLowerCase()))return;
      rows.push({tool:'artifact',file:file.replaceAll('\\','/').toLowerCase(),types:['save','create'],ok:true,n:1,
        label:'새 결과 파일 확인 ('+path.basename(file)+')'});
    },
    get unresolved(){return rows.some((r,i)=>r.direct&&(!r.ok||r.partial)&&!settled(r,rows.slice(i+1)));},
    add(a,result,ok,installed){rows.push(receipt(canonical(a),result,ok,rows,installed));},
    batch(b){batches.push(b);},
    outcome(mail){
      if(!batches.length)return mail;
      return {text:[mail?.text,...batches.map(b=>b.report)].filter(Boolean).join('\n'),
        complete:mail?.complete!==false&&batches.every(b=>b.complete)};
    },
    trust(text){safe=text;},
    // 변경과 검사 명령이 모두 실행된 뒤 첫 완료 요청이 오면 마지막 독립 검사만 다음 단계에 남깁니다.
    reserveSave(from,target,next){
      // A delayed step_done must not consume the separate, verified save click.
      const tail=rows.slice(from).slice(-4);
      return /입력|타이핑/.test(target?.title)&&!/저장/.test(target.title)&&/저장/.test(next?.title)&&
        tail.length===4&&tail.every(r=>r.ok)&&tail.map(r=>r.tool).join(',')==='type,look,click,look'&&
        tail[3].windowId&&tail[1].windowId===tail[3].windowId&&tail[3].types.includes('save');
    },
    reserveCheck(from,target,next,event){
      const last=rows.at(-1);
      return rows.length>from+1&&alternativeInstall(target?.doneWhen)&&verificationStep(next?.title,next?.doneWhen)&&
        verifiedCommand(last)&&event?.ok&&event.tool===last.tool&&event.path===last.command&&
        rows.slice(from,-1).some(r=>r.ok&&(r.types.includes('install')||r.types.includes('edit')));
    },
    // 단계 완료가 실제로 표시됐을 때만 근거를 씁니다(판정만 하고 거절될 수 있음).
    claim(){for(const [row,op] of pendingClaims){if(!claimed.has(row))claimed.set(row,new Set());claimed.get(row).add(op);}pendingClaims=[];},
    says(text){return sentences(text).flatMap(sentence=>[...claims(sentence)]);},
    needs(title){return [...requestedActions(String(title||''))];},
    ready(title,from=0,evidence=''){const need=[...requestedActions(String(title||''))];return need.length>0&&need.every(op=>supported(op,title,carried(op,from,evidence),'',rows));},
    // 근거 없는 완료 문장만 빼고 나머지 답은 살립니다. 만든 분류·요약이 통째로 사라지지 않게 합니다.
    salvage(answer){
      const kept=String(answer||'').split('\n').filter(line=>!line.trim()||!check(line)).join('\n').replace(/\n{3,}/g,'\n\n').trim();
      return kept.length>=80?kept:'';
    },
    changed(list){
      for(const change of list.slice(0,400)){
        const norm=f=>f.replaceAll('\\','/').toLowerCase();
        rows.push({tool:'artifact',file:norm(change.from||change.file),destination:change.from?norm(change.file):'',types:[...change.ops],ok:true,n:1,
          label:(change.ops.includes('move')?'옮긴 파일 확인 (':change.ops.includes('delete')?'없어진 파일 확인 (':change.folder?'새 폴더 확인 (':change.ops.includes('create')?'새 결과 파일 확인 (':'바뀐 파일 확인 (')+path.basename(change.file.replaceAll('\\','/'))+')'});
      }
    },
    step(title,evidence,from=0,condition=''){
      pendingClaims=[];
      // A later observation can verify the preceding save, not a second save.
      const saved=rows[from-1],observed=rows[from];
      if(/저장.*(?:확인|검증)/.test(title)&&!/(?:다시|추가|재저장|클릭|누르)/.test(title)&&
         saved?.ok&&saved.savedStatus&&saved.types.includes('save')&&observed?.ok&&
         observed.savedStatus&&observed.windowId===saved.windowId)from--;
      const issue=check(evidence,from,String(title||''));
      if(issue)return issue;
      const recent=rows.slice(from);
      const valid=currentReceipts(recent);
      // A window handle alone cannot establish that the requested content was checked.
      if(/내용.{0,8}확인/.test(condition+' '+evidence)&&recent.some(r=>r.ok&&r.tool==='look')&&
         recent.every(r=>!r.ok||r.tool==='look'&&!r.visibleContent))
        return '창만 감지했습니다. 실제 내용이 보이는 화면이나 조회 결과를 확인하세요.';
      // An unrelated read cannot verify a write whose result is still unknown.
      const failedWrite=recent.findLast(r=>!r.ok&&r.file&&['write','edit'].includes(r.tool));
      if(failedWrite){
        const later=recent.slice(recent.lastIndexOf(failedWrite)+1).filter(r=>r.ok);
        if(later.length&&later.every(r=>r.tool==='read'&&path.posix.normalize(r.file)!==path.posix.normalize(failedWrite.file)))
          return '다른 파일의 조회 결과로 변경 여부를 확인할 수 없습니다. 변경 대상 파일을 다시 읽으세요.';
      }
      const required=requestedActions(String(title||''));
      if(required.has('delete')&&cutInside(title,rows))required.delete('delete'); // "빨래 항목 삭제" 단계
      if(verificationStep(title,condition)){
        const earlier=from?[...new Set(CHECKS.flatMap(op=>checkedEarlier(op,from)))]:[];
        const checks=[...earlier,...valid].filter(verifiedCommand);
        const alternatives=/또는|혹은|아니면|\bor\b/i.test(condition);
        if(!alternatives&&/테스트/.test(condition)&&!checks.some(r=>r.types.includes('test')))
          return '테스트 통과 기록이 필요합니다.\n'+report();
        if(!alternatives&&/모듈\s*(?:로드|임포트)/.test(condition)&&!checks.some(r=>r.types.includes('moduleLoad')))
          return '실제 모듈 로드 확인이 필요합니다.\n'+report();
        const targets=fileNames(title+' '+condition+' '+evidence).filter(f=>/\.[cm]?js$/i.test(f));
        if(!checks.length||targets.some(name=>!checks.some(r=>r.checkedFile&&sameFile(r.checkedFile,name))))
          return '이 단계에는 해당 파일의 독립적인 구문 검사, 모듈 로드 또는 테스트 성공 기록이 필요합니다.\n'+report();
        if(/(?:수정|변경)\s*(?:사항|내용|결과|부분)\s*(?:검증|검사|테스트|확인)/.test(title))required.delete('edit');
      }
      const explicitEdit=/(?:파일|소스|코드|\.[cm]?js\b).{0,50}(?:수정|고쳐|고치|편집|변경)/i.test(input);
      if(required.has('edit')&&alternativeInstall(condition)&&!explicitEdit&&!fileNames(title).length&&
        claims(String(evidence)).has('install')&&supported('install',evidence,valid,'',rows))required.delete('edit');
      const support=new Map([...required].map(op=>[op,[valid,[...carried(op,from,evidence),...valid]].find(set=>supported(op,title,set,'',rows))]));
      const missing=[...required].filter(op=>!support.get(op));
      if(!missing.length){
        // 이번 판정에 쓴 기록을 표시해 두면 다음 단계가 같은 저장을 다시 근거로 내지 못합니다.
        pendingClaims=[...support].flatMap(([op,set])=>set.filter(r=>r.ok&&r.types.includes(op)).map(r=>[r,op]));
        return '';
      }
      const have=[...new Set(valid.filter(r=>r.ok).flatMap(r=>r.types))];
      return '필요한 근거 '+missing.join(', ')+' / 확인된 동작 '+(have.join(', ')||'없음')+'.\n'+report();
    }
  };
}
export function checkTextOnly({input,answer}){
  const issue=makeProof(input).check(answer);
  return {answer:issue||answer,complete:!issue};
}
export async function withExecutionProof(options,runner){
  const proof=makeProof(options.input);
  async function execute(action){
    let result;
    const installed=await watchInstall(action,options.context?.root);
    // 명령이 만든 폴더·옮긴 파일은 종료 코드가 아니라 실제 목록의 변화로 기록합니다.
    const watched=shell(canonical(action).tool)||action.tool==='organize_folder'?await watchPaths(action.tool==='organize_folder'?'"'+path.resolve(options.context?.root||'.',String(action.path||''))+'"':action.text||action.command,options.context?.root).catch(()=>null):null;
    const record=async()=>{const changes=await watched?.().catch(()=>[]);if(changes?.length)proof.changed(changes);};
    try{
      result=await options.execute(action);
      // 자율 모드의 Gmail 전용 판정기는 항목별 부분 성공과 재조회를 직접 다룹니다.
      if(!action[GMAIL_RECEIPT])validateExecution(action,result);
    }catch(error){
      proof.add(action,result,false);
      await record();
      throw error;
    }
    const detected=await installed?.(result);
    proof.add(action,result,true,detected);
    await record();
    return result;
  }
  const result=await runner({...options,execute,proof});
  if(result.unverified)return result;
  // 클라우드 두뇌의 답은 문구로 검열하지 않습니다. 실행 기록과 실패 여부는 도구 결과로 이미 모델에게 전달했습니다(2026-12-23).
  if(result.lead)return result;
  const issue=proof.check(result.answer);
  if(issue){
    // An aborted request does not prove that an external action (such as cancelling a booking) succeeded.
    const signal=options.context?.signal;
    const cancelled=result.complete===false&&signal?.aborted&&signal.reason?.name==='AbortError';
    const rest=cancelled?'':proof.salvage(result.answer);
    return {...result,answer:cancelled?'취소 요청으로 작업을 중단했습니다.':issue+(rest?'\n\n확인된 부분만 남긴 답:\n'+rest:''),complete:false,unverified:true};
  }
  return proof.unresolved?{...result,complete:false,unverified:true}:result;
}
