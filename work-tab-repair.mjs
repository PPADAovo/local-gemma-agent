// 작업 탭 연결 프로그램 자동 복구 (2026-12-03)
// Chrome 확장 "PPADA 에이전트 작업 탭"은 Windows에 등록된 연결 프로그램(네이티브 메시징 호스트)을 통해 이 앱과 이야기합니다.
// 그 등록은 등록할 때의 앱 폴더 경로를 그대로 적어 두기 때문에, 앱 폴더를 옮기거나 이름을 바꾸면
// 없는 파일을 가리키게 되어 확장이 영영 연결되지 않습니다(실제 사례: "바탕화면\어디서나 작업" → "바탕화면\에이전트"로
// 바꾼 뒤 3주 동안 "Chrome 작업 탭 확장 연결을 확인해 주세요"만 나오고 웹 작업이 사용자 Chrome 화면 조작으로 빠짐).
// 연결이 안 될 때 등록된 경로가 지금 앱 폴더인지 확인하고, 아니면 다시 등록합니다(창을 띄우지 않는 -RegisterOnly).
import {appDataDir} from './app-data.mjs';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// 등록된 실행 묶음(host-chrome.cmd) 안에 적힌, 실제로 실행될 work-tab-host.mjs 경로를 꺼냅니다.
export function hostTargetOf(cmdText){
  const found=/Buffer\.from\('([A-Za-z0-9+/=]+)'/.exec(String(cmdText||''));
  if(!found)return '';
  try{return Buffer.from(found[1],'base64').toString('utf8');}catch{return '';}
}
const samePath=(a,b)=>path.win32.normalize(String(a)).toLowerCase()===path.win32.normalize(String(b)).toLowerCase();
function registerHost(){
  const script=fileURLToPath(new URL('./work-tab-setup.ps1',import.meta.url));
  return new Promise((ok,fail)=>{
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-RegisterOnly'],{windowsHide:true,stdio:'ignore'});
    const timer=setTimeout(()=>{child.kill();fail(Error('연결 프로그램 등록 시간 초과'));},20000);
    child.once('error',e=>{clearTimeout(timer);fail(e);});
    child.once('exit',code=>{clearTimeout(timer);code===0?ok():fail(Error('연결 프로그램 등록 실패(코드 '+code+')'));});
  });
}
// 반환: {repaired:false} 이미 지금 폴더를 가리킴 / {repaired:true, previous} 다시 등록함.
export async function repairWorkTabHost({brand='chrome',dataDir=appDataDir(),hostFile=fileURLToPath(new URL('./work-tab-host.mjs',import.meta.url)),register=registerHost}={}){
  let current='';
  try{current=hostTargetOf(fs.readFileSync(path.join(dataDir,'work-tab','host-'+brand+'.cmd'),'latin1'));}catch{}
  if(current&&samePath(current,hostFile))return {repaired:false,target:current};
  await register();
  return {repaired:true,previous:current};
}

// ── 왜 연결되지 않는지 진단 (2026-12-03) ─────────────────────────────────────────────
// "확장 연결을 확인해 주세요"만으로는 사용자가 무엇을 해야 할지 알 수 없었습니다. Chrome 설정에서 확장의 실제 상태를 읽어
// 없는지 · 예전 폴더에서 불러와 깨졌는지 · 꺼져 있는지 · 켜져 있는데 아직 붙지 않았는지를 가려 알려 줍니다.
export const WORK_TAB_EXTENSION='bdmngkkapokdcpkenjanackopcimfhia';
const readJson=file=>{try{return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}catch{return null;}};
// 반환 state: loaded(지금 폴더에서 켜짐) · elsewhere(다른 폴더에서 켜짐) · disabled(꺼짐) · gone(불러온 폴더가 없어짐) · missing(없음) · unknown(읽지 못함)
export function chromeExtensionState({userData=path.join(process.env.LOCALAPPDATA||'','Google','Chrome','User Data'),id=WORK_TAB_EXTENSION,folder=fileURLToPath(new URL('./work-tab',import.meta.url)),exists=fs.existsSync}={}){
  const local=readJson(path.join(userData,'Local State'));
  if(!local)return {state:'unknown'};
  const last=local.profile?.last_used;
  const names=[...new Set([last,...Object.keys(local.profile?.info_cache||{}),'Default'].filter(name=>typeof name==='string'&&name&&path.basename(name)===name&&!/[\\/]/.test(name)))];
  const rank={loaded:5,elsewhere:4,disabled:3,gone:2,missing:1};
  let best=null;
  for(const name of names){
    const secure=readJson(path.join(userData,name,'Secure Preferences')),plain=readJson(path.join(userData,name,'Preferences'));
    if(!secure&&!plain)continue;
    const entry=secure?.extensions?.settings?.[id]||plain?.extensions?.settings?.[id];
    let found;
    if(!entry)found={state:'missing'};
    else{
      const from=typeof entry.path==='string'?entry.path:'';
      const off=entry.state===0||(Array.isArray(entry.disable_reasons)?entry.disable_reasons.length>0:Number(entry.disable_reasons)>0);
      if(from&&path.win32.isAbsolute(from)&&!exists(path.win32.join(from,'manifest.json')))found={state:'gone',from};
      else if(off)found={state:'disabled',from};
      else found={state:from&&!samePath(from,folder)?'elsewhere':'loaded',from};
    }
    found.profile=name;
    if(!best||rank[found.state]>rank[best.state]||(rank[found.state]===rank[best.state]&&name===last))best=found;
  }
  return best||{state:'unknown'};
}
// 사용자가 바로 할 수 있는 한 가지 조치를 말로 돌려줍니다. stage는 work-tab-client의 workTabFailure().
export function workTabAdvice(extension={},stage=''){
  const name='"PPADA 에이전트 작업 탭"';
  if(extension.state==='missing')return 'Chrome에 '+name+' 확장이 없습니다. "Gemma 작업 탭 연결" 창의 순서대로 확장을 불러오세요(앱 폴더의 "작업 탭 연결.cmd").';
  if(extension.state==='gone')return name+' 확장이 예전 폴더('+extension.from+')에서 불러와져 있었는데 그 폴더가 없어져 Chrome이 확장을 껐습니다. Chrome 확장 관리에서 그 확장을 삭제한 뒤 "Gemma 작업 탭 연결" 창의 순서대로 지금 폴더에서 다시 불러오세요(앱 폴더의 "작업 탭 연결.cmd").';
  if(extension.state==='disabled')return 'Chrome 확장 관리에서 '+name+' 확장이 꺼져 있습니다. 켜 주세요(개발자 모드도 켜져 있어야 합니다).';
  if(extension.state==='loaded'||extension.state==='elsewhere'){
    if(stage==='identity')return '확장은 켜져 있지만 앱 확인 단계에서 실패했습니다. PPADA 에이전트를 완전히 종료한 뒤 다시 켜 보세요. 이유는 설정 폴더(LocalGemmaDesktop)의 work-tab-host.log에 남습니다.';
    return '확장은 켜져 있지만 앱에 붙지 않았습니다. Chrome 오른쪽 위 퍼즐 아이콘에서 '+name+'을 한 번 누르면 바로 다시 연결합니다. 그래도 안 되면 Chrome을 완전히 종료한 뒤 다시 켜세요.';
  }
  return 'Chrome 확장 관리에 '+name+'이 켜져 있는지 확인하고, 없으면 앱 폴더의 "작업 탭 연결.cmd"를 실행해 확장을 불러오세요.';
}
// 확장을 다시 불러와야 할 때 안내 창("작업 탭 연결.cmd"와 같은 창)을 대신 띄웁니다. 요청마다 뜨지 않게 10분에 한 번만.
export function openWorkTabGuide({dataDir=appDataDir(),now=Date.now(),launch}={}){
  const mark=path.join(dataDir,'work-tab-guide.json');
  if(now-(Number(readJson(mark)?.shown)||0)<600000)return false;
  try{fs.mkdirSync(dataDir,{recursive:true});fs.writeFileSync(mark,JSON.stringify({shown:now}));}catch{}
  try{
    if(launch)launch();
    else spawn('powershell.exe',['-NoProfile','-STA','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',fileURLToPath(new URL('./work-tab-setup.ps1',import.meta.url))],{detached:true,windowsHide:true,stdio:'ignore'}).unref();
    return true;
  }catch{return false;}
}
