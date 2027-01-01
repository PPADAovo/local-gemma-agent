// 파일 삭제·수정·덮어쓰기 승인 카드에 넣을 설명과 "물어야 하는지" 판단.
// 이번 작업이 승인한 범위의 읽기·저장은 개별 카드 없이 진행합니다.
import path from 'node:path';
import {needsApproval} from './permission-policy.mjs';

const size=n=>n<1024?n+'B':n<1048576?(n/1024).toFixed(1)+'KB':(n/1048576).toFixed(1)+'MB';
const when=d=>{try{return new Date(d).toLocaleString('ko-KR',{hour12:false});}catch{return '';}};
const clip=(s,lines=4,chars=240)=>{const all=String(s??'').replace(/\r\n/g,'\n').split('\n');let out=all.slice(0,lines).join('\n');if(out.length>chars)out=out.slice(0,chars)+'…';return out+(all.length>lines?'\n…('+(all.length-lines)+'줄 더)':'');};
const mark=(sign,s)=>clip(s).split('\n').map(l=>sign+' '+l).join('\n');

// 권한 표(permission-policy.mjs)를 따릅니다: 삭제(백업됨)·원래 있던 파일 수정은 '승인 요청'·'나 대신 승인'에서 묻고,
// '전체 권한'에서는 묻지 않습니다(백업이 있어 실행 취소 가능). 새 파일은 '승인 요청'에서만 묻습니다.
// 사용자가 이번 요청에서 지워 달라고 말했는지. 마디로 나누어 보므로 "임시 파일은 지우고 원본은 남겨 줘"는 맞고, "지우지 말고 옮겨 줘"와 "삭제된 로그 찾아 줘"는 아닙니다(검토: 제미나이).
// 명령이 원래 있던 파일을 지웠을 때 삭제 승인을 바로 물을지 정하는 데만 씁니다.
export function asksDeletion(request){
  return String(request||'').split(/[,.!?\n]|(?<=[가-힣](?:고|서|며|면|되|데))\s+/).some(part=>
    /지워|지우|지울|삭제|없애|비워|치워|제거|휴지통|버려|버리/.test(part)&&
    !/(?:지우|삭제|없애|버리|제거|비우|치우)(?:하)?지\s*(?:는\s*)?(?:말|마|않)|(?:삭제|제거)(?:는|은)?\s*(?:하지|금지|말고)|(?:삭제|제거)(?:된|되었|됐|되어)|(?:지워|비워|치워)(?:진|졌|져)/.test(part));
}
export function mustAskFileChange({kind,permission,existed,createdThisTask,scopeApproved=false}){
  if(kind==='delete')return !(createdThisTask&&permission==='auto')&&needsApproval('file-delete',permission)===true; // 이번 작업에서 만든 파일을 치우는 것은 묻지 않습니다
  if(scopeApproved&&['read','write','edit'].includes(kind))return false;
  // 이번 요청에서 새로 만든 파일을 다듬는 것은 새 결과물로 봅니다.
  if(existed && !createdThisTask)return needsApproval('file-modify',permission)===true;
  return needsApproval('file-create',permission)===true;
}

export function describeFileChange({kind,full,stat,action={},createdThisTask=false}){
  const name=path.basename(full),dir=path.dirname(full);
  const head=({delete:'삭제할 파일',edit:'수정할 파일',rename:'이름을 바꿀 파일',write:stat?'덮어쓸 파일':'새로 만들 파일'})[kind]+': '+name+'\n위치: '+dir;
  const info=stat?'\n크기: '+size(stat.size)+' · 마지막 수정: '+when(stat.mtime)+(createdThisTask?' (이번 작업에서 만든 파일)':' (원래 있던 파일)'):'';
  let body='';
  if(kind==='delete')body='\n\n이 파일 하나만 지웁니다. 지우기 전에 복구기록에 백업해 두므로, 채팅의 실행 취소로 되돌릴 수 있어요.';
  else if(kind==='rename')body='\n\n새 이름: '+String(action.text??'').trim()+'\n내용은 그대로이고 이름만 바뀝니다.';
  else if(kind==='edit')body='\n\n바뀌는 부분:\n'+mark('-',action.old)+'\n'+mark('+',action.new)+'\n\n바꾸기 전 내용은 백업해 둡니다.';
  else if(stat)body='\n\n기존 내용 전체를 새 내용('+String(action.text??'').length+'자)으로 바꿉니다. 기존 내용은 백업해 둡니다.\n새 내용 앞부분:\n'+clip(action.text);
  else body='\n\n새 내용('+String(action.text??'').length+'자) 앞부분:\n'+clip(action.text);
  return head+info+body;
}

