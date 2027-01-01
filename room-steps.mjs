// AI 회의실 담당자가 지금 무엇을 하는지 한 줄로 보여 주고, 어디에 시간이 들었는지 로그에 남깁니다 (2026-12-23, 초안: 제미나이, 검토·수정: Claude).
// - 파일 하나를 고치는 4~6분 동안 "파일 수정 중"만 보여 멈춘 것처럼 보였습니다.
// - 명령 본문과 출력에는 비밀 값이 섞일 수 있어, 하는 일의 종류와 파일 이름만 씁니다.
const EXT='mjs|js|cjs|ts|tsx|jsx|cs|xaml|ps1|json|html|css|py|md|csproj|sh';
const FILE=new RegExp('[^\\s"\'`()\\[\\]{}=:,;/\\\\<>|*?]+\\.(?:'+EXT+')(?![\\w.])','gi');
const TEST=/\bnode(?:\.exe)?["']?\s+--test\b|\bnpm(?:\.cmd)?\s+(?:test|run)\b/i;
const SEARCH=/\b(?:rg|grep|Select-String|findstr|Get-ChildItem|gci|ls|dir|tree|find)\b/i;
const READ=/\b(?:Get-Content|gc|cat|type|sed|head|tail|more)\b/i;

const filesIn=(...texts)=>[...new Set(texts.filter(x=>typeof x==='string').flatMap(x=>x.match(FILE)??[]))].slice(0,3);
const commandKind=command=>TEST.test(command)?'test':SEARCH.test(command)?'search':READ.test(command)?'read':'run';
const strings=(value,depth=0)=>typeof value==='string'?[value]:value&&typeof value==='object'&&depth<4?Object.values(value).flatMap(x=>strings(x,depth+1)):[];

// codex exec --json의 한 줄. 끝난 명령에는 읽은 파일 내용이 통째로 들어 있어, 필요한 앞부분만 봅니다.
export function codexStep(line){
 if(typeof line!=='string'||!/^\s*\{"type":"item\.(?:started|completed)"/.test(line))return null;
 let row;
 try{row=JSON.parse(line.length>200000?line.slice(0,line.indexOf(',"aggregated_output"'))+'}}':line);}catch{return null;}
 const {item}=row,phase=row.type==='item.started'?'start':'end',id=String(item?.id??'');
 if(item?.type==='web_search')return {id,phase,kind:'web',files:[]};
 if(item?.type==='command_execution')return {id,phase,kind:commandKind(String(item.command??'')),files:/(?:password|api[_-]?key|token\s*[:=]|secret\s*[:=]|bearer\s|sk-)/i.test(item.command)?[]:filesIn(item.command),...(item.status==="failed"||item.exit_code>0?{failed:true}:{})};
 if(item?.type==='file_change')return {id,phase,kind:'edit',files:filesIn(...(Array.isArray(item.changes)?item.changes:[]).map(x=>x?.path))};
 return item?.type==='reasoning'?{id,phase,kind:'think',files:[]}:null;
}
// Gemini CLI(ACP)의 session/update 한 건.
export function acpStep(update){
 if(!['tool_call','tool_call_update'].includes(update?.sessionUpdate))return null;
 const id=String(update.toolCallId??''),phase=['completed','failed'].includes(update.status)?'end':'start';
 const kind=({read:'read',edit:'edit',delete:'edit',move:'edit',search:'search',think:'think',fetch:'run',other:'run'})[update.kind]??
  (update.kind==='execute'?commandKind(strings(update.rawInput).concat(update.title??'').join(' ')):null);
 const failure=update.status==='failed'?{failed:true}:{};
 if(!kind)return phase==='end'?{id,phase,kind:'',files:[],...failure}:null;
 const places=(Array.isArray(update.locations)?update.locations:[]).map(x=>x?.path);
 return {id,phase,kind,...failure,files:filesIn(...(places.length?places:[update.rawInput?.file?.path,update.rawInput?.file_path,update.rawInput?.path]))};
}
// Stream events carry input, output and private reasoning. Only forward operation metadata.
// Per CLI call. Only use block boundaries, never the thinking, signature or text deltas.
export function claudeStepStream(){
 let seq=0;
 const pending=new Map(),completed=new Map();
 return line=>{
  if(typeof line!=='string')return [];
  let row;
  try{row=JSON.parse(line);}catch{return [];}
  const parent=String(row?.parent_tool_use_id||'');
  if(row?.type==='stream_event'){
   const event=row.event,key=parent+'#'+event?.index;
   if(event?.type==='message_start')completed.delete(parent);
   if(event?.type==='content_block_start'&&event.content_block?.type==='thinking'&&!pending.has(key)){
    const step={id:'thinking-'+(++seq),kind:'think',files:[]};
    pending.set(key,step);
    return [{...step,phase:'start'}];
   }
   if(event?.type==='content_block_stop'&&pending.has(key)){
    const step=pending.get(key);pending.delete(key);
    completed.set(parent,(completed.get(parent)||0)+1);
    return [{...step,phase:'end'}];
   }
   return [];
  }
  const steps=claudeBlocks(row);
  return steps.filter(step=>{
   if(step.kind!=='think'||!completed.get(parent))return true;
   completed.set(parent,completed.get(parent)-1);return false;
  });
 };
}
export function claudeSteps(line){
 let row;
 try{row=JSON.parse(line);}catch{return [];}
 return claudeBlocks(row);
}
function claudeBlocks(row){
 const blocks=row?.message?.content;
 if(!Array.isArray(blocks))return [];
 const out=[];
 for(const block of blocks){
  if(row.type==='user'&&block?.type==='tool_result'){
   out.push({id:String(block.tool_use_id||''),kind:'',phase:'end',failed:block.is_error===true});
  }else if(row.type==='assistant'&&['tool_use','server_tool_use'].includes(block?.type)){
   const input=block.input||{};
   const kind=({TodoWrite:'plan',TaskCreate:'plan',TaskUpdate:'plan',TaskList:'plan',TaskGet:'plan',Agent:'delegate',Task:'delegate',NotebookEdit:'edit',LS:'list',web_search:'web',web_fetch:'web',Read:'read',Glob:'search',Grep:'search',Edit:'edit',Write:'edit',WebSearch:'web',WebFetch:'web',Bash:commandKind(typeof input.command==='string'?input.command:''),PowerShell:commandKind(typeof input.command==='string'?input.command:'')})[block.name];
   if(typeof kind==='string')out.push({id:String(block.id||''),kind,phase:'start',files:['read','edit','search'].includes(kind)?filesIn(input.file_path,input.path,input.notebook_path):[]});
  }else if(row.type==='assistant'&&block?.type==='thinking'){
   out.push({kind:'think',phase:'end',files:[]});
  }
 }
 return out;
}
const safeNames=files=>(Array.isArray(files)?files:[]).filter(x=>typeof x==='string'&&/^[\p{L}\p{N}_.-]{1,90}$/u.test(x)&&!/(?:secret|password|token|credentials?|api[_-]?key|^sk-|^\.env|[A-Za-z0-9_-]{32})/i.test(x));
export function stepLabel({kind,files=[]}={}){
 const names=safeNames(files).map(name=>name==='회의요청.md'?'요청 내용':name).join(', ');
 return ({plan:'할 일 정리 중',delegate:'분담 작업 중',list:'폴더 목록 확인 중',web:'공개 자료 검색 중',read:names?names+' 읽는 중':'소스 읽는 중',search:names?names+'에서 찾는 중':'관련 코드 찾는 중',edit:names?names+' 고치는 중':'파일 고치는 중',
  test:'시험 돌리는 중',run:'명령 실행 중',think:'생각하는 중'})[kind]??'';
}
const spent=ms=>{const s=Math.max(0,Math.round(ms/1000));return s<60?s+'초':Math.floor(s/60)+'분'+(s%60?' '+s%60+'초':'');};
export function stepWatcher({emit,record,clock=Date.now,gap=700}={}){
 const started=clock(),seen=new Map(),counts=new Map();
 let last=started,after='시작',longest=0,where='',firstEdit=null,shown='',shownAt=-Infinity;
 const idle=now=>{if(now-last>longest){longest=now-last;where=after;}last=now;};
 return {
  see(step){
   if(!step)return;
   const now=clock();
   idle(now);
   // 같은 일이 시작과 끝으로 두 번 오므로 한 번만 셉니다. 끝 알림에는 종류가 빠질 수 있습니다.
   const known=step.id&&seen.get(step.id),kind=step.kind||known?.kind;
   if(!kind)return;
   const label=stepLabel({kind,files:step.files?.length?step.files:known?.files});
   after=label;
   const entry=known||{kind,files:step.files,at:now};
   if(!known){if(step.id)seen.set(step.id,entry);counts.set(kind,(counts.get(kind)||0)+1);}
   if(record&&(!known||step.phase==='end'&&!entry.ended)){
    const end=step.phase==='end';
    entry.ended=end;
    const action=({plan:'할 일 정리',delegate:'분담 작업',list:'폴더 목록',think:'생각 정리',search:'검색',read:'읽기',edit:'편집',web:'웹 검색',test:'시험 실행',run:'명령 실행'})[kind];
    // Command arguments, search terms, and result bodies never go to the transcript.
    const names=safeNames(step.files?.length?step.files:entry.files);
    const duration=end&&known?' · '+spent(now-entry.at):'';
    if(typeof action==='string')record(action+(step.failed?' 실패':end?' 종료':' 시작')+(names.length?' · '+names.join(', '):'')+duration);
   }
   if(kind==='edit')firstEdit??=now-started;
   if(kind==='think'&&step.phase==='start'&&!known)emit?.(label);
   if(kind==='think'&&step.phase==='end'&&known)emit?.('답변 준비 중');
   if(kind==='think'||step.phase==='end'&&kind!=='edit'||label===shown||kind!=='edit'&&now-shownAt<gap)return;
   shown=label;shownAt=now;emit?.(label);
  },
  summary(){
   if(!counts.size)return '';
   const now=clock();
   idle(now);
   return [...[['plan','계획'],['delegate','분담'],['list','목록'],['read','읽기'],['search','찾기'],['web','웹 검색'],['edit','고치기'],['test','시험'],['run','명령'],['think','생각']].filter(([k])=>counts.get(k)).map(([k,name])=>name+' '+counts.get(k)),
    firstEdit===null?'고침 없음':'첫 고침까지 '+spent(firstEdit),'가장 긴 빈 시간 '+spent(longest)+'('+where+' 다음)','모두 '+spent(now-started)].join(' · ');
  }
 };
}