// 명령으로 지우는 경우(백업 없음): 권한 모드와 상관없이 묻고, 되돌릴 수 없다고 알립니다.
// Include common aliases and embedded runtimes. Arbitrary user programs cannot be
// proved read-only by a string scan; opaque evaluated code also needs review.
const DELETE_COMMAND=/\b(?:Remove-Item|rm|rmdir|rd|del|erase|ri|Clear-RecycleBin|Clear-Content)\b|\[(?:System\.)?IO\.(?:File|Directory)\]\s*::\s*(?:Delete|WriteAll(?:Text|Bytes|Lines)|OpenWrite|Create)\b|\b(?:os|shutil|fs|fsp|File|Directory)\s*(?:\?\.)?\.\s*(?:remove|unlink|rmtree|rmdir|rm|unlinkSync|rmSync|rmdirSync|Delete)\b|\.\s*(?:unlink|rmdir)\s*\(|\bgit\s+(?:clean|reset\s+--hard)\b|\b(?:Invoke-Expression|iex)\b|-(?:EncodedCommand|enc)\b|\b(?:python(?:3)?|py|node|ruby|perl)(?:\.exe)?\s+(?:-[^\s]+\s+)*-(?:c|e|Command)\b/i;
// ── 명령 검토 등급 (2026-12-03 정리) ─────────────────────────────────────────────────
// 예전에는 "지우는 명령"과 "코드를 실행하는 명령"을 한데 묶어, 파일을 읽기만 하는 명령도 권한 모드와 상관없이 매번 물었습니다
// (사용자: "파일 삭제도 아닌데 자꾸 검토받노"). 이제 셋으로 나눕니다.
//   delete    명령으로 지움(백업 없음)            → 모든 모드에서, 매번 따로 묻습니다.
//   overwrite 백업 없이 파일을 덮어쓸 수 있음     → 모든 모드에서, 매번 따로 묻습니다.
//   code      내용을 미리 볼 수 없는 코드·프로그램 → '승인 요청'·'나 대신 승인'에서만 묻고, 같은 작업의 앞선 승인에 이어집니다. '전체 권한'은 묻지 않습니다.
//   null      그 밖(읽기·확인 등)                  → 권한 표의 일반 명령 규칙을 따릅니다('나 대신 승인'은 위험한 명령만).
// 명령 안에 그대로 적힌 짧은 파이썬 코드가 읽기·확인만 하면(파일·프로세스·네트워크·동적 실행 없음) code로 보지 않습니다.
const OVERWRITES=/\[(?:System\.)?IO\.(?:File|Directory)\]\s*::\s*(?:WriteAll(?:Text|Bytes|Lines)|OpenWrite|Create)\b/i;
const PY_UNSAFE=/\b(?:os|shutil|subprocess|pathlib|socket|urllib|requests|http|ctypes|winreg|glob|tempfile|pickle|builtins|webbrowser|ftplib|smtplib|zipfile|tarfile|sqlite3)\b|sys\.modules|import_module|importlib\.(?!util\b)|open\s*\(|exec|eval|compile|__\w+__|getattr|setattr|input\s*\(|\.(?:write\w*|remove|unlink|rename|replace|rmdir|rmtree|system|popen|kill|load_module|exec_module)\b/i;
function calmInlineCode(text){
  const assigned='\\s*=\\s*\\(\\s*Get-Command\\s+(?:python3?|py)(?:\\.exe)?\\b[^)]*\\)\\.(?:Source|Path)\\b';
  const names=new Set([...text.matchAll(new RegExp('\\$(\\w+)'+assigned,'gi'))].map(m=>m[1].toLowerCase()));
  // 그 변수에 파이썬 경로 말고 다른 것이 들어갈 수 있으면 파이썬으로 보지 않습니다.
  for(const name of [...names]){
    const all=[...text.matchAll(new RegExp('\\$'+name+'\\s*=(?!=)','gi'))].length,good=[...text.matchAll(new RegExp('\\$'+name+assigned,'gi'))].length;
    if(all!==good)names.delete(name);
  }
  const runner='(?:(?:&\\s*)?\\b(?:python3?|py)(?:\\.exe)?'+(names.size?'|&\\s*\\$(?:'+[...names].join('|')+')\\b':'')+')';
  return text.replace(new RegExp(runner+'\\s+-c\\s+(?:"([^"`$]*)"|\'([^\']*)\')','gi'),(whole,a,b)=>{const code=a??b??'';return code.length<=600&&!PY_UNSAFE.test(code)?'inline-code-checked':whole;});
}
export function commandReview(command){
  const text=calmInlineCode(String(command||'').replace(/`(?=[a-z-])/gi,''));
  if(deleteEvidence(text))return 'delete';
  if(OVERWRITES.test(text))return 'overwrite';
  if(DELETE_COMMAND.test(text)||/(?:^|[;(|])\s*&\s*(?:\$|\(|['"])/i.test(text))return 'code';
  return null;
}
export const isDeleteCommand=command=>Boolean(commandReview(command));
// 승인 카드 글 (2026-12-03 다시 씀): 예전에는 따옴표 안의 글자를 전부 "경로"라고 늘어놓아, 코드 조각만 잔뜩 보이고
// 무엇을 하려는 명령인지 알 수 없었습니다(사용자: "이렇게 물어보면 내가 어떻게 아노"). 이제 ① 왜 하려는지 ② 건드리는 파일
// ③ 명령이 하는 일 ④ 바꾸거나 지우는 것이 있는지를 사람 말로 적고, 명령 원문은 늘어놓지 않습니다.
const DELETES=/\b(?:Remove-Item|rm|rmdir|rd|del|erase|ri|Clear-RecycleBin|Clear-Content)\b|::\s*Delete\b|\.(?:unlink|rmdir|rmtree|remove)\b|\.\s*Delete\s*\(|\bgit\s+(?:clean|reset\s+--hard)\b/i;
// 삭제 판정 다듬기 (2026-12-03): 명령 안에 적힌 JavaScript·Python 코드에서는 PowerShell 줄임말(rm·rd·del·ri…)이 변수 이름일 뿐이고,
// 화면 요소를 다루는 el.remove()·classList.remove()는 파일 삭제가 아닙니다. 그런데도 "파일 삭제 명령 · 무엇이 지워질지 알 수 없으니 거부를 권합니다"가 떴습니다
// (사이트 레이아웃을 재는 스크립트). 코드 안에서는 실제 파일 삭제 호출만 삭제로 봅니다. 코드 바깥(셸 부분)의 규칙은 그대로입니다.
const PIPED_CODE=/'((?:[^']|'')*)'\s*\|\s*(?:node|python3?|py)(?:\.exe)?\b|@(['"])\r?\n([\s\S]*?)\r?\n\2@\s*\|\s*(?:node|python3?|py)(?:\.exe)?\b/gi;
function embeddedCode(text){
  const found=[];
  for(const m of String(text).matchAll(INLINE)){const code=m[1]??m[2]??m[4]??'';if(code.trim())found.push(code);}
  for(const m of String(text).matchAll(PIPED_CODE)){const code=m[1]??m[3]??'';if(code.trim())found.push(code);}
  return found;
}
// 코드 안의 실제 파일 삭제: 파일 시스템 삭제 호출, 인자가 있는 .remove(…)(화면 요소·클래스 목록 제외), 코드가 셸에 넘기는 삭제 명령 글자
const CODE_DELETES=/\b(?:unlink(?:Sync)?|rmSync|rmdir(?:Sync)?|rmtree|removedirs|Remove-Item|Clear-RecycleBin|Clear-Content)\b|\bfs\w*\s*(?:\?\.)?\.\s*(?:promises\s*\.\s*)?rm\b|\b(?:os|shutil)\s*\.\s*(?:remove|unlink|rmdir)\b|(?<!classList|style|attributes|searchParams|headers|dataset)\s*(?:\?\.)?\.\s*remove\s*\(\s*[^)\s]|::\s*Delete\b|\.\s*Delete\s*\(|\bgit\s+(?:clean|reset\s+--hard)\b|['"`][^'"`\n]*\b(?:rm|rmdir|rd|del|erase)\s+[^'"`\n]+['"`]|\b(?:rm|rimraf|del|rmdir|unlink)\s*\(|\.\s*rm\s*\(|\b(?:exec\w*|spawn\w*|system|popen|run|call|check_output)\s*\([^)\n]*\b(?:rm|rmdir|rd|del|erase)\b/i;
// 삭제로 본 부분을 돌려줍니다(없으면 ''). 승인 등급(commandReview)과 카드 글(describeDeleteCommand)이 같은 판정을 씁니다.
export function deleteEvidence(text){
  const source=String(text||'');
  const codes=embeddedCode(source);
  const shell=codes.reduce((rest,code)=>rest.replace(code,' '),source);
  const clause=(where,match)=>{
    const at=match.index,before=Math.max(where.lastIndexOf(';',at),where.lastIndexOf('\n',at),where.lastIndexOf('{',at))+1;
    const ends=[where.indexOf(';',at),where.indexOf('\n',at)].filter(n=>n>=0);
    return where.slice(before,ends.length?Math.min(...ends):where.length).replace(/\s+/g,' ').trim().slice(0,140)||match[0];
  };
  const inShell=DELETES.exec(shell);
  if(inShell)return clause(shell,inShell);
  for(const code of codes){const inCode=CODE_DELETES.exec(code);if(inCode)return clause(code,inCode);}
  return '';
}
const COMMAND_ACTS=[
  [/\b(?:Get-Content|gc|cat|type|Select-String|Import-Csv|ConvertFrom-Json)\b|ReadToEnd|ReadAll(?:Text|Lines|Bytes)|StreamReader|OpenRead|ZipFile\]?\s*::\s*Open|\.Open\(\)/i,'파일 내용을 읽습니다'],
  [/\b(?:Get-ChildItem|gci|dir|ls|Test-Path|Get-Item)\b/i,'폴더와 파일 목록을 확인합니다'],
  [/\b(?:Get-Process|tasklist|Get-Service)\b/i,'실행 중인 프로그램 목록을 확인합니다'],
  [/\b(?:Get-Command|where\.exe|where)\b|find_spec|--version\b/i,'필요한 프로그램이 설치돼 있는지 확인합니다'],
  [/\b(?:Set-Content|Add-Content|Out-File|New-Item|Copy-Item|Move-Item|Rename-Item|Export-Csv|mkdir|md|copy|move|ren)\b|WriteAll(?:Text|Bytes|Lines)|StreamWriter|OpenWrite|(?:^|[^-=>2])>{1,2}\s*["'\w$.\\]/i,'파일을 만들거나 바꿉니다',true],
  [/\b(?:Stop-Process|taskkill|kill)\b/i,'실행 중인 프로그램을 끕니다',true],
  [/\b(?:Invoke-WebRequest|Invoke-RestMethod|iwr|irm|curl|wget|Start-BitsTransfer)\b|https?:\/\//i,'인터넷에 연결합니다',true],
  [/\b(?:pip3?|npm|winget|choco|scoop)(?:\.exe)?\s+install\b|\b-m\s+pip\s+install\b/i,'프로그램이나 부품을 설치합니다',true],
  [/\b(?:Set-ItemProperty|New-ItemProperty|reg(?:\.exe)?\s+add|schtasks|Set-ExecutionPolicy)\b/i,'Windows 설정을 바꿉니다',true],
  [/\b(?:Start-Process|start)\b/i,'다른 프로그램을 실행합니다',true],
];
const OPAQUE=/\b(?:python(?:3)?|py|node|ruby|perl)(?:\.exe)?\s+(?:-[^\s]+\s+)*-(?:c|e|Command)\b|(?:^|[;({|])\s*&\s*(?:\$|\(|['"])[^;|]*?\s-(?:c|e)\b|\b(?:Invoke-Expression|iex)\b|-(?:EncodedCommand|enc)\b/i;
// 실제 파일·폴더 경로처럼 보이는 것만 고릅니다(코드 조각·정규식·형식 문자열 제외).
function namedPaths(command,wild=false){
  const out=[];
  for(const m of String(command).matchAll(/'([^']+)'|"([^"]+)"|((?:[A-Za-z]:\\|\\\\)[^\s'"|;<>]+)/g)){
    const value=(m[1]||m[2]||m[3]||'').trim();
    if(value.length<3||value.length>260||(wild?/[$;(){}|=<>^\n]|\s{2}/:/[$;(){}|=<>^*?\n]|\s{2}/).test(value))continue;
    if(!/^(?:[A-Za-z]:[\\/]|\\\\[^\\]|~[\\/]|\.{1,2}[\\/])/.test(value)&&!/^[^\\/:]+\.[A-Za-z0-9]{1,5}$/.test(value))continue;
    if(!out.includes(value))out.push(value);
  }
  return out;
}
// 명령 안에 그대로 적힌 코드 읽기 (2026-12-03): node -e "…" · python -c "…" 처럼 코드가 명령에 적혀 있는데도 카드가
// "무엇을 하는지 미리 확인할 수 없습니다"라고만 해서, 사용자가 판단할 근거가 없었습니다("나는 모르겠는데 승인하셈").
// 적힌 코드를 글자로 살펴 읽기·쓰기·삭제·인터넷·프로그램 실행 여부를 사람 말로 적습니다. 변수로 넘긴 코드·iex·EncodedCommand는 여전히 "확인 불가"입니다.
const INLINE=/\b(?:python(?:3)?|py|node)(?:\.exe)?['"]?\s+(?:-[^\s]+\s+)*?-(?:c|e|-eval)\s+(?:"((?:[^"`]|`.|"")*)"|'((?:[^']|'')*)'|@(['"])\r?\n([\s\S]*?)\r?\n\3@)/gi;
export function inlineCode(command){
  const found=[];
  for(const m of String(command||'').matchAll(INLINE)){const code=(m[1]??m[2]??m[4]??'').trim();if(code)found.push(code);}
  return found;
}
const INLINE_ACTS=[
  [/\b(?:readFile(?:Sync)?|readdir(?:Sync)?|createReadStream|statSync|existsSync|lstat|access)\b|\bopen\(\s*[^,)]+\)|\.read(?:lines|_text|_bytes)?\(|\bos\.(?:listdir|walk|scandir|path\.)|\bglob\b/,'파일이나 폴더를 읽습니다'],
  [/\bimport\s*(?:[\w${},*\s]+\s+from\s*)?['"`]\.{0,2}[\\/]|\bimport\(\s*['"`]|\brequire\(\s*['"`]\.{0,2}[\\/]|pathToFileURL/,'이 PC의 코드 파일을 불러와 돌려 봅니다(불러온 파일의 코드가 실행됨)'],
  [/\b(?:writeFile(?:Sync)?|appendFile(?:Sync)?|createWriteStream|mkdir(?:Sync)?|copyFile(?:Sync)?|rename(?:Sync)?|cpSync|truncate)\b|\bopen\(\s*[^)]*,\s*['"][wax]|\.write(?:_text|_bytes|lines)?\(|\bshutil\.(?:copy|move)|\bos\.(?:rename|replace|makedirs|mkdir)\b|\.to_(?:excel|csv|json|html|parquet|pickle)\(\s*[^)\s]|\.save(?:fig)?\(\s*[^)\s]|\bExcelWriter\(/,'파일을 만들거나 바꿉니다',true],
  [/\b(?:unlink(?:Sync)?|rmSync|rmdir(?:Sync)?|rmtree)\b|\bfs\.rm\b|\bos\.remove\b|\.unlink\(/,'파일을 지웁니다',true],
  [/\bfetch\(|https?:\/\/|['"`](?:node:)?(?:https?|net|dgram|tls)['"`]|\b(?:socket|urllib|requests|httpx|aiohttp|WebSocket|XMLHttpRequest)\b/,'인터넷(또는 다른 프로그램)에 연결합니다',true],
  [/child_process|\b(?:spawn|execFile|execSync|spawnSync)\b|\bexec\(|\bsubprocess\b|\bos\.(?:system|popen|startfile)\b/,'다른 프로그램을 실행합니다',true],
  [/\beval\(|new\s+Function\b|\bimport\(\s*(?!pathToFileURL\(\s*['"`])[^'"`\s)]|\b__import__\b|\bexec\(\s*[^'"]/,'실행 중에 만들어지는 코드를 돌립니다(그 내용은 확인할 수 없음)',true],
];
export function describeDeleteCommand(command,{thought='',root=''}={}){
  const text=String(command||'');
  const deleteClue=deleteEvidence(text.replace(/`(?=[a-z-])/gi,''));
  const deletes=Boolean(deleteClue);
  const opaque=OPAQUE.test(text);
  // 명령에 그대로 적힌 코드가 있으면 그 코드를 살펴봅니다. 코드를 찾았고 그 밖에 숨은 실행(iex 등)이 없으면 "확인 불가"가 아닙니다.
  const codes=inlineCode(text);
  const outside=codes.reduce((rest,code)=>rest.replace(code,''),text);
  // 적힌 코드는 아래 INLINE_ACTS로 따로 보므로, PowerShell 낱말 규칙은 코드 바깥에만 적용합니다(--input-type의 "type" 같은 것을 읽기 명령으로 잘못 보지 않게).
  const acts=COMMAND_ACTS.filter(([pattern])=>pattern.test(codes.length?outside.replace(/\s--?[a-z][\w-]*(?:=\S+)?/gi,' '):text));
  const hidden=opaque&&(!codes.length||/\b(?:Invoke-Expression|iex)\b|-(?:EncodedCommand|enc)\b/i.test(outside)||OPAQUE.test(outside.replace(INLINE,'')));
  const inner=codes.length?INLINE_ACTS.filter(([pattern])=>codes.some(code=>pattern.test(code))):[];
  const seen=codes.length>0&&!hidden;
  const changes=[...acts,...inner].filter(act=>act[2]).map(act=>act[1]);
  // 승인 여부는 그대로 두고, 삭제 카드에는 앞선 실행 파일이나 읽기 경로를 삭제 대상으로 표시하지 않습니다.
  const removal=deletes?text.split(/[;\r\n]+/).filter(line=>/^\s*Remove-Item\b/i.test(line)):[];
  const simple=removal.length>0&&removal.length===(text.match(/\bRemove-Item\b/gi)||[]).length&&
    !codes.length&&!text.split(/[;\r\n]+/).some(line=>!removal.includes(line)&&DELETES.test(line));
  const unresolved=simple?removal.filter(line=>/[$|&]/.test(line)||!namedPaths(line,true).length):[];
  const paths=simple?namedPaths(removal.filter(line=>!unresolved.includes(line)).join('\n'),true):namedPaths(text,deletes);
  for(const code of codes)for(const file of namedPaths(code.replace(/\\\\/g,'\\')))if(!paths.includes(file))paths.push(file);
  const show=file=>{if(/[*?]/.test(file))return file+' (조건에 맞는 여러 항목)';const base=path.win32.basename(file),dir=path.win32.dirname(file);
    const inside=root&&path.win32.normalize(file).toLowerCase().startsWith(path.win32.normalize(root).toLowerCase());
    return base+(dir&&dir!=='.'?' ('+(inside?'앱 폴더 안 · ':'')+dir+')':'');};
  const lines=[];
  const overwrites=!deletes&&OVERWRITES.test(text);
  lines.push(deletes?'명령으로 파일을 지우려고 합니다. 이 방법은 백업이 없어 되돌릴 수 없어요.'
    :overwrites?'명령으로 파일을 직접 씁니다. 같은 이름의 파일이 있으면 백업 없이 덮어써서 되돌릴 수 없어요.'
    :changes.length?'명령을 실행하려고 합니다. 파일을 지우는 명령은 아니지만, 아래처럼 무언가를 바꿉니다.'
    :seen?'명령을 실행하려고 합니다. 안에 적힌 코드를 살펴봤는데, 파일을 바꾸거나 지우거나 밖으로 보내는 부분은 찾지 못했습니다.'
    :opaque?'명령을 실행하려고 합니다. 파일을 지우는 명령은 아닙니다. 다만 안에서 코드를 실행하는 부분이 있어, 그 코드가 무엇을 하는지는 미리 확인할 수 없습니다.'
    :'명령을 실행하려고 합니다. 파일을 지우거나 바꾸는 부분은 찾지 못했습니다.');
  // '자율 실행'은 기본값일 뿐 이유가 아니라서 적지 않습니다.
  const why=String(thought||'').replace(/\s+/g,' ').trim();
  if(why&&why!=='자율 실행'&&/[가-힣]/.test(why))lines.push('','에이전트가 밝힌 이유: '+(why.length>160?why.slice(0,160)+'…':why));
  lines.push('',deletes?'지울 대상:':'건드리는 파일:');
  if(paths.length){lines.push(...paths.slice(0,5).map(file=>'· '+show(file)));if(paths.length>5)lines.push('· …외 '+(paths.length-5)+'개');}
  if(!paths.length||unresolved.length){
    lines.push((paths.length?'· 일부 대상은 확인할 수 없습니다':'· 명령 안에 직접 적혀 있지 않습니다')+(deletes?' (무엇이 지워질지 알 수 없으니 거부를 권합니다)':''));
    // 대상을 못 읽었을 때는 삭제로 본 부분 한 줄을 그대로 보여 줘 사용자가 직접 판단할 수 있게 합니다.
    if(deletes)lines.push('· 삭제로 본 부분: '+(unresolved.length?deleteEvidence(unresolved[0]):deleteClue));
  }
  const does=[...new Set([...acts.map(act=>act[1]),...inner.map(act=>act[1]),...(seen&&!inner.length&&!acts.length?['계산하거나 결과를 화면에 적기만 합니다']:[]),...(opaque&&!seen?['코드를 직접 실행합니다 (내용은 미리 확인할 수 없음)']:[])])];
  if(does.length)lines.push('','이 명령이 하는 일:',...does.map(line=>'· '+line));
  if(deletes&&/\*|-Recurse|\/s\b/i.test(text))lines.push('','⚠ 여러 파일이나 폴더 전체를 한꺼번에 지울 수 있는 명령입니다.');
  lines.push('',deletes?'확실하지 않으면 거부하세요.':changes.length?'바꾸는 내용이 요청한 일과 맞으면 승인하고, 아니면 거부하세요.'
    :seen&&inner.some(act=>/불러와/.test(act[1]))?'적힌 코드 자체는 확인만 합니다. 다만 불러오는 코드 파일이 하는 일까지는 살펴보지 못했습니다. 이유가 요청한 일과 맞으면 승인하세요. 거부해도 다른 방법으로 계속 시도합니다.'
    :seen?'확인만 하는 명령으로 보입니다. 승인해도 파일은 그대로일 가능성이 높습니다(글자를 보고 판단한 것이라 놓칠 수 있습니다). 거부해도 다른 방법으로 계속 시도합니다.'
    :opaque?'이유가 요청한 일과 맞으면 승인하고, 아니면 거부하세요. 거부해도 다른 방법으로 계속 시도합니다.':'승인해도 파일은 그대로입니다.');
  return lines.join('\n');
}
// 승인 카드 제목: 지우는 명령일 때만 "삭제"라고 부릅니다.
export const commandApprovalTitle=command=>({delete:'파일 삭제 명령 승인',overwrite:'파일 덮어쓰기 명령 승인'})[commandReview(command)]||'명령 실행 승인';

// 일반 "코드로 작업" 경로: 설치된 프로그램(Program Files·%LOCALAPPDATA%\Programs)이 작업공간 안의 스크립트를 실행하는 명령은,
// 명령에 삭제가 없고 스크립트에 파일 삭제·프로세스 실행·네트워크·레지스트리 코드가 없으면 '나 대신 승인'에서 묻지 않습니다.
// (예: blender.exe --background --python 작업공간\의자.py). 그 밖의 프로그램 실행은 지금처럼 승인을 받습니다.
const UNSAFE_SCRIPT=/\b(?:import|from)\s+(?:os|subprocess|shutil|socket|ctypes|urllib|requests|http|winreg|webbrowser|ftplib|smtplib)\b|__import__|\b(?:os|shutil)\.|\.(?:unlink|rmdir|rmtree)\s*\(|Remove-Item|Start-Process|Invoke-WebRequest|WScript\.Shell|Scripting\.FileSystemObject|child_process|DeleteFile|\bkill\b/i;
export function installedProgramScriptRun(command,{root,programRoots=[],readScript}){
  // 끝에 붙인 결과 거르기(2>&1 | Select-String …)는 화면에 보일 줄만 고를 뿐이라 떼고 봅니다. 글자 그대로의 값만 받습니다(2026-12-29 회의실 143: 블렌더 점검이 승인 카드에서 멈춤).
  const text=String(command||'').replace(/(?:\s+2>&1)?(?:\s*\|\s*(?:Select-String|Select-Object|Out-String|findstr)(?:\s+(?:-(?!Path\b|LiteralPath\b|InputObject\b)[A-Za-z]+|'[^'\r\n]*'|"[^"$`\r\n]*"|[\w,]+|\/[A-Za-z]+))*)*\s*$/i,'');
  if(DELETE_COMMAND.test(text)||/[|;`]|&&|\|\||\$\(|>\s*\S/.test(text.replace(/^\s*&\s*/,'')))return false;
  const m=/^\s*&\s*["']([^"']+\.exe)["']\s+(.*)$/i.exec(text);
  if(!m)return false;
  const within=(base,file)=>{const rel=path.relative(path.resolve(base),path.resolve(file));return rel&&!rel.startsWith('..')&&!path.isAbsolute(rel);};
  if(!programRoots.some(base=>base&&within(base,m[1])))return false;
  const scripts=[...m[2].matchAll(/["']([^"']+\.(?:py|js|jsx|lua|scr|lsp|mel|ms|vbs))["']/gi)].map(x=>x[1]);
  if(!scripts.length||!scripts.every(file=>within(root,file)))return false;
  return scripts.every(file=>{const body=readScript(file);return typeof body==='string'&&!UNSAFE_SCRIPT.test(body);});
}

// 묻지 않아도 되는 일 (2026-12-22): '나 대신 승인'에서 되돌릴 수 있거나 결과가 작업 폴더 안에만 남는 일입니다.
// 삭제, 백업 없는 덮어쓰기, 인터넷 연결, 다른 프로그램 실행, 내용을 볼 수 없는 코드는 여기에 들지 않아 그대로 묻습니다.
const insideFolder=(root,file)=>{const rel=path.win32.relative(path.win32.normalize(root),path.win32.normalize(file));return rel===''||(!rel.startsWith('..')&&!path.win32.isAbsolute(rel));};
export function undoableChange({kind,permission,existed,full,root,request=''}){
  if(permission!=='auto'||kind==='delete'||!existed||!root)return false;
  // 앱 자신의 코드·설정·기억은 작업 폴더 밖에 있습니다. 사용자가 파일 이름을 말한 경우만 예외입니다.
  const name=path.win32.basename(String(full||'')).toLowerCase();
  return insideFolder(root,full)||name.length>=5&&String(request).toLowerCase().includes(name);
}
// 앱에 든 스킬 도우미를 실행하는 명령 (2026-12-23). 스킬 설명서가 & '…\_공통\py.ps1' '…\xlsx-tool.py' create … 모양으로 실행하라고 시키는데,
// &와 따옴표로 시작한다는 이유로 엑셀·PDF·PPT를 다룰 때마다 "무엇을 하는지 미리 확인할 수 없습니다"라며 승인을 물었습니다(세 두뇌가 모두 여기서 멈춤).
// 이 도우미들은 원본을 바꾸지 않고 이미 있는 파일을 덮어쓰지 않습니다. py.ps1로 다른 코드를 돌리는 것은 python으로 돌리는 것과 똑같이 판단합니다.
// 승인 여부를 가릴 때만 쓰는 글이며, 실제로는 원래 명령을 그대로 실행합니다.
const SKILL_TOOL=/^(?:spreadsheets\\xlsx-tool\.py|documents\\docx-tool\.py|presentations\\pptx-tool\.py|pdf\\(?:pdf-tools\.py|html-to-pdf\.ps1)|whisper\\transcribe\.py|_공통\\office-com\.ps1)$/i;
const WORD=String.raw`(?:'(?:[^']|'')*'|"[^"$\x60]*"|[^\s'"$;|&<>(){}\x60]+)`;
export function plainSkillRuns(command,{skills}={}){
  let text=String(command||'');
  if(!skills)return text;
  // $py='…'처럼 글자를 그대로 한 번만 담은 변수는 풀어서 봅니다.
  for(const [,name,value] of text.matchAll(/(?:^|[;\n{])\s*\$(\w+)\s*=\s*('(?:[^']|'')*'|"[^"$`]*")[ \t]*(?=[;\n}]|$)/g)){
    if((text.match(new RegExp('\\$'+name+'\\s*[-+*/]?=(?!=)','gi'))||[]).length===1)text=text.replace(new RegExp('\\$'+name+'\\b(?!\\s*=(?!=))','gi'),()=>value);
  }
  const plain=word=>/^'/.test(word)?word.slice(1,-1).replaceAll("''","'"):/^"/.test(word)?word.slice(1,-1):word;
  const inSkills=word=>{const full=plain(word||'');if(!path.win32.isAbsolute(full))return '';const rel=path.win32.relative(path.win32.normalize(skills),path.win32.normalize(full));return rel&&!rel.startsWith('..')&&!path.win32.isAbsolute(rel)?rel:'';};
  return text.replace(new RegExp('(^|[;\\n|{(=])(\\s*)&\\s*('+WORD+')(?:[ \\t]+('+WORD+'))?','g'),(whole,before,gap,runner,first='')=>{
    const tool=inSkills(runner);
    if(SKILL_TOOL.test(tool))return before+gap+'skill-tool '+first;
    if(tool.toLowerCase()!=='_공통\\py.ps1')return whole;
    return before+gap+(SKILL_TOOL.test(inSkills(first))?'skill-tool':'python '+first);
  });
}
// [IO.File]::WriteAllText(…)로 쓰는 파일이 모두 작업 폴더 안의 "아직 없는" 파일이면 덮어쓸 것이 없습니다 (2026-12-23).
// 엑셀에서 한글이 안 깨지는 CSV를 만들려고 이 명령을 쓸 때마다 "백업 없이 덮어씁니다"라고 물었습니다. 어느 파일인지 글자로 알 수 없거나, 이미 있거나, 폴더 밖이면 그대로 묻습니다.
export function newFileWrites(command,{root,exists=()=>true}={}){
  const text=String(command||'');
  if(!root||!OVERWRITES.test(text)||/\[(?:System\.)?IO\.(?:File|Directory)\]\s*::\s*(?:OpenWrite|Create)\b|\b(?:Set-Location|sl|cd|chdir|Push-Location|pushd)\b/i.test(text))return text;
  const STRING=String.raw`'((?:[^']|'')*)'|"([^"$\x60]*)"`,HERE=String.raw`(?:\(\s*Get-Location\s*\)(?:\.Path)?|\$PWD(?:\.Path)?|\$\(\s*Get-Location\s*\))`;
  const value=source=>{
    let m=new RegExp('^\\s*\\(?\\s*(?:'+STRING+')\\s*\\)?\\s*$').exec(source);if(m)return (m[1]?.replaceAll("''","'")??m[2]);
    m=new RegExp('^\\s*\\(?\\s*Join-Path\\s+(?:-Path\\s+)?(?:'+HERE+'|'+STRING+')\\s+(?:-ChildPath\\s+)?(?:'+STRING+')\\s*\\)?\\s*$','i').exec(source);if(m)return path.win32.join(m[1]??m[2]??root,m[3]??m[4]);
    m=new RegExp('^\\s*\\(?\\s*"\\$(?:PWD|\\(\\s*Get-Location\\s*\\))[\\\\/]([^"$\\x60]+)"\\s*\\)?\\s*$','i').exec(source);return m?path.win32.join(root,m[1]):null;
  };
  let sure=true;
  const rest=text.replace(/\[(?:System\.)?IO\.File\]\s*::\s*WriteAll(?:Text|Lines|Bytes)\s*\(\s*(\$\w+|\((?:[^()]|\([^()]*\))*\)|'(?:[^']|'')*'|"[^"]*")\s*,/gi,(whole,target)=>{
    let source=target;
    if(target[0]==='$'){
      const name=target.slice(1),given=[...text.matchAll(new RegExp('\\$'+name+'\\s*([-+*/]?)=(?!=)\\s*([^;\\r\\n]*)','gi'))];
      if(given.length!==1||given[0][1])sure=false;else source=given[0][2];
    }
    const named=sure?value(source):null,full=named&&(path.win32.isAbsolute(named)?path.win32.normalize(named):path.win32.join(root,named));
    if(!full||!insideFolder(root,full)||exists(full))sure=false;
    return 'new-file(';
  });
  return sure&&!OVERWRITES.test(rest)?rest:text;
}
export function containedCode(command,{root,exists=()=>true}={}){
  if(!root||commandReview(command)!=='code')return false;
  const text=String(command||''),codes=inlineCode(text);
  if(!codes.length)return false;
  const outside=codes.reduce((rest,code)=>rest.replace(code,''),text);
  if(/\b(?:Invoke-Expression|iex|Start-Process|start|Set-ItemProperty|reg|schtasks|Invoke-WebRequest|Invoke-RestMethod|curl|wget)\b|-(?:EncodedCommand|enc)\b|\$\w+\s*\(|&\s*\$/i.test(outside))return false;
  // 읽기(첫 규칙)와 파일 쓰기만 허용합니다. 나머지 규칙(코드 불러오기·삭제·인터넷·프로그램 실행·동적 실행)에 걸리면 묻습니다.
  const writes=INLINE_ACTS.find(([,label])=>label==='파일을 만들거나 바꿉니다')[0],reads=INLINE_ACTS[0][0],imports=INLINE_ACTS.find(([,label])=>label.startsWith('이 PC의 코드 파일을 불러와'))[0];
  // 작업 폴더 안의 코드 파일을 불러와 확인하는 것은 그 파일을 직접 실행하는 것(node 파일.mjs — 묻지 않음)과 같습니다(2026-12-23: 고친 코드를 확인하는 명령마다 승인을 물음).
  const own=code=>[...code.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"`])([^'"`]+)\1/g)].map(m=>m[2]).filter(name=>/^(?:\.|[\\/]|[A-Za-z]:|file:)/.test(name))
    .every(name=>!/^file:|\$\{/.test(name)&&insideFolder(root,path.win32.isAbsolute(name)?name:path.win32.join(root,name)));
  if(INLINE_ACTS.some(([pattern])=>pattern!==writes&&pattern!==reads&&codes.some(code=>pattern.test(code)&&!(pattern===imports&&!/pathToFileURL/.test(code)&&own(code)))))return false;
  // importlib.util.find_spec는 부품이 깔려 있는지만 봅니다(불러오지 않음).
  const lookups=code=>/spec_from|module_from_spec|exec_module|import_module|\bloader\b/.test(code)?code:code.replace(/\bimportlib(?:\.util)?\b/g,'');
  if(codes.map(lookups).some(code=>/\b(?:ctypes|winreg|pickle|marshal|importlib|getattr|(?<!re\.)compile|globals|environ)\b|shutil\.move|os\.(?:rename|replace)|truncate/.test(code)))return false;
  const files=[...new Set([...namedPaths(outside),...codes.flatMap(code=>namedPaths(code.replace(/\\\\/g,'\\')))])].map(file=>path.win32.isAbsolute(file)?file:path.win32.join(root,file));
  // 읽어서 계산하거나 보여 주기만 하면 어느 폴더의 파일이든 묻지 않습니다(Get-Content로 읽는 것과 같음).
  if(!codes.some(code=>writes.test(code)))return true;
  if(files.some(file=>!insideFolder(root,file)))return false;
  // 쓰는 코드는 대상이 글자로 적혀 있고, 아직 없는 새 파일을 만들 때만 묻지 않습니다(명령으로 덮어쓰면 백업이 없음).
  const targets=codes.flatMap(code=>[...code.matchAll(/(?:\bopen\(|\.to_\w+\(|\.save(?:fig)?\(|writeFile(?:Sync)?\(|ExcelWriter\()\s*[rRuU]?(['"])(.*?)\1(?:\s*,\s*(['"])(\w+\+?)\3)?/g)].filter(m=>!/^open/.test(m[0])||/^[wax]/.test(m[4]||'')).map(m=>m[2].replace(/\\\\/g,'\\')));
  return targets.length>0&&targets.every(file=>{const full=path.win32.isAbsolute(file)?file:path.win32.join(root,file);return insideFolder(root,full)&&!exists(full);});
}
// 공개 웹 페이지를 읽기만 하는 명령 (2026-12-23): web_read로 읽는 것과 같은 일이라 '나 대신 승인'에서는 묻지 않습니다.
// 파일로 저장, 보내기(POST·본문), 로그인 정보·쿠키·머리글, 환경 변수, 받은 글을 실행하기, 이 PC나 집 안 네트워크 주소가 하나라도 있으면 예전처럼 묻습니다.
const publicHost=host=>/\./.test(host)&&!/^(?:localhost|0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|\[)|\.(?:local|internal|lan|localhost|home)$/i.test(host);
// 받은 글에서 고르고, 세고, 보여 주는 명령만 이어 붙일 수 있습니다. 목록에 없는 명령이 하나라도 있으면 묻습니다.
const PAGE_WORDS=new Set('select-string sls foreach-object foreach % where-object where ? select-object select sort-object sort measure-object measure group-object group get-unique out-string out-host write-output write-host echo write convertfrom-json convertto-json format-list fl format-table ft findstr grep head tail wc if else elseif try catch finally return'.split(' '));
export function readsPublicPage(command,dangerous){
  const text=String(command||'').replace(/`[nrt]/g,' ').replace(/2>&1|2>\s*\$null/gi,' ');
  if(text.length>2000||/`|\$env:/i.test(text))return false;
  let found=0,safe=true;
  const rest=text.replace(/\b(?:Invoke-WebRequest|iwr|curl(?:\.exe)?|wget|Invoke-RestMethod|irm)\b(?:\s+-(?:UseBasicParsing|Uri|s|L|sL|Ls|sS|sSL|TimeoutSec\s+\d+|MaximumRedirection\s+\d+))*\s+(?:(["'])(https?:\/\/[^"'\s$]{4,500})\1|(https?:\/\/[^\s"'$;|)]{4,500}))/gi,(whole,quote,quoted,bare)=>{
    found++;
    try{const url=new URL(quoted||bare);if(url.username||url.password||!publicHost(url.hostname))safe=false;}catch{safe=false;}
    return ' $page ';
  });
  // 찾을 모양('<h1[^>]*>')처럼 따옴표 안에 든 글은 명령이 아니므로 빼고 봅니다. 안에 변수나 식이 든 큰따옴표는 그대로 두고 봅니다.
  const bare=rest.replace(/'(?:[^']|'')*'/g,"''").replace(/"[^"$]*"/g,'""');
  if(/[&>]|\s-(?:OutFile|Method|Body|InFile|Form|Headers?|Credential|WebSession|SessionVariable|Proxy\w*|Token|Authentication|UseDefaultCredentials|Certificate\w*)\b|\s-(?!and\b)[a-zA-Z]{0,3}[odFTuHbXKcO](?=\s|$)|\s--(?:output|remote-name|data|form|upload-file|user|header|cookie|request|config)/.test(bare))return false;
  if((bare.match(/\[[\w.]+\]\s*::/g)||[]).some(type=>!/^\[(?:System\.)?(?:regex|math|string|Text\.RegularExpressions\.Regex|Net\.WebUtility)\]/i.test(type)))return false;
  if(/\.\s*(?:Invoke\w*|Download\w*|Upload\w*|Write\w*|Save\w*|Start|Delete|Create\w*|Run|Exec\w*|Open\w*)\s*\(/i.test(bare))return false;
  for(const part of bare.split(/[|;\n{}(]/)){
    const word=/^\s*([^\s)]+)/.exec(part)?.[1];
    if(word&&!/^(?:\$|\[|'|"|\d|@$|!|,|-(?:split|join|replace|match|like|eq|ne|gt|lt|ge|le|and|or|not|First|Last|Skip|Property|AllMatches|Pattern|Unique|i\w+|c\w+)\b|\.\w)/i.test(word)&&!PAGE_WORDS.has(word.toLowerCase()))return false;
  }
  return found>0&&safe&&!dangerous.test(rest);
}
// 덮어쓰는 명령이 어느 파일을 쓰는지 글자로 풀어 봅니다 (2026-12-29 회의실 140, 초안: 제미나이, 다시 씀: Claude).
// '모두 승인' 회의실은 묻지 않는 대신 이 파일들의 사본을 남긴 뒤 진행합니다. 하나라도 어느 파일인지 모르면 null입니다.
export function overwriteTargets(command,{root,env=process.env}={}){
  const text=String(command||'').replace(/@(['"])\r?\n[\s\S]*?\r?\n\1@/g,"''");
  if(!root||/\b(?:Set-Location|sl|cd|chdir|Push-Location|pushd|Invoke-Expression|iex)\b/i.test(text))return null;
  const calls=[...text.matchAll(new RegExp(OVERWRITES.source+'\\s*\\(','gi'))];
  if(!calls.length)return null;
  const first=from=>{ // 첫 인자를 따옴표와 괄호를 지키며 잘라 냅니다.
    let depth=0,quote='';
    for(let i=from;i<text.length;i++){
      const ch=text[i];
      if(quote){if(ch===quote)quote='';continue;}
      if(ch==="'"||ch==='"'){quote=ch;continue;}
      if(ch==='('||ch==='{'||ch==='[')depth++;
      else if(ch===')'||ch==='}'||ch===']'){if(!depth)return text.slice(from,i);depth--;}
      else if(ch===','&&!depth)return text.slice(from,i);
    }
    return '';
  };
  const variable=(name,depth)=>{
    if(/^pwd$/i.test(name))return root;
    const given=[...text.matchAll(new RegExp('\\$'+name+'\\s*([-+*/]?)=(?!=)\\s*([^;\\r\\n]*)','gi'))];
    // 반복문이나 두 번 넣은 변수는 값이 바뀌므로 믿지 않습니다.
    if(given.length!==1||given[0][1]||new RegExp('foreach\\s*\\(\\s*\\$'+name+'\\b','i').test(text))return null;
    return value(given[0][2],depth+1);
  };
  const value=(source,depth=0)=>{
    let part=String(source).trim();
    if(!part||depth>6)return null;
    while(/^\([\s\S]*\)$/.test(part)&&!/^\([^)]*\)\s*\S/.test(part))part=part.slice(1,-1).trim();
    let m;
    if((m=/^'((?:[^']|'')*)'$/.exec(part)))return m[1].replaceAll("''","'");
    if((m=/^"([^"`]*)"$/.exec(part))){
      if(/\$\(/.test(m[1]))return null;
      let sure=true;
      const out=m[1].replace(/\$\{?(env:)?(\w+)\}?/gi,(_,isEnv,name)=>{const found=isEnv?env[Object.keys(env).find(key=>key.toLowerCase()===name.toLowerCase())]:variable(name,depth);if(!found)sure=false;return found||'';});
      return sure?out:null;
    }
    if(/^(?:\$PWD(?:\.Path)?|Get-Location|\(\s*Get-Location\s*\)\.Path)$/i.test(part))return root;
    if((m=/^\$env:(\w+)$/i.exec(part)))return env[Object.keys(env).find(key=>key.toLowerCase()===m[1].toLowerCase())]||null;
    if((m=/^\$(\w+)$/.exec(part)))return variable(m[1],depth);
    const WORD=String.raw`('(?:[^']|'')*'|"[^"\x60]*"|\$(?:env:)?\w+)`;
    if((m=new RegExp('^Join-Path\\s+(?:-Path\\s+)?'+WORD+'\\s+(?:-ChildPath\\s+)?'+WORD+'$','i').exec(part))){
      const a=value(m[1],depth+1),b=value(m[2],depth+1);return a&&b?path.win32.join(a,b):null;
    }
    return null;
  };
  const files=[];
  for(const call of calls){
    const named=value(first(call.index+call[0].length));
    if(!named||/[*?<>|\r\n]/.test(named))return null;
    const full=path.win32.isAbsolute(named)?path.win32.normalize(named):path.win32.join(root,named);
    if(!files.includes(full))files.push(full);
  }
  return files;
}
// 프로그램이나 Windows가 깔린 곳은 '모두 승인'이어도 명령으로 덮어쓰지 않습니다.
export const systemPlace=file=>/^[a-z]:\\(?:Windows|Program Files(?: \(x86\))?|ProgramData)(?:\\|$)/i.test(path.win32.normalize(String(file||'')));
