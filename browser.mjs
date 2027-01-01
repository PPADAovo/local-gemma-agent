// 브라우저 조작: 에이전트 전용 Chrome/Edge 창을 Chrome DevTools Protocol(CDP)로 직접 다룹니다.
// 화면 좌표를 찍는 방식이 아니라 페이지의 버튼·입력칸 목록을 읽고 누르기 때문에 웹에서 훨씬 정확합니다.
// 데스크톱은 연결된 Chrome 확장의 프로필에서 만든 작업 전용 탭을 씁니다. 미리보기만 별도 프로필을 사용합니다.
import {appDataDir} from './app-data.mjs';
import {connectWorkTab,workTabFailure} from './work-tab-client.mjs';
import {repairWorkTabHost,chromeExtensionState,workTabAdvice,openWorkTabGuide} from './work-tab-repair.mjs';
import {fork,spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {startPreview} from './preview-server.mjs';
import {browserTaskLabel} from './browser-task-label.mjs';
import {browserLaunchEnvironment,showWorkWindow} from './browser-display.mjs';


function checkBrowserPermission(brand=process.env.GEMMA_BROWSER_BRAND==='edge'?'msedge':'chrome'){
  if(!process.env.LOCALAPPDATA)return;
  const file=path.join(appDataDir(),'preferences.json');
  if(!fs.existsSync(file))return;
  const settings=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  if(settings.computerUse===false || settings.disabledApps?.includes(brand))throw Error('설정에서 브라우저 제어가 꺼져 있습니다: '+brand);
  return settings;
}
const previewRenderer=new URL(import.meta.url).searchParams.has('preview');
let renderer,previewActive=false;
let activeBrand;
let base=!previewRenderer && process.env.AGENT_BROWSER_PORT?'http://127.0.0.1:'+Number(process.env.AGENT_BROWSER_PORT):'';
let owner, starting, borrowedTab, bridge, bridgeAttempt, leaveOpen=false;
let label=browserTaskLabel(),navigated=false;
let browserRequest='';
// 되돌릴 수 없는 버튼(제출·결제·삭제·전송 등) 승인 훅 (2026-12-08: 퀴즈 "제출 및 종료" 앞에서 묻지도 누르지도 않고 루프하던 문제).
// agent.mjs가 '나 대신 승인' 모드에서 승인 카드 함수를 넣어 줍니다. 같은 페이지에서 한 번 승인하면 2분 동안 다시 묻지 않습니다.
let browserApprover=null;const approvedPages=new Map();
export function setBrowserApprover(fn){browserApprover=typeof fn==='function'?fn:null;}
const IRREVERSIBLE=/제출|submit|결제|구매하기|주문하기|송금|이체|삭제|탈퇴|발송|전송|보내기|게시하기|delete|purchase|pay now|place order/i;
export function setBrowserTask(request){browserRequest=String(request||'');label=browserTaskLabel(request);}
export async function hasWorkTab({guide=true}={}){
  if(previewRenderer)return false;
  checkBrowserPermission();
  if(bridge)return true;
  if(!bridgeAttempt)bridgeAttempt=(async()=>{
    bridge=await connectWorkTab();
    if(bridge || process.platform!=='win32' || !process.env.GEMMA_INBOX ||
       process.env.AGENT_BROWSER_PORT || process.env.GEMMA_BROWSER_BRAND==='edge')return Boolean(bridge);
    // 연결이 안 되면 먼저, 등록된 연결 프로그램이 지금 앱 폴더를 가리키는지 확인하고 아니면 다시 등록합니다
    // (앱 폴더를 옮기거나 이름을 바꾸면 예전 경로를 가리켜 영영 연결되지 않았습니다).
    let repaired=false;
    try{repaired=(await repairWorkTabHost()).repaired;}catch{}
    const exe=findBrowser();
    if(!exe || path.basename(exe).toLowerCase()!=='chrome.exe')return false;
    // 확장이 실제로 어떤 상태인지 먼저 봅니다. 없거나 꺼져 있으면 기다려도 붙지 않으므로 바로 이유를 알리고 안내 창을 띄웁니다.
    let extension={state:'unknown'};
    try{extension=chromeExtensionState();}catch{}
    if(['missing','gone','disabled'].includes(extension.state)){
      if(guide)try{openWorkTabGuide();}catch{}
      throw Error('Chrome 작업 탭 확장 연결을 확인해 주세요. ('+workTabAdvice(extension,'')+')');
    }
    const stateFile=path.join(process.env.LOCALAPPDATA,'Google','Chrome','User Data','Local State');
    // 확장이 불러와진 프로필로 Chrome을 깨웁니다(마지막에 쓴 프로필이 다른 프로필이면 확장이 뜨지 않았습니다).
    const profile=extension.profile||JSON.parse(fs.readFileSync(stateFile,'utf8')).profile?.last_used;
    if(!profile || path.basename(profile)!==profile)throw Error('Chrome 프로필을 확인하지 못했습니다.');
    const child=spawn(exe,['--profile-directory='+profile,'--no-startup-window'],{detached:true,stdio:'ignore'});
    await new Promise((ok,fail)=>{child.once('spawn',ok);child.once('error',fail);});
    child.unref();
    // 다시 등록한 직후에는 확장이 다음 재연결 주기(1분)에 붙으므로 그때까지 기다립니다.
    // 확장이 켜져 있으면 다음 재연결 주기(최대 1분)까지 기다립니다. 예전에는 12초만 기다려 주기 사이에 걸리면 실패했습니다.
    const known=extension.state==='loaded'||extension.state==='elsewhere';
    // 연결 프로그램은 켜져 있는데 확장이 대답하지 않으면 한 번 해 보는 데 25초가 걸려, 횟수로 세면 한 시간 가까이 멈춥니다. 시간으로 끊습니다(2026-12-23).
    const began=Date.now(),wait=repaired||known?75000:15000;let told=0,refused=0;
    while(Date.now()-began<wait){
      const waited=Math.floor((Date.now()-began)/1000);
      if(waited-told>=10){told=waited;process.stderr.write('@progress '+JSON.stringify('Chrome 작업 탭이 연결되기를 기다리는 중 ('+waited+'초)')+'\n');}
      await pause(500);
      bridge=await connectWorkTab();
      if(bridge)return true;
      // 연결 프로그램이 이 앱이 아니라고 거듭 거절하면 더 기다려도 달라지지 않습니다.
      if(!repaired&&workTabFailure()==='identity'&&++refused>=6)break;
    }
    if(!repaired)throw Error('Chrome 작업 탭 확장 연결을 확인해 주세요. ('+workTabAdvice(extension,workTabFailure())+')');
    throw Error('Chrome 작업 탭 확장 연결을 확인해 주세요.'+(repaired?' (연결 프로그램이 예전 앱 폴더를 가리키고 있어 지금 폴더로 다시 등록했습니다. 그래도 연결되지 않으면 Chrome 확장 관리에서 "PPADA 에이전트 작업 탭"이 켜져 있는지 확인하세요.)':' (Chrome 확장 관리에 "PPADA 에이전트 작업 탭"이 켜져 있는지 확인하고, 없으면 앱 폴더의 "작업 탭 연결.cmd"를 실행해 확장을 불러오세요.)'));
  })().finally(()=>{bridgeAttempt=null;});
  return bridgeAttempt;
}
// Allow the user to sign in on the task tab. Never return form fields or account details.
export async function waitForCourseSignIn(timeoutMs=1800000){
  if(!bridge||!currentPageId)throw Error('로그인용 작업 탭이 없습니다.');
  await bridge.call('show');
  const end=Date.now()+timeoutMs;
  while(Date.now()<end){
    await pause(3000);
    const original=(await listPages()).find(p=>p.id===currentPageId);
    if(!original)throw Error('로그인 창이 닫혔습니다.');
    const tab=await connect(original);
    try{
      const ready=await evaluate(tab,`(()=>{if(!['https://lms.kmooc.kr','https://www.kmooc.kr','https://kmooc.kr'].includes(location.origin)||/login|signin|auth/i.test(location.pathname))return false;
        return ((location.hostname==='kmooc.kr'||location.hostname==='www.kmooc.kr')&&location.pathname==='/'&&document.readyState==='complete')||
          !!document.querySelector('a[href*="logout"],a[href*="log-out"]')||/로그아웃/.test(document.body?.innerText||'')||
          (location.hostname==='lms.kmooc.kr'&&location.pathname==='/course/view.php'&&document.querySelectorAll('li[id^="module-"]').length>0);})()`);
      if(ready)return true;
    }catch(err){if(!/context|navigat|target closed/i.test(err.message))throw err;}
    finally{tab.close();}
  }
  throw Error('K-MOOC 로그인 확인 시간 초과');
}
export async function pauseWorkTab(paused){if(bridge)await bridge.call(paused?'suspend':'resume');}
export async function leaveWorkTabOpen(){if(bridge)await bridge.call('keep');else if(owner?.connected){await new Promise((ok,fail)=>owner.send({keep:true},e=>e?fail(e):ok()));leaveOpen=true;}}
export async function useConnectedMail(){
  checkBrowserPermission("chrome");
  if(base || starting || await hasWorkTab())return;
  const legacy='http://127.0.0.1:9333';
  const pages=await fetch(legacy+'/json/list',{signal:AbortSignal.timeout(600)})
    .then(r=>r.json()).catch(()=>[]);
  const mail=Array.isArray(pages)&&pages.find(t=>t.type==='page' && /^https:\/\/mail\.google\.com\/mail\/u\/\d+\//.test(t.url));
  if(!mail)return;
  const session=await connect(mail);
  try{
    const {targetId}=await session.send('Target.createTarget',{url:'about:blank',background:true});
    borrowedTab=currentPageId=targetId;base=legacy;
    const page=await pageTarget('browser_read');
    const tab=await connect(page);
    try{await tab.send('Page.navigate',{url:new URL(mail.url).origin+new URL(mail.url).pathname});await waitLoad(tab,true);}
    finally{tab.close();}
  }finally{session.close();}
}
export function browserPageId(){return previewActive?renderer.browserPageId():currentPageId;}
export function browserEndpoint(){return previewActive?renderer.browserEndpoint():base;}
export async function closeBrowser(){
  if(renderer){await renderer.closeBrowser();renderer=null;previewActive=false;}
  previewServer?.close();previewServer=undefined;previewFilePath=undefined;
  if(bridge){try{await bridge.call('release');}finally{bridge.close();bridge=null;bridgeAttempt=null;currentPageId=undefined;navigated=false;leaveOpen=false;}return;}
  if(borrowedTab){
    try{await fetch(base+'/json/close/'+borrowedTab,{signal:AbortSignal.timeout(2000)});}
    finally{borrowedTab=null;currentPageId=undefined;base='';}
  }
  if(!owner)return;
  const child=owner;
  if(child.exitCode===null && child.signalCode===null){
    const exited=new Promise(resolve=>child.once('exit',resolve));
    if(leaveOpen && child.connected)await new Promise(resolve=>{
      const done=()=>{clearTimeout(timer);child.off('message',message);child.off('exit',done);resolve();};
      const message=m=>{if(m?.groupsEnded)done();};
      const timer=setTimeout(done,5000);
      child.on('message',message);child.once('exit',done);child.send({endGroups:true},error=>{if(error)done();});
    });
    if(child.connected)child.disconnect();
    if(!leaveOpen)await exited;else child.unref();
  }
  owner=null; starting=null; currentPageId=undefined; base='';leaveOpen=false;navigated=false;
}

function findBrowser(){
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  const candidates = [
    process.env.AGENT_BROWSER_PATH,
    path.join(pf,'Google','Chrome','Application','chrome.exe'),
    path.join(pf86,'Google','Chrome','Application','chrome.exe'),
    path.join(local,'Google','Chrome','Application','chrome.exe'),
    path.join(pf86,'Microsoft','Edge','Application','msedge.exe'),
    path.join(pf,'Microsoft','Edge','Application','msedge.exe'),
    '/usr/bin/chromium','/usr/bin/chromium-browser','/usr/bin/google-chrome'
  ].filter(Boolean);
  const requested=process.env.GEMMA_BROWSER_BRAND;
  return candidates.filter(p=>!requested || path.basename(p).toLowerCase()===(requested==='edge'?'msedge.exe':'chrome.exe')).find(p=>{try{return fs.statSync(p).isFile();}catch{return false;}});
}

async function json(url,method='GET'){
  const r=await fetch(base+url,{method,signal:AbortSignal.timeout(4000)});
  if(!r.ok)throw Error('브라우저 응답 오류 '+r.status);
  return r.json();
}

// 데스크톱 패널은 로그인된 확장 프로필을 유지합니다. 독립 미리보기 실행만 임시 프로필로 이어갈 수 있습니다.
let plainWindow=false;
async function workTabOrPlain(){
  if(plainWindow || base || starting)return false;
  try{
    const connected=await hasWorkTab({guide:false});
    if(!connected&&process.env.GEMMA_INBOX&&!previewRenderer)throw Error('로그인된 Chrome 작업 탭 확장에 연결하지 못했습니다. 확장을 켜고 다시 연결해 주세요.');
    return connected;
  }
  catch(error){
    // The desktop pane must keep the extension's logged-in profile. Replacing it
    // with a temporary profile would show a different account to the user.
    if(process.env.GEMMA_INBOX&&!previewRenderer)throw error;
    if(!findBrowser())throw error;
    plainWindow=true;
    process.stderr.write('@progress '+JSON.stringify('브라우저 작업 중 · Chrome 확장이 없어 로그인 없는 전용 창으로 진행합니다.')+'\n');
    return false;
  }
}
async function ensureBrowser(){
  if(await workTabOrPlain()){if(!currentPageId){const paneTicket=ignorePaneTicket?'':process.env.GEMMA_WORKTAB_TICKET;let target;
    if(paneTicket){
      try{target=await bridge.call('adopt',{ticket:paneTicket});}
      catch(error){
        // A popup belongs to its original session. Leave it untouched.
        if(error.message!=='팝업은 원래 작업에서만 제어합니다.')throw error;
        ignorePaneTicket=true;
      }
    }
    if(!target)target=await bridge.call('create',{label,downloadPath:process.env.USERPROFILE?path.join(process.env.USERPROFILE,'Downloads'):undefined});
    currentPageId=target.id;process.stderr.write('@worktab '+target.ticket+' '+(process.env.GEMMA_BROWSER_BRAND||'chrome')+'\n');
    // 데스크톱은 @worktab을 받은 패널이 이 작업 창을 붙입니다. 별도 show는 붙이는 중의 크기 변경과 경합하지 않게 생략합니다.
    if(!process.env.GEMMA_INBOX)await bridge.call('show');
    }return;}
  if(base)return;
  if(!starting)starting=new Promise((resolve,reject)=>{
    const exe=findBrowser();
    if(!exe){reject(Error('Chrome 또는 Edge를 찾지 못했습니다.'));return;}
    activeBrand=path.basename(exe).toLowerCase()==="msedge.exe"?"msedge":"chrome";
    checkBrowserPermission(activeBrand);
    owner=fork(new URL('./browser-owner.mjs',import.meta.url),[exe,JSON.stringify(label)],{env:browserLaunchEnvironment(process.env,previewRenderer),detached:true,execArgv:[],stdio:['ignore','ignore','ignore','ipc'],windowsHide:true});
    owner.once('error',reject);
    owner.once('exit',()=>reject(Error('작업 브라우저가 종료되었습니다.')));
    owner.once('message',message=>{
      if(message.error){reject(Error(message.error));return;}
      if(message.groupError)process.stderr.write('@progress '+JSON.stringify('작업 탭 그룹을 표시하지 못했습니다: '+message.groupError)+'\n');
      base='http://127.0.0.1:'+message.port;
      if(message.visible){
        createWorkWindow().then(()=>{if(process.env.GEMMA_INBOX)process.stderr.write('@browserpid '+message.pid+'\n');resolve();},reject);
        return;
      }
      resolve();
    });
  });
  await starting;
}

let currentPageId,previewServer,previewFilePath;
// 패널에서 넘겨받은 작업 창(티켓)이 사라진 뒤에는 그 티켓으로 다시 붙지 않고 새 작업 창을 만듭니다(제미나이 검수 2026-12-13).
let ignorePaneTicket=false;

async function createWorkWindow(){
  const version=await json('/json/version');
  const session=await connect(version,false);
  try{
    const {targetId}=await session.send('Target.createTarget',{url:'about:blank',newWindow:true,background:false,windowState:'normal'});
    currentPageId=targetId;
    const {windowId}=await session.send('Browser.getWindowForTarget',{targetId});
    // 미리보기도 오른쪽에 표시하고 실제 창 위치를 확인한 후 진행합니다.
    try{
      const page=(await json('/json/list')).find(t=>t.id===targetId);
      const tab=await connect(page,false);
      let result;
      try{({result}=await tab.send('Runtime.evaluate',{expression:'JSON.stringify([screen.availLeft||0,screen.availTop||0,screen.availWidth,screen.availHeight])',returnByValue:true}));}
      finally{tab.close();}
      await showWorkWindow(session,windowId,targetId,JSON.parse(result.value));
      process.stderr.write('@progress '+JSON.stringify('브라우저 작업 중 · 오른쪽 작업 창을 확인했습니다.')+'\n');
    }catch(error){throw Error('작업 브라우저 표시 실패: '+error.message);}
  }finally{session.close();}
}

// 작업 창이 사라진 경우 (2026-12-13): 작업 탭이 모두 닫히면 확장은 그 작업 창을 잊고, 탭 목록 요청에 빈 응답(undefined)을 줍니다.
// 예전에는 그 빈 응답에 .find를 불러 "Cannot read properties of undefined (reading 'find')"라는 뜻 모를 오류로 클릭이 실패했습니다.
let workWindowLost=false,lastPageUrl='',reopenedWindow=false;
// 자동으로 다시 열면 안 되는 주소(결제·제출·로그인 콜백·일회용 토큰): 이런 주소는 알려만 주고 모델이 browser_open으로 직접 열게 합니다.
const UNSAFE_REOPEN=/checkout|payment|\/pay(?:\/|$|\?)|submit|callback|oauth|[?&](?:token|code|state|sesskey)=/i;
const lostWindowError=()=>Error('작업 창(작업 탭)이 닫혀서 페이지가 없습니다. 같은 조작을 반복하지 말고 browser_open으로 페이지를 다시 여세요'+(lastPageUrl?' (마지막으로 본 주소: '+lastPageUrl+')':'')+'. 열린 뒤 새로 받은 B번호로 이어서 하세요.');
async function listPages(){
  if(bridge){
    const list=await bridge.call('list');
    workWindowLost=!Array.isArray(list);
    return workWindowLost?[]:list;
  }
  return (await json('/json/list')).filter(t=>t.type==='page' && t.webSocketDebuggerUrl);
}

async function pageTarget(tool){
  reopenedWindow=false;
  await ensureBrowser();
  let list=await listPages();
  if(workWindowLost){
    // 잊힌 작업 창의 탭 번호는 더 쓸 수 없습니다. 사용자가 Chrome에서 무엇을 하든(작업 창을 닫아도) 작업이 끊기지 않게,
    // 새 작업 창(작업 탭 그룹)을 만들어 이어 갑니다. 다시 열 주소를 모를 때만 browser_open을 요청합니다.
    currentPageId=undefined;ignorePaneTicket=true;
    if(tool!=='browser_open'&&(!lastPageUrl||UNSAFE_REOPEN.test(lastPageUrl)))throw lostWindowError();
    process.stderr.write('@progress '+JSON.stringify('브라우저 작업 중 · 작업 창이 닫혀 있어 새 작업 탭 그룹을 만들어 이어 갑니다.')+'\n');
    await ensureBrowser();
    list=await listPages();
    if(workWindowLost)throw Error('작업 창을 다시 열지 못했습니다. Chrome의 "PPADA 에이전트 작업 탭" 확장이 켜져 있는지 확인해 주세요.');
    reopenedWindow=tool!=='browser_open';
  }
  const current=list.find(page=>page.id===currentPageId);
  if(current)return current;
  if(currentPageId && !['browser_open','browser_read'].includes(tool))
    throw Error('직전에 읽은 탭이 닫혔습니다. browser_read로 대상 페이지를 다시 확인하세요.');
  const selected=list[0];
  if(!selected)throw Error('열려 있는 작업 페이지가 없습니다. 먼저 주소를 여세요.');
  currentPageId=selected.id;
  return selected;
}

class Session{
  constructor(ws){this.ws=ws;this.id=0;this.pending=new Map();
    ws.addEventListener('message',e=>{
      const m=JSON.parse(typeof e.data==='string'?e.data:Buffer.from(e.data).toString());
      const reply=this.pending.get(m.id);
      if(!reply)return;
      this.pending.delete(m.id);clearTimeout(reply.timer);
      m.error?reply.rej(Error(m.error.message)):reply.res(m.result);
    });
    ws.addEventListener('close',()=>{
      for(const reply of this.pending.values()){clearTimeout(reply.timer);reply.rej(Error('대상 탭 연결이 끊어졌습니다.'));}
      this.pending.clear();
    });
  }
  send(method,params={}){
    const id=++this.id;
    return new Promise((res,rej)=>{
      const timer=setTimeout(()=>{this.pending.delete(id);rej(Error('브라우저 명령 시간 초과: '+method));},20000);
      this.pending.set(id,{res,rej,timer});
      try{this.ws.send(JSON.stringify({id,method,params}));}
      catch(error){this.pending.delete(id);clearTimeout(timer);rej(error);}
    });
  }
  close(){try{this.ws.close();}catch{}}
}

function workTabSession(client,id){
  return {send:(method,params={})=>client.call('command',{id,method,params}),close(){}};
}

async function connect(t,enableRuntime=true){
  if(t.workTab)return workTabSession(bridge,t.id);
  if(typeof WebSocket==='undefined')throw Error('이 Node.js 버전은 브라우저 조작을 지원하지 않습니다. Node.js 22 이상으로 업데이트하세요.');
  const ws=new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res,rej)=>{ws.addEventListener('open',res,{once:true});ws.addEventListener('error',()=>rej(Error('브라우저 연결 실패')),{once:true});});
  const s=new Session(ws);
  try{if(enableRuntime)await s.send('Runtime.enable');}catch(error){s.close();throw error;}
  return s;
}

async function evaluate(s,expression){
  const r=await s.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  // 조작 도중 작업 창이 사라지면 확장이 빈 응답을 줍니다. 다음 browser_read가 작업 창을 확인하고 필요하면 다시 엽니다.
  if(!r)throw Error('작업 탭이 응답하지 않습니다(작업 창이 닫혔을 수 있습니다). browser_read로 페이지를 다시 확인하세요.');
  if(r.exceptionDetails)throw Error('페이지 스크립트 오류: '+(r.exceptionDetails.exception?.description||r.exceptionDetails.text));
  return r.result.value;
}

// 작업 창이 다른 창에 완전히 가려지면 크롬은 그 페이지를 숨김으로 다룹니다. 그때 마우스 이동은 전하지만 누르기는 오류 없이 버려서,
// 같은 곳을 되풀이해 눌러도 "변화를 확인하지 못했습니다"만 나왔습니다(2026-12-26 이 PC에서 확인: hidden, mousemove만 도착).
// 숨겨져 있을 때만, 누르고 입력하는 동안만 보이는 페이지로 다루게 합니다. 창을 앞으로 꺼내거나 사용자의 초점을 가져가지 않습니다.
const INPUT_TOOLS=new Set(['browser_click','browser_type','browser_key','browser_media']);
export async function showForInput(s,wait=ms=>new Promise(ok=>setTimeout(ok,ms))){
  const hidden=()=>evaluate(s,'document.visibilityState').then(state=>state==='hidden',()=>false);
  if(!await hidden())return null;
  // 예전 확장은 이 명령을 모릅니다. 그때는 예전처럼 그대로 진행합니다.
  try{await s.send('Emulation.setFocusEmulationEnabled',{enabled:true});}catch{return null;}
  for(let i=0;i<20&&await hidden();i++)await wait(100);
  // 숨은 동안 밀린 화면 크기가 한꺼번에 반영되므로, 새로 그린 뒤 크기가 세 번 이어서 같을 때까지 기다렸다가 좌표를 잽니다.
  await evaluate(s,'new Promise(ok=>{const late=setTimeout(ok,1000);requestAnimationFrame(()=>requestAnimationFrame(()=>{clearTimeout(late);ok();}));})').catch(()=>{});
  for(let i=0,same=0,last='';i<15&&same<3;i++){
    const size=await evaluate(s,'innerWidth+"x"+innerHeight').catch(()=>'');
    same=size===last?same+1:1;last=size;
    if(same<3)await wait(100);
  }
  return ()=>s.send('Emulation.setFocusEmulationEnabled',{enabled:false}).catch(()=>{});
}
async function waitLoad(s,waitForNavigation=false){
  let previous, stable=0;
  for(let i=0;i<40;i++){
    try{
      if(await evaluate(s,'document.readyState')==='complete' &&
         (!waitForNavigation || await evaluate(s,'location.href')!=='about:blank')){
        const state=await evaluate(s,PAGE_STATE);
        stable=state===previous ? stable+1 : 0;
        previous=state;
        if(stable>=4)break;
      }else{stable=0;previous=undefined;}
    }catch{}
    await new Promise(r=>setTimeout(r,250));
  }
}

// 페이지의 클릭·입력 가능한 요소에 번호(B1, B2…)를 붙이고 목록과 본문을 돌려줍니다.
// 옛 포털처럼 <frameset>/<iframe> 안에 실제 내용이 있는 페이지가 많습니다. 최상위 문서만 보면 빈 화면으로 읽힙니다.
// 같은 출처의 frame·iframe 문서까지 돌고(다른 출처는 브라우저가 막음), 클릭 좌표에는 frame 위치를 더합니다.
// 최신 웹 앱(웹 컴포넌트)은 버튼·입력칸을 열린 Shadow DOM 안에 둡니다. 문서마다 shadow root도 같은 좌표계의 문서로 함께 돕니다(문서당 요소 2만 개까지).
const FRAMES=`const __docs=(d=document,ox=0,oy=0,out=[])=>{const local=[d];let seen=0;const shadows=root=>{for(const el of root.querySelectorAll('*')){if(++seen>20000)return;if(el.shadowRoot){local.push(el.shadowRoot);shadows(el.shadowRoot);}}};shadows(d);for(const root of local)out.push({d:root,ox,oy});for(const root of local)for(const f of root.querySelectorAll('iframe,frame')){try{const cd=f.contentDocument;if(!cd||!cd.documentElement)continue;const r=f.getBoundingClientRect();__docs(cd,ox+r.left+f.clientLeft,oy+r.top+f.clientTop,out);}catch{}}return out;};const __find=id=>{for(const x of __docs()){const el=x.d.querySelector('[data-agent-id="'+id+'"]');if(el)return {el,ox:x.ox,oy:x.oy};}return null;};`;
// 긴 이름은 앞과 끝을 함께 남깁니다. 끝만 다른 이름("… 파일"과 "… 동영상")이 같은 항목으로 보이지 않게 합니다(2026-12-26 K-MOOC: 7번 중 5번을 파일로 누름). 링크 이름은 121자까지 그대로 둡니다.
export function shortName(text,max=60){
  const name=String(text||'').replace(/\s+/g,' ').trim();
  return name.length<=max?name:name.slice(0,max-21)+'…'+name.slice(-20);
}
// 실제로 누를 점을 고릅니다. 좁은 패널에서 두 줄로 접힌 글자 링크는 상자 정중앙이 두 줄 사이 빈틈이라, 정중앙을 누르면 링크가 아니라 뒤의 칸이 눌립니다(2026-12-26 K-MOOC).
// 정중앙이 그 요소면 예전처럼 정중앙을 쓰고, 아니면 가장 큰 줄의 가운데를 씁니다. 맞는 점이 없으면(다른 요소가 일부러 덮은 카드 링크) 정중앙 그대로입니다.
export function clickPoint(el){
  const root=el.getRootNode(),scope=typeof root.elementFromPoint==='function'?root:el.ownerDocument;
  const center=r=>({x:r.left+r.width/2,y:r.top+r.height/2});
  const hits=p=>{const hit=scope.elementFromPoint(p.x,p.y);return Boolean(hit&&el.contains(hit));};
  const box=el.getBoundingClientRect();
  const lines=[...el.getClientRects()].filter(r=>r.width>1&&r.height>1).sort((a,b)=>b.width*b.height-a.width*a.height);
  return [box,...lines].map(center).find(hits)||center(box);
}
export function kmoocLessonRows(document,location){
 if(location.hostname!=='lms.kmooc.kr'||location.pathname!=='/course/view.php')return [];
 const linguistics=new URLSearchParams(location.search).get('id')==='20392';
 return [...document.querySelectorAll('li[id^="module-"]')].flatMap(el=>{
   const link=el.querySelector('a');
   if(!link||!/동영상/.test(el.textContent))return [];
   const label=(link.innerText||link.textContent||'').trim();
   const match=el.textContent.match(/\[(\d+)주차\s*(\d+)차시\]/)||
     (linguistics?label.match(/^(\d+)-(\d+)(?=\s|$)/):null);
   const id=el.id.slice(7);
   return match&&/^\d+$/.test(id)?['KMOOC_VOD '+id+' '+match[1]+' '+match[2]]:[];
 });
}

const SNAPSHOT=`(()=>{${FRAMES}
  const shortName=${shortName};
  const W=el=>el.ownerDocument.defaultView||window;
  __docs().forEach(({d})=>d.querySelectorAll('[data-agent-id]').forEach(e=>e.removeAttribute('data-agent-id')));
  const sel='a[href],button,input:not([type=hidden]),textarea,select,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[role=radio],[role=option],[role=textbox],[contenteditable=true],[onclick],summary';
  const out=[];let n=0;
  let controls=__docs().flatMap(({d})=>[...d.querySelectorAll(sel)]);
  const inView=el=>{const r=el.getBoundingClientRect();return r.bottom>0 && r.top<W(el).innerHeight;};
  // 열린 팝업(모달) 감지 (2026-12-08): 팝업이 떠 있으면 뒤 화면 요소 120개에 밀려 팝업 버튼이 목록에서 잘리던 문제.
  // 팝업 안 요소만 [팝업] 표시로 보여 주고, 팝업 글도 본문 맨 앞에 붙입니다. <a>·<div>로 만든 팝업 버튼(cursor:pointer)도 잡습니다.
  const openBox=m=>{const r=m.getBoundingClientRect(),st=W(m).getComputedStyle(m);return r.width>40&&r.height>30&&r.bottom>0&&r.top<W(m).innerHeight&&st.display!=='none'&&st.visibility!=='hidden'&&Number(st.opacity||1)>0.05&&!m.closest('[aria-hidden=true]');};
  const modal=__docs().flatMap(({d})=>[...d.querySelectorAll('dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true],.modal.show,.modal.in,.swal2-popup,.layer_popup,.popup')]).filter(openBox).at(-1)||null;
  if(modal){
    const inside=controls.filter(el=>modal.contains(el));
    const extra=[...modal.querySelectorAll('a,span,div,li,label')].filter(el=>!inside.includes(el)&&!el.querySelector(sel)&&W(el).getComputedStyle(el).cursor==='pointer'&&(el.innerText||'').trim().length>0&&(el.innerText||'').trim().length<30);
    if(inside.length||extra.length)controls=[...inside,...extra];
  }
  for(const el of [...controls.filter(inView),...controls.filter(el=>!inView(el))]){
    const r=el.getBoundingClientRect();const st=W(el).getComputedStyle(el);const innerHeight=W(el).innerHeight,innerWidth=W(el).innerWidth;
    if(r.width<2||r.height<2||st.visibility==='hidden'||st.display==='none'||st.pointerEvents==='none'||
       el.closest('[inert],[aria-hidden=true]')||el.matches(':disabled,[aria-disabled=true]'))continue;
    // Responsive layouts can keep desktop and mobile inputs overlaid. Report the
    // control which actually receives a click at the visible part of its box.
    const visible=r.bottom>0 && r.right>0 && r.top<innerHeight && r.left<innerWidth;
    if(visible){
      const cx=(Math.max(0,r.left)+Math.min(innerWidth,r.right))/2;
      const cy=(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2;
      // Shadow DOM 안의 입력칸은 문서 기준으로는 바깥 host가 맞으므로, 그 shadow root 기준으로 확인합니다.
      const scope=el.getRootNode();
      const hit=(scope&&typeof scope.elementFromPoint==='function'?scope:el.ownerDocument).elementFromPoint(cx,cy);
      // Some stretched card links intentionally overlay the card through a
      // sibling. Apply the hit test only to text inputs.
      if(el.matches('input:not([type=checkbox]):not([type=radio]),textarea') && (!hit||!el.contains(hit)))continue;
    }
    if(n>=120)break;
    const id='B'+(++n);el.setAttribute('data-agent-id',id);
    const labelledBy=(el.getAttribute('aria-labelledby')||'').split(/\\s+/).filter(Boolean)
      .map(id=>el.ownerDocument.getElementById(id)?.textContent||'').join(' ').trim();
    let destination='';
    if(el.tagName==='A'){
      try{
        const link=new URL(el.href);
        if(['https:','http:'].includes(link.protocol)) destination=link.hostname+link.pathname;
      }catch{}
    }
    const label=shortName(el.getAttribute('aria-label')||labelledBy||el.innerText?.trim()||(el.type==='password'||el.autocomplete==='one-time-code'?'':el.value)||el.placeholder||el.title||el.alt||el.name||el.querySelector('img[alt]')?.alt||'',el.matches('a[href],[role=link]')?121:60);
    const kind=el.tagName.toLowerCase()+(el.type&&el.tagName==='INPUT'?':'+el.type:'');
    const states=[];
    for(const [attr,on,off] of [['aria-pressed','켜짐','꺼짐'],['aria-checked','체크됨','체크 안 됨'],['aria-selected','선택됨','선택 안 됨'],['aria-expanded','펼쳐짐','접힘']]){
      const value=el.getAttribute(attr);
      if(['true','false','mixed'].includes(value))states.push(value==='true'?on:value==='false'?off:'부분 선택');
    }
    if(el.matches('input[type=checkbox],input[type=radio]')&&!el.hasAttribute('aria-checked'))
      states.push(el.indeterminate?'부분 선택':el.checked?'체크됨':'체크 안 됨');
    out.push(id+' ['+kind+'] '+(modal&&modal.contains(el)?'[팝업] ':'')+states.map(state=>'['+state+'] ').join('')+(el.autocomplete==='one-time-code'?'[one-time-code] ':'')+(label||destination.slice(0,160))+(r.top>innerHeight||r.bottom<0?' (화면 밖)':''));
  }
  const popup=modal?'[열린 팝업 · 뒤 화면은 누를 수 없음. [팝업] 버튼부터 처리하세요]\\n'+(modal.innerText||'').trim().slice(0,800)+'\\n[팝업 끝]\\n':'';
  const text=(popup+__docs().map(({d})=>d.body?d.body.innerText:'').filter(Boolean).join('\\n')).replace(/\\n{3,}/g,'\\n\\n').slice(0,6000);
  const rows=[...document.querySelectorAll('ytd-channel-renderer')].filter(inView).map(row=>row.querySelector('#channel-title,#text')?.textContent?.trim()).filter(Boolean);
  const root=document.scrollingElement;
  const position=root?'스크롤 '+Math.round(root.scrollTop)+' / '+Math.max(0,root.scrollHeight-root.clientHeight):'';
  const lessons=(${kmoocLessonRows})(document,location);
  // 검색 결과 화면에는 "사이트 › news › articleView"처럼 잘린 주소만 보여, 출처 링크가 열리지 않았습니다(2026-12-22).
  // 검색 사이트에서만 결과의 전체 주소를 함께 적습니다. 다른 사이트의 주소에는 개인 값이 들 수 있어 적지 않습니다.
  const found=[];
  if(/(?:^|\\.)(?:google|bing|naver|daum|duckduckgo)\\.[a-z.]+$/.test(location.hostname)){
    const used=new Set();
    for(const a of document.querySelectorAll('a[href]')){
      if(found.length>=12)break;
      let link;try{link=new URL(a.href);}catch{continue;}
      if(!/^https?:$/.test(link.protocol)||link.href.length>400||/(?:^|\\.)(?:google|gstatic|googleadservices|bing|microsoft|naver|daum|duckduckgo|youtube)\\.[a-z.]+$/.test(link.hostname)&&!/^(?:blog|news|n\\.news|cafe|post|v)\\./.test(link.hostname))continue;
      const name=(a.querySelector('h3')?.innerText||a.innerText||'').replace(/\\s+/g,' ').trim().slice(0,90);
      link.hash='';
      if(name.length<6||used.has(link.href))continue;
      used.add(link.href);found.push('- '+name+' → '+link.href);
    }
    if(found.length)found.unshift('[검색 결과의 전체 주소 · 출처로 쓸 때는 이 주소를 그대로 쓰고, web_read로 본문을 열어 확인하세요]');
  }
  return {url:location.href,title:document.title,elements:out,text:[...lessons,position,...found,...rows,text].join('\\n')};
})()`;


// SPA 검색에서는 document.readyState가 항상 complete다. 주소, 본문 또는
// 화면의 컨트롤이 바뀐 뒤 안정될 때까지 관찰하되 같은 키/클릭을 재전송하지 않는다.
const PAGE_STATE=`(()=>[location.href, document.title,
  (document.body?.innerText || '').slice(0,9000),
  document.querySelectorAll('a[href],button,[role=option]').length].join('\\n'))()`;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function childPages(session,id){
  try{
    const {targetInfos}=await session.send('Target.getTargets');
    return targetInfos.filter(t=>t.type==='page' && t.openerId===id).map(t=>t.targetId);
  }catch{return [];}
}

// 페이지를 열자마자 사이트가 스스로 띄운 팝업(공지·이벤트 창)은 작업을 가리고 에이전트가 다룰 수 없으므로 닫습니다.
// 사용자가 시킨 클릭으로 열린 새 탭·팝업(로그인 창 등)은 afterInput이 따라가므로 여기서 닫지 않습니다.
async function closeAutoPopups(session,pageId,oldChildren){
  await pause(700); // onload에서 window.open하는 팝업이 뜰 시간
  const added=(await childPages(session,pageId)).filter(id=>!oldChildren.includes(id));
  let closed=0;
  for(const targetId of added){
    try{await session.send('Target.closeTarget',{targetId});closed++;}catch{}
  }
  return closed;
}

async function afterInput(session,page,before,oldChildren,stayedHint=''){
  let previous=before, settled=0, changed=false;
  for(let i=0;i<14;i++){
    await pause(225);
    const children=await childPages(session,page.id);
    const added=children.filter(id=>!oldChildren.includes(id));
    if(added.length===1){
      const next=(await listPages()).find(p=>p.id===added[0]);
      if(next){
        const child=await connect(next);
        let snap=null;
        try{
          await waitLoad(child,true);
          snap=await evaluate(child,SNAPSHOT);
        }catch{/* 다운로드용 새 탭은 곧바로 닫힙니다. */}finally{child.close();}
        // 웹 페이지가 아닌 새 탭(about:blank — 대부분 파일 다운로드)으로는 옮겨 가지 않습니다.
        // 옮겨 가면 그 탭이 닫힌 뒤 모든 조작이 "작업 탭 범위를 벗어났습니다"로 실패했습니다.
        if(snap && /^https?:\/\//i.test(snap.url)){
          currentPageId=next.id;
          // Continue agent work in the child page without docking its Chrome window.
          return '이 동작으로 열린 새 탭\n'+format(snap);
        }
        const here=await evaluate(session,SNAPSHOT);
        return '이 동작으로 파일 다운로드가 시작된 것 같습니다(빈 새 탭). 다운로드 폴더('+(process.env.USERPROFILE?path.join(process.env.USERPROFILE,'Downloads'):'Downloads')+')에서 .tmp/.crdownload가 사라지고 파일이 생겼는지 확인하세요.\n'+format(here);
      }
    }
    let now;
    try{now=await evaluate(session,PAGE_STATE);}catch{continue;}
    changed=now!==before;
    settled=changed && now===previous ? settled+1 : 0;
    previous=now;
    if(settled>=4)break;
  }
  const snap=await evaluate(session,SNAPSHOT);
  return (changed?'':'주소와 본문에서 변화를 확인하지 못했습니다. 같은 조작을 반복하기 전에 아래 요소와 안내를 확인하세요.\n'+stayedHint)+format(snap);
}

async function inputIdError(session){
  const snap=await evaluate(session,SNAPSHOT);
  const inputs=snap.elements.filter(line=>/\[(?:input(?::[^\]]+)?|textarea)\]/i.test(line)).slice(0,8);
  return Error('이 웹페이지에서는 B번호를 사용하세요. 현재 입력칸: '+(inputs.join(' / ')||'없음. browser_read로 페이지를 확인하세요.'));
}

function format(snap){
  // 너무 긴 주소는 잘라 쓰면 다른 주소가 되므로 기억하지 않습니다.
  if(/^https?:\/\//i.test(String(snap?.url||'')))lastPageUrl=String(snap.url).length<=2000?String(snap.url):'';
  return '페이지: '+snap.title+'\n주소: '+snap.url+'\n\n누를 수 있는 요소 (text에 B번호):\n'+(snap.elements.join('\n')||'(없음)')+'\n\n본문 일부:\n'+snap.text;
}

// CDP 입력은 작업 탭에만 전달됩니다. 데스크톱 제어 표시는 실제 마우스·키보드 입력에만 사용합니다.
export async function browser(action,previewFile,structured=false){
  let destination;
  if(action.tool==='browser_type' || action.tool==='browser_click'){
    const raw=action.tool==='browser_type'?(action.target||action.path):(action.target||action.text);
    // 숫자만 온 대상도 B번호로 받습니다 (2026-12-13: 모델이 "B11" 대신 "11"·"75"·"9"만 보내 클릭이 연달아 실패).
    // "B 11", "#B11", "[B11]"처럼 모양만 다른 것도 같은 번호로 봅니다.
    const id=/^[#\[(]?\s*B?\s*(\d{1,3})\s*[\])]?$/i.exec(String(raw||'').trim());
    if(id)action={...action,target:'B'+Number(id[1])};
  }
  if(action.tool==='browser_open'){
    const value=String(action.text||'').trim();
    if(!value || /^(?!https?:)[a-z][a-z0-9+.-]*:\/\/|^(?:about|javascript|data|file):/i.test(value))
      throw Error('http(s) 주소를 입력하세요.');
    try{destination=new URL(/^https?:\/\//i.test(value)?value:'https://'+value);}catch{throw Error('올바른 웹 주소를 입력하세요.');}
    if(!['http:','https:'].includes(destination.protocol)||destination.username||destination.password)throw Error('http(s) 주소만 열 수 있습니다.');
  }
  if(!previewRenderer){
    if(action.tool==='browser_open')previewActive=false;
    if(action.tool==='browser_preview'){
      renderer??=await import(new URL('./browser.mjs?preview',import.meta.url));
      previewActive=true;
    }
    if(previewActive)return renderer.browser(action,previewFile,structured);
  }
  checkBrowserPermission(activeBrand);
  const selectedPane=!previewRenderer&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(process.env.GEMMA_WORKTAB_TICKET||'');
  if(!destination && action.tool!=='browser_preview' && !currentPageId && !base && !selectedPane)
    // 열려 있던 작업 창이 사라진 뒤라면 "아직 안 열림"(두 번이면 작업을 끝냄)으로 끝내지 않고, 아래에서 새 작업 창을 만들어 이어 갑니다.
    if(!workWindowLost)throw Object.assign(Error('작업 페이지가 아직 열리지 않았습니다.'),{code:'NO_WORK_PAGE'});
  if(action.tool==='browser_preview' && (!previewFile || !path.isAbsolute(previewFile)))throw Error('검증된 미리보기 경로가 필요합니다.');
  let s,hideAgain;
  try{
    const tool=action.tool;
    let page,currentUrl;
    const prepare=async()=>{
      page=await pageTarget(tool);
      s=await connect(page);
      if(destination)currentUrl=await evaluate(s,'location.href');
    };
    const reusing=currentPageId||(!ignorePaneTicket&&selectedPane);
    try{await prepare();}
    catch(error){
      // 오류 문서가 남은 작업 패널은 다시 연결할 수 없는 경우가 있습니다. 새 주소를 보내기 전,
      // 기존 작업 탭의 연결 실패만 한 번 복구합니다. 인증서 오류나 이미 보낸 탐색은 재시도하지 않습니다.
      if(!destination||!bridge||!reusing||UNSAFE_REOPEN.test(destination.href)||
         !/^(?:(?:Error|Debugger|Protocol error \([\w.]+\)):\s*)?(?:Cannot attach to this target\.?|No tab with id: \d+\.?|Debugger is not attached to the tab with id: \d+\.?)$/i.test(String(error?.message||'').trim()))throw error;
      s?.close();s=null;
      await bridge.call('release');
      currentPageId=undefined;ignorePaneTicket=true;lastPageUrl='';navigated=false;approvedPages.clear();
      process.stderr.write('@progress '+JSON.stringify('기존 작업 탭에 연결할 수 없어 새 작업 탭에서 요청한 주소를 엽니다.')+'\n');
      await prepare();
    }
    if(reopenedWindow){
      // 새 작업 창은 빈 페이지입니다. 마지막으로 보던 주소를 다시 열고, 예전 B번호는 쓸 수 없으니 새 목록을 돌려줍니다.
      reopenedWindow=false;
      const nav=await s.send('Page.navigate',{url:lastPageUrl});
      if(nav?.errorText)throw Error('작업 창이 닫혀 새 작업 창을 만들었지만 페이지를 다시 열지 못했습니다: '+nav.errorText+'. browser_open으로 주소를 여세요.');
      await waitLoad(s,true);
      navigated=true;
      const again='작업 창(작업 탭)이 닫혀 있어서 새 작업 탭 그룹에서 마지막 페이지를 다시 열었습니다.';
      const fresh=format(await evaluate(s,SNAPSHOT));
      if(tool==='browser_read')return again+'\n'+fresh;
      throw Error(again+' 방금 요청한 조작은 실행되지 않았습니다. 예전 B번호는 쓸 수 없으니 아래 새 목록의 B번호로 다시 하세요.\n'+fresh);
    }
    if(INPUT_TOOLS.has(tool))hideAgain=await showForInput(s);
    if(tool==='browser_preview'){
      if(!previewFile || !path.isAbsolute(previewFile))throw Error('검증된 미리보기 경로가 필요합니다.');
      if(previewFile!==previewFilePath || !previewServer){
        const next=await startPreview(previewFile);
        previewServer?.close();previewServer=next;previewFilePath=previewFile;
      }
      const url=previewServer.url;
      const nav=await s.send('Page.navigate',{url});
      if(nav.errorText)throw Error('미리보기 실패: '+nav.errorText);
      await waitLoad(s);
      const snap=await evaluate(s,SNAPSHOT);
      if(snap.url!==url)throw Error('선택한 HTML의 표시를 확인하지 못했습니다.');

      const layout='({width:document.documentElement.clientWidth, content:Math.max(document.documentElement.scrollWidth,document.body?.scrollWidth||0)})';
      const desktop=await evaluate(s,layout);
      let mobile;
      try{
        await s.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
        mobile=await evaluate(s,layout);
      }finally{await s.send('Emulation.clearDeviceMetricsOverride');}
      const background=await evaluate(s,`(()=>{
        const style=document.getElementById('local-gemma-photo-background');
        if(!style)return null;
        const selector=style.sheet?.cssRules[0]?.selectorText;
        const el=selector && document.querySelector(selector);
        if(!el)return {selector,visible:false,loaded:false};
        const box=el.getBoundingClientRect(),css=getComputedStyle(el);
        const src=css.backgroundImage.match(/^url\\(["']?(.*?)["']?\\)$/)?.[1];
        return {selector,src,visible:box.width>0 && box.height>0 && css.visibility!=='hidden' && css.display!=='none'};
      })()`);
      if(background?.visible && background.src && background.src.startsWith(new URL('.',url).href)){
        const {createHash}=await import('node:crypto');
        const asset=await fetch(background.src,{redirect:'error',signal:AbortSignal.timeout(5000)});
        background.loaded=asset.ok;
        if(asset.ok)background.assetHash=createHash('sha256').update(Buffer.from(await asset.arrayBuffer())).digest('hex');
        const {PNG}=await import('./라이브러리/pngjs/lib/png.js');
        const frame=async()=>PNG.sync.read(Buffer.from((await s.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
        const normal=await frame();
        let hidden;
        try{
          await evaluate(s,"document.getElementById('local-gemma-photo-background').sheet.disabled=true");
          hidden=await frame();
        }finally{await evaluate(s,"document.getElementById('local-gemma-photo-background').sheet.disabled=false");}
        const restored=await frame();
        let changed=0;
        if([hidden,restored].every(f=>f.width===normal.width && f.height===normal.height)){
          const stride=Math.max(1,Math.ceil(normal.width/480));
          for(let y=0;y<normal.height;y+=stride)for(let x=0;x<normal.width;x+=stride){
            const i=4*(y*normal.width+x);
            if([0,1,2].some(k=>Math.abs(normal.data[i+k]-hidden.data[i+k])>8) &&
               [0,1,2].every(k=>Math.abs(normal.data[i+k]-restored.data[i+k])<4))changed++;
          }
        }
        background.visibleSamples=changed;
        delete background.src;
      }
      const report=format(snap)+'\n레이아웃 실측: 현재 창 '+desktop.width+'px / 콘텐츠 '+desktop.content+'px, 모바일 390px / 콘텐츠 '+mobile.content+'px'+(background?'\n적용한 사진 배경 실측: '+JSON.stringify(background):'');
      return structured?{report,background}:report;
    }
    if(tool==='browser_open'){
      if(currentUrl===destination.href)return format(await evaluate(s,SNAPSHOT));
      const history=navigated && (owner||bridge)?await s.send('Page.getNavigationHistory').catch(()=>null):null;
      try{
        const oldChildren=await childPages(s,page.id);
        const nav=await s.send('Page.navigate',{url:destination.href});
        if(nav.errorText){
          if(/^net::ERR_CERT_/.test(nav.errorText)){
            // Chrome 오류 문서에 붙은 패널 티켓을 재사용하지 않는다. 인증서 검사는 유지한다.
            if(bridge){ignorePaneTicket=true;navigated=false;lastPageUrl='';approvedPages.clear();}
            throw Error('페이지를 열지 못했습니다 ('+destination.hostname+'): '+nav.errorText);
          }
          throw Error('페이지를 열지 못했습니다 ('+destination.hostname+'): '+nav.errorText);
        }
        await waitLoad(s,true);
        const snap=await evaluate(s,SNAPSHOT);
        if(!/^https?:\/\//i.test(snap.url))throw Error('요청한 웹 페이지를 표시하지 못했습니다.');
        navigated=true;
        const closed=await closeAutoPopups(s,page.id,oldChildren);
        return format(snap)+(closed?'\n이 페이지가 열자마자 띄운 팝업 창 '+closed+'개(공지 등)를 닫았습니다. 필요하면 해당 링크를 browser_click으로 다시 여세요.':'');
      }catch(error){
        const previous=history?.entries?.[history.currentIndex];
        if(!/net::ERR_CERT_/.test(error.message)&&previous && /^https?:\/\//i.test(previous.url)){
          // A navigation error is reported before Chrome commits its error document.
          // Wait for that commit; going back too early is overwritten by it.
          for(let i=0;i<20;i++){
            const url=await evaluate(s,'location.href').catch(()=>'');
            if(url && url!==previous.url)break;
            await pause(50);
          }
          await s.send('Page.navigateToHistoryEntry',{entryId:previous.id}).catch(()=>{});
        }
        throw error;
      }
    }
    if(tool==='browser_visual_snapshot'){
      if(!previewFile || previewFile!==previewFilePath || !previewServer)throw Error('검증 대상 HTML 미리보기를 먼저 여세요.');
      const url=previewServer.url,frames=[];
      if(await evaluate(s,'location.href')!==url)throw Error('검증 대상 페이지가 다릅니다.');
      try{
        await s.send('Network.enable');
        await s.send('Network.setCacheDisabled',{cacheDisabled:true});
        for(const [width,height] of [[1280,800],[390,844]]){
          await s.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
          const nav=await s.send('Page.navigate',{url});
          if(nav.errorText)throw Error(nav.errorText);
          await waitLoad(s);
          await evaluate(s,'document.fonts.ready.then(()=>true)');
          await pause(200);
          const metrics=await evaluate(s,`(()=>{
            const nodes=[...document.querySelectorAll('svg,input,button,img')];
            return {overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),
              brokenImages:[...document.images].filter(i=>!i.complete||i.naturalWidth===0).length,
              elements:nodes.slice(0,300).map((e,i)=>{const r=e.getBoundingClientRect();return {key:e.id||e.tagName+':'+(e.getAttribute('class')||'')+':'+i,tag:e.tagName.toLowerCase(),width:r.width,height:r.height,x:r.x,y:r.y,right:r.right,bottom:r.bottom,horizontallyClipped:r.x<0||r.right>innerWidth};})};
          })()`);
          const pageHeight=await evaluate(s,'Math.max(innerHeight,document.documentElement.scrollHeight,document.body?.scrollHeight||0)');
          const captureHeight=Math.min(pageHeight,5000);
          const {data}=await s.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width,height:captureHeight,scale:1}});
          if(await evaluate(s,'location.href')!==url)throw Error('검증 도중 페이지가 바뀌었습니다.');
          frames.push({width,height,image:data,truncated:pageHeight>captureHeight,...metrics});
        }
      }finally{
        await s.send('Emulation.clearDeviceMetricsOverride');
        await s.send('Network.setCacheDisabled',{cacheDisabled:false});
      }
      return {file:previewFile,frames};
    }
    if(tool==='browser_capture'){
      const url=await evaluate(s,'location.href');
      if(!/^https?:\/\//i.test(url))throw Error('캡처할 웹페이지를 먼저 열어 주세요.');
      const {data}=await s.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
      if(await evaluate(s,'location.href')!==url)throw Error('캡처 중 페이지가 바뀌었습니다. 페이지를 다시 확인하세요.');
      return Buffer.from(data,'base64');
    }
    if(tool==='browser_read'){return format(await evaluate(s,SNAPSHOT));}
    if(tool==='browser_back'){await evaluate(s,'history.back()');await waitLoad(s);return format(await evaluate(s,SNAPSHOT));}
    if(tool==='browser_scroll'){
      const dir=String(action.text||'down').toLowerCase();
      await evaluate(s,'window.scrollBy(0,'+(dir==='up'?-1:1)+'*innerHeight*0.8)');
      await new Promise(r=>setTimeout(r,300));
      return format(await evaluate(s,SNAPSHOT));
    }
    // 영상 재생 상태 (2026-12-08): 재생 버튼은 누를 때마다 재생↔일시정지가 바뀌는 토글이라,
    // "재생 버튼 눌러줘"를 그대로 클릭하면 이미 자동 재생 중인 영상을 오히려 멈췄습니다.
    // 실제 <video>의 상태를 보고, 원하는 상태가 아닐 때만 바꾸고, 시간이 흐르는지로 확인합니다.
    if(tool==='browser_media'){
      const want=String(action.text||'status').trim().toLowerCase();
      if(!['play','pause','status'].includes(want))throw Error('text는 play, pause, status 중 하나여야 합니다.');
      const STATE=`(()=>{${FRAMES}const all=__docs().flatMap(x=>[...x.d.querySelectorAll('video')].map(v=>({v,ox:x.ox,oy:x.oy})));
        const shown=all.map(x=>({...x,r:x.v.getBoundingClientRect()})).filter(x=>x.r.width>40&&x.r.height>40);
        const pick=(shown.length?shown:all.map(x=>({...x,r:x.v.getBoundingClientRect()}))).sort((a,b)=>b.r.width*b.r.height-a.r.width*a.r.height)[0];
        if(!pick)return null;window.__agentVideo=pick.v;const v=pick.v;
        return {paused:v.paused,ended:v.ended,time:v.currentTime,rate:v.playbackRate,duration:Number.isFinite(v.duration)?v.duration:0,ready:v.readyState,
          x:pick.ox+pick.r.left+pick.r.width/2,y:pick.oy+pick.r.top+pick.r.height/2,count:all.length};})()`;
      const read=()=>evaluate(s,STATE);
      if(action.lessonStatus&&want==='status'){
        const url=await evaluate(s,'location.href');
        const state=await read();
        if(action.muteLesson===url&&state&&/^https:\/\/lms\.kmooc\.kr\/mod\/vod\/viewer\.php\?id=\d+$/.test(url)){
          state.muted=await evaluate(s,'(()=>{const v=window.__agentVideo;if(!v||location.href!=='+JSON.stringify(url)+')return false;v.muted=true;if(!v.__ppadaMute){v.__ppadaMute=true;v.addEventListener("playing",()=>{v.muted=true});}return v.muted})()');
          if(!state.muted)throw Error('강좌 영상 음소거 확인 필요');
        }
        if(action.restartLesson===url&&state&&/^https:\/\/lms\.kmooc\.kr\/mod\/vod\/viewer\.php\?id=\d+$/.test(url)){
          await evaluate(s,'(()=>{const v=window.__agentVideo;if(v&&location.href==='+JSON.stringify(url)+')v.currentTime=0;})()');
        }
        const resume=action.resumeLesson;
        if(resume&&resume.url===url&&/^https:\/\/lms\.kmooc\.kr\/mod\/vod\/viewer\.php\?id=\d+$/.test(url)&&
            state&&!state.ended&&Number.isSafeInteger(resume.position)&&resume.position>state.time&&resume.position<state.duration){
          await evaluate(s,'(()=>{const v=window.__agentVideo;if(v&&!v.ended&&location.href==='+JSON.stringify(url)+')v.currentTime='+resume.position+';return true})()');
        }
        return JSON.stringify({url,state});
      }
      const fmt=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
      const line=st=>(st.ended?'끝남':st.paused?'일시정지':'재생 중')+' · '+fmt(st.time)+(st.duration?' / '+fmt(st.duration):'');
      // 재생 중인지는 paused 값만 믿지 않고, 잠깐 사이에 재생 시간이 실제로 늘었는지로 봅니다(로딩·광고 대기 구분).
      const settle=async()=>{const a=await read();if(!a)return {state:null,moving:false};await pause(1200);const b=await read();return {state:b||a,moving:Boolean(a&&b&&!b.paused&&b.time>a.time)};};
      let first=await read();
      if(!first)return '이 페이지에서 영상을 찾지 못했습니다. browser_read로 화면을 확인하세요.';
      if(want==='status'){const {state,moving}=await settle();return '영상 상태: '+line(state)+(moving&&state.duration&&state.rate>0?' · 남은 재생 초 '+Math.ceil((state.duration-state.time)/state.rate):'')+(moving?' (재생 시간이 흐르는 중)':!state.paused?' (재생 상태지만 시간이 멈춰 있음: 로딩·광고 대기일 수 있음)':'');}
      if(want==='pause'){
        if(first.paused)return '이미 일시정지 상태입니다. 아무것도 누르지 않았습니다. ('+line(first)+')';
        await evaluate(s,'(()=>{window.__agentVideo?.pause();return true})()');
        await pause(400);const after=await read();
        if(after?.paused)return '일시정지했습니다. ('+line(after)+')';
        throw Error('일시정지를 확인하지 못했습니다. ('+line(after||first)+')');
      }
      const lessonPlay=action.muteLesson&&/^https:\/\/lms\.kmooc\.kr\/mod\/vod\/viewer\.php\?id=\d+$/.test(action.muteLesson);
      if(lessonPlay&&await evaluate(s,'location.href')!==action.muteLesson)throw Error('다른 강좌로 이동했습니다.');
      let check=await settle();
      if(check.moving)return '이미 재생 중이라 재생 버튼을 누르지 않았습니다. (누르면 오히려 멈춥니다) ('+line(check.state)+')';
      if(!check.state.paused)for(let i=0;i<5&&!check.moving;i++){await pause(1000);check=await settle();}
      if(check.moving)return '영상이 스스로 재생을 시작해 누르지 않았습니다. ('+line(check.state)+')';
      const tried=[];
      if(check.state.paused){
        // 1) 사용자 동작으로 취급되는 재생 명령: 토글이 아니라 "재생"만 하므로 잘못 멈출 위험이 없습니다.
        tried.push('재생 명령');
        await s.send('Runtime.evaluate',{expression:'(()=>{const v=window.__agentVideo;if(!v)return false;if(v.ended)v.currentTime=0;return v.play().then(()=>true,()=>false);})()',returnByValue:true,awaitPromise:true,userGesture:true}).catch(()=>{});
        check=await settle();
        // 2) 그래도 멈춰 있으면 영상 화면 가운데를 실제로 클릭합니다(멈춰 있을 때만 누르므로 토글돼도 재생 쪽입니다).
        if(lessonPlay&&!check.moving){
          for(let i=0;i<4&&!check.moving;i++)check=await settle();
          if(!check.moving){
            const reason=await evaluate(s,'(()=>{const v=window.__agentVideo;return JSON.stringify({ready:v?.readyState,error:v?.error?.code,network:v?.networkState,visible:document.visibilityState,dialog:!!document.querySelector("dialog[open],.modal.show,.modal.in,[role=dialog]:not([aria-hidden=true])")})})()');
            throw Error('재생을 확인하지 못했습니다 · '+line(check.state||first)+' · '+reason);
          }
        }
        if(!check.moving && check.state?.paused){
          tried.push('영상 화면 클릭');
          const at=await read();
          try{if(at)for(const type of ['mouseMoved','mousePressed','mouseReleased'])
            await s.send('Input.dispatchMouseEvent',{type,x:at.x,y:at.y,button:'left',clickCount:1});}catch{tried.push('(클릭 실패)');}
          check=await settle();
        }
      }
      if(check.moving)return '재생했습니다('+tried.join(' → ')+'). 재생 시간이 흐르는 것을 확인했습니다. ('+line(check.state)+')';
      throw Error('재생을 확인하지 못했습니다'+(tried.length?' (시도: '+tried.join(', ')+')':'')+'. 현재 '+line(check.state||first)+'. 광고·로그인·자동재생 차단이 있는지 browser_read로 확인하세요.');
    }
    const id=String(action.target||action.text||'').trim().toUpperCase().match(/^B\d+$/)?.[0];
    if(tool==='browser_click'){
      if(!id)throw Error('text에 B번호(예: B3)를 넣으세요.');
      const box=await evaluate(s,`(()=>{${FRAMES}const f=__find('${id}');if(!f)return null;const el=f.el;el.scrollIntoView({block:'center'});const p=(${clickPoint})(el);const g=__find('${id}');const page=u=>String(u||'').split('#')[0];return {x:g.ox+p.x,y:g.oy+p.y,label:(${shortName})(el.innerText||el.value||el.getAttribute('aria-label')||''),leaves:el.matches('a[href]')&&!el.hasAttribute('onclick')&&/^https?:/.test(el.href)&&page(el.href)!==page(el.ownerDocument.location.href)};})()`);
      if(!box)throw Error(id+' 요소가 없습니다. browser_read로 다시 확인하세요.');
      if(/좋아요/.test(browserRequest) && !/좋아요(?:를)?\s*(?:취소|해제)/.test(browserRequest)){
        const already=await evaluate(s,`(()=>{if(!/^(?:www\\.)?youtube\\.com$/.test(location.hostname))return false;const b=document.querySelector('[data-agent-id="${id}"]')?.closest('button');const name=b?.getAttribute('aria-label')||'';return /좋아요|like/i.test(name)&&!/싫어요|dislike/i.test(name)&&(b.getAttribute('aria-pressed')==='true'||/좋아요 취소|unlike|remove like/i.test(name));})()`);
        if(already)return '이미 좋아요가 켜져 있습니다. 현재 상태를 유지했습니다.';
      }
      // 켜기/끄기 요소(체크박스·토글·선택 항목) 이중 클릭 방지 (2026-12-08: "나중에 볼 동영상에 저장"을 두 번 눌러 저장이 풀림).
      // 저장·추가·켜기 요청인데 이미 켜져 있으면 누르지 않습니다. 해제·삭제·끄기 요청이면 그대로 누릅니다.
      if(/저장|추가|담아|넣어|켜|체크|선택|구독|save|add/i.test(browserRequest)&&!/취소|해제|삭제|빼|꺼|끄|제거|remove|unsave/i.test(browserRequest)){
        const on=await evaluate(s,`(()=>{${FRAMES}const el=__find('${id}')?.el;if(!el)return false;const own=x=>x&&x.matches('[role=checkbox],[role=switch],[role=menuitemcheckbox],input[type=checkbox],[aria-pressed],[aria-checked]');
          // 체크박스·스위치 컨트롤 안쪽(아이콘·글자)을 눌러도 그 컨트롤 상태를 봅니다. 선택된 목록 같은 바깥 컨테이너는 보지 않습니다.
          const t=own(el)?el:el.matches('label')&&el.control?el.control:el.closest('[role=checkbox],[role=switch],[role=menuitemcheckbox],input[type=checkbox]')||el.querySelector('input[type=checkbox],[role=checkbox],[role=switch]')||el;
          return t.getAttribute('aria-checked')==='true'||t.getAttribute('aria-pressed')==='true'||(t.matches('input[type=checkbox]')&&t.checked)||(t===el&&t.getAttribute('role')==='option'&&t.getAttribute('aria-selected')==='true');})()`);
        if(on)return '이미 켜져(선택돼) 있는 항목이라 누르지 않았습니다: '+id+' '+box.label+'. 다시 누르면 오히려 풀립니다. 이 상태가 원하는 결과면 완료로 보고하세요.';
      }
      if(/^(?:Chrome에 추가|Add to Chrome)$/iu.test(box.label)){
        const listing=new URL(await evaluate(s,'location.href'));
        if(listing.origin==='https://chromewebstore.google.com' && listing.pathname.startsWith('/detail/')){
          return '사용자 Chrome 프로필 확인 필요: '+listing.href;
        }
      }
      if(browserApprover && IRREVERSIBLE.test(box.label)){
        const here=String(await evaluate(s,'location.href')).split('#')[0];
        const selectedCount=await evaluate(s,`(()=>{${FRAMES}const vis=el=>{const r=el.getBoundingClientRect(),st=(el.ownerDocument.defaultView||window).getComputedStyle(el);return r.width>=2&&r.height>=2&&st.display!=='none'&&st.visibility!=='hidden'&&!el.closest('[inert],[aria-hidden=true],thead,[role=toolbar],[role=columnheader]');};const checks=__docs().flatMap(({d})=>[...d.querySelectorAll('input[type=checkbox]:checked,[role=checkbox][aria-checked="true"]')]).filter(vis);const rows=__docs().flatMap(({d})=>[...d.querySelectorAll('[role=row][aria-selected="true"],[role=listitem][aria-selected="true"],[role=option][aria-selected="true"]')]).filter(el=>vis(el)&&!checks.some(c=>el.contains(c)));return checks.length+rows.length;})()`).catch(()=>0);
        const alwaysAsk=/삭제|탈퇴|delete/i.test(box.label)||selectedCount>1;
        if(alwaysAsk||!(approvedPages.get(here)>Date.now())){
          if(!await browserApprover({id,label:box.label,url:here,selectedCount}))throw Object.assign(Error('사용자가 "'+box.label+'" 누르기를 취소했습니다.'),{code:'USER_HANDOFF_STOP'});
          if(!alwaysAsk)approvedPages.set(here,Date.now()+120000);
        }
      }
      const before=await evaluate(s,PAGE_STATE), children=await childPages(s,page.id);
      for(const type of ['mouseMoved','mousePressed','mouseReleased'])
        await s.send('Input.dispatchMouseEvent',{type,x:box.x,y:box.y,button:'left',clickCount:1});
      // 다른 주소로 가는 일반 링크인데 페이지가 그대로면 파일을 내려받은 경우가 대부분입니다. 알리지 않으면 같은 파일을 되풀이해 받습니다.
      return '클릭: '+id+' '+box.label+'\n\n'+await afterInput(s,page,before,children,box.leaves?'이 항목은 다른 주소로 가는 일반 링크인데 페이지가 그대로입니다. 파일 내려받기가 시작됐을 수 있으니 다시 누르지 마세요. 파일이 아니라 다른 화면을 열려던 것이면, 이름 끝이 다른 항목을 고르세요.\n':'');
    }
    if(tool==='browser_type'){
      const target=String(action.target||'').trim().toUpperCase();
      if(!/^B\d+$/.test(target))throw await inputIdError(s);
      const ok=await evaluate(s,`(()=>{${FRAMES}const el=__find('${target}')?.el;if(!el || el.readOnly || el.disabled || !(el.isContentEditable || el.matches('textarea,input:is([type=text],[type=search],[type=email],[type=url],[type=tel],[type=password],[type=number],:not([type]))')))return false;el.scrollIntoView({block:'center'});el.focus();const scope=el.getRootNode();if((scope&&'activeElement' in scope?scope.activeElement:el.ownerDocument.activeElement)!==el)return false;if('value' in el){el.select();}else{const range=el.ownerDocument.createRange();range.selectNodeContents(el);const selection=el.ownerDocument.defaultView.getSelection();selection.removeAllRanges();selection.addRange(range);}return true;})()`);
      if(!ok)throw await inputIdError(s);
      if(String(action.text??'')===''){
        await s.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});
        await s.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});
      }else await s.send('Input.insertText',{text:String(action.text)});
      const value=await evaluate(s,`(()=>{${FRAMES}const el=__find('${target}')?.el;return el?('value' in el?el.value:el.textContent):null})()`);
      if(value!==String(action.text??''))throw Error('입력값이 일치하지 않습니다. browser_read로 입력칸과 포커스를 다시 확인하세요.');
      return '입력 확인: '+target+' = '+JSON.stringify(value);
    }
    if(tool==='browser_key'){
      const key=String(action.text||'Enter');
      const map={enter:['Enter',13],tab:['Tab',9],escape:['Escape',27],esc:['Escape',27],backspace:['Backspace',8]};
      const [name,code]=map[key.toLowerCase()]||[key,0];
      const before=await evaluate(s,PAGE_STATE), children=await childPages(s,page.id);
      for(const type of ['keyDown','keyUp'])
        await s.send('Input.dispatchKeyEvent',{type,key:name,code:name,windowsVirtualKeyCode:code,...(name==='Enter'&&type==='keyDown'?{text:'\r'}:{})});
      return '키: '+name+'\n\n'+await afterInput(s,page,before,children);
    }
    throw Error('지원하지 않는 브라우저 동작');
  }catch(error){
    if((destination || action.tool==='browser_preview') && !navigated && (owner||bridge)){
      s?.close();s=null;
      await closeBrowser().catch(()=>{});
    }
    throw error;
  }finally{await hideAgain?.();s?.close();}
}
function connectRoomPinTab(){
  const settings=checkBrowserPermission();
  if(settings?.webEnabled===false||settings?.webMode&&settings.webMode!=='always')return null;
  return connectWorkTab(true);
}

// Pinterest renders result cards asynchronously. Read visible anchors only, never page text or buttons.
const ROOM_PIN_LINKS=String.raw`(()=>{
  if(location.protocol!=='https:'||!/^(?:[a-z]{2,3}\.)?pinterest\.com$/i.test(location.host)||
     !/^\/search\/pins\/?$/.test(location.pathname))return [];
  const links=[];
  for(const a of document.querySelectorAll('a[href*="/pin/"]')){
    const r=a.getBoundingClientRect(),style=getComputedStyle(a);
    if(!r.width||!r.height||r.bottom<=0||r.right<=0||r.top>=innerHeight||r.left>=innerWidth||
       style.visibility!=='visible'||style.display==='none'||style.opacity==='0'||a.closest('[hidden],[inert],[aria-hidden=true]'))continue;
    links.push(a.href);
    if(links.length>=100)break;
  }
  return links;
})()`;

async function withRoomPinTab(url,signal,openTab,read){
  // Each connection owns its own work tab. Never adopt or release the active agent's pane.
  signal?.throwIfAborted();
  const client=await openTab();
  if(!client)return null;
  try{
    signal?.throwIfAborted();
    const {id}=await client.call('create',{background:true});
    const tab=workTabSession(client,id);
    signal?.throwIfAborted();
    const nav=await tab.send('Page.navigate',{url});
    if(nav?.errorText)throw Error(nav.errorText);
    for(let attempt=0;attempt<24;attempt++){
      if(attempt)await pause(250);
      signal?.throwIfAborted();
      try{
        const result=await read(tab);
        signal?.throwIfAborted();
        if(result!==undefined)return result;
      }catch(error){
        signal?.throwIfAborted();
        if(/execution context was destroyed|cannot find context/i.test(error.message))continue;
        throw error;
      }
    }
    return null;
  }finally{
    try{await client.call('release');}finally{client.close();}
  }
}

async function readRoomPinLinks(query,signal,openTab,publicPin){
  const keywords=query.replace(/(?:^|\s)site:pinterest\.com(?=\s|$)/gi,' ').trim().replace(/\s+/g,' ');
  if(!keywords)return [];
  const search=new URL('https://www.pinterest.com/search/pins/');
  search.searchParams.set('q',keywords);
  return await withRoomPinTab(search.href,signal,openTab,async tab=>{
    const links=await evaluate(tab,ROOM_PIN_LINKS);
    const pins=new Map();
    for(const href of links){
      const pin=publicPin(href);
      if(!pin)continue;
      const number=new URL(pin).pathname.split('/')[2];
      if(!pins.has(number))pins.set(number,pin);
    }
    if(pins.size)return [...pins.values()];
  })??[];
}

// Only the detail image is eligible. A grid, avatar or login overlay is never a substitute.
const ROOM_PIN_PHOTO=String.raw`(()=>{
  if(location.href==='about:blank'||!document.body)return;
  if(location.protocol!=='https:'||!/^(?:[a-z]{2,3}\.)?pinterest\.com$/i.test(location.host)||
     !/^\/pin\/\d+\/?$/.test(location.pathname))return null;
  if(document.querySelector('input[type=password], [aria-modal=true]'))return null;
  const page={url:location.href,title:document.title,text:document.body.innerText.trim().slice(0,160)};
  const img=document.querySelector('[data-test-id="pin-closeup-image"] img, img[data-test-id="pin-closeup-image"], [data-test-id="closeup-image"] img, img[data-test-id="closeup-image"], [data-test-id="closeup-visual-container"] img');
  if(!img)return page;
  page.detail=true;
  if(!img.complete||img.naturalWidth<100||img.naturalHeight<100||
     !/^https:\/\/i\.pinimg\.com\//i.test(img.currentSrc)||
     img.closest('[hidden],[inert],[aria-hidden=true],a[href*="/pin/"]'))return page;
  const r=img.getBoundingClientRect(),style=getComputedStyle(img);
  if(r.width<80||r.height<80||r.bottom<=0||r.top>=innerHeight||style.visibility!=='visible'||style.opacity==='0'||
     document.elementFromPoint(r.left+r.width/2,r.top+Math.min(r.height,innerHeight-r.top)/2)!==img)return page;
  const x=Math.ceil(r.left+scrollX),y=Math.ceil(r.top+scrollY);
  if(x<0||y<0)return page;
  page.src=img.currentSrc;
  page.clip={x,y,width:Math.floor(r.right+scrollX)-x,height:Math.floor(r.bottom+scrollY)-y,
    scale:Math.min(1,1200/Math.max(r.width,r.height))};
  return page;
})()`;

export async function readRoomPinImage(href,{signal,openTab=connectRoomPinTab,readPublicImage,browserOnly=false}={}){
  const {publicPin,readPublicPinImage}=await import('./research.mjs');
  signal?.throwIfAborted();
  const pin=publicPin(href);
  if(!pin)return null;
  if(!browserOnly){
    try{
      const image=await (readPublicImage??readPublicPinImage)(pin,{signal});
      signal?.throwIfAborted();
      if(image)return {url:href,image};
    }catch(error){
      signal?.throwIfAborted();
      if(error?.name==='AbortError')throw error;
    }
  }
  const id=new URL(pin).pathname.split('/')[2];
  let opened=null;
  try{
    const result=await withRoomPinTab(pin,signal,openTab,async tab=>{
      const page=await evaluate(tab,ROOM_PIN_PHOTO);
      signal?.throwIfAborted();
      if(page===undefined)return;
      const url=publicPin(page?.url);
      if(!url||new URL(url).pathname.split('/')[2]!==id||isRoomPinLogin(page.title,page.text))return null;
      if(page.detail)opened={url};
      if(!page.clip)return;
      const {data}=await tab.send('Page.captureScreenshot',{format:'jpeg',quality:88,captureBeyondViewport:true,clip:page.clip});
      signal?.throwIfAborted();
      // Discard the crop if navigation or layout changed during capture.
      const after=await evaluate(tab,ROOM_PIN_PHOTO);
      if(after?.url!==page.url||after.src!==page.src||JSON.stringify(after.clip)!==JSON.stringify(page.clip)||
         isRoomPinLogin(after.title,after.text))return null;
      if(typeof data!=='string'||!data.startsWith('/9j/')||data.length>2_666_668)return opened;
      return {url,image:data};
    });
    return result??opened;
  }catch(error){
    signal?.throwIfAborted();
    if(error?.name==='AbortError')throw error;
    return opened;
  }
}

export async function readRoomSearchSources(query,{signal,onReadStatus,onPinCandidates,pinSearch=false}={},run,openTab=connectRoomPinTab){
  const {research,publicLink,publicPin}=await import('./research.mjs');
  run??=research;
  signal?.throwIfAborted();
  // research sends this same query to both providers, including the Bing RSS fallback.
  const searchText=pinSearch&&!/(?:^|\s)site:pinterest\.com(?:\s|$)/i.test(query)
    ?'site:pinterest.com '+query:query;
  let results=[],searchError;
  try{
    results=await run({tool:'web_search',text:searchText,provider:'both',plain:true,signal});
  }catch(error){
    signal?.throwIfAborted();
    if(!pinSearch||error?.name==='AbortError')throw error;
    searchError=error;
  }
  signal?.throwIfAborted();
  const candidates=results.map(item=>pinSearch?publicPin(item.url):publicLink(item.url)?.href);
  const unread=new Set();
  const pageKey=url=>pinSearch?new URL(url).pathname.split('/')[2]:url;
  async function readPages(urls){
    const pages=await Promise.allSettled(urls.slice(0,4).map(async url=>{
      const page=await run({tool:'web_read',path:url,signal});
      const text=page.text?.trim()||'';
      const title=String(page.title||'').slice(0,240);
      if(pinSearch){
        if(!publicPin(page.url)||isRoomPinLogin(title,text)||pageKey(page.url)!==pageKey(url))return null;
      }else if(!publicLink(page.url)||(!text&&!publicPin(page.url)))return null;
      return {url:page.url,title,text:text.slice(0,3000)};
    }));
    signal?.throwIfAborted();
    const sources=pages.flatMap(page=>page.status==='fulfilled'&&page.value?[page.value]:[]);
    pages.forEach((page,i)=>{
      if(page.status==='rejected'||!page.value)unread.add(pageKey(urls[i]));
    });
    for(const page of sources)unread.delete(pageKey(page.url));
    return sources;
  }
  let sources=await readPages([...new Set(candidates.filter(Boolean))]);
  if(pinSearch&&!sources.length){
    const pins=await readRoomPinLinks(query,signal,openTab,publicPin);
    signal?.throwIfAborted();
    sources=await readPages(pins);
    // Unopened search cards may be selected for a browser read, never cited as evidence.
    onPinCandidates?.(pins.filter(url=>unread.has(pageKey(url))));
    if(searchError&&!pins.length)throw searchError;
  }
  onReadStatus?.(unread.size);
  return sources;
}

// 핀 주소만 모읍니다. 공개 검색에 한두 개가 나와도 핀터레스트 검색 화면까지 봐서 넉넉히 찾습니다(2026-12-29: 검색어 11개에 핀 4개뿐이었음).
export async function findRoomPins(query,{signal}={},run,openTab=connectRoomPinTab){
  const {research,publicPin}=await import('./research.mjs');run??=research;
  const rows=new Map();let problem;
  const add=(href,title='')=>{const url=publicPin(href);if(!url)return;const id=new URL(url).pathname.split('/')[2];if(!rows.has(id))rows.set(id,{url,title});};
  for(const from of [
    async()=>{for(const url of await readRoomPinLinks(query,signal,openTab,publicPin))add(url);},
    async()=>{for(const row of await run({tool:'web_search',text:'site:pinterest.com '+query,provider:'both',plain:true,signal}))add(row.url,row.title);}
  ]){try{await from();}catch(error){signal?.throwIfAborted();problem=error;}}
  if(!rows.size&&problem)throw problem;
  return [...rows.values()];
}

function isRoomPinLogin(title,text){
  // Public pins can include a navigation link labelled "Log in".
  const loginTitle=/^(?:(?:pinterest|핀터레스트)\s*[|:–-]?\s*)?(?:log\s*in|sign\s*in|로그인)(?:$|\s*[|:–-]|\s+to\s+pinterest)/i;
  if(loginTitle.test(title.trim()))return true;
  return /^(?:please\s+)?(?:log\s*in|sign\s*in)(?:$|\s+to\s+(?:continue|view|see|access|pinterest)\b)/i.test(text)||
    /^로그인(?:$|이\s*필요|해야|해\s*주세요|하세요|한?\s*후\s*(?:이용|계속|확인))/.test(text);
}

// 지금 페이지의 로그인 칸(비밀번호 칸과 그 앞의 아이디 칸)을 채우고 제출합니다.
// 값은 페이지 안에서만 쓰이고, 돌려주는 결과에는 값이 들어가지 않습니다(입력 확인 문장에 비밀번호가 찍히지 않게).
// 오류 메시지에도 값이 섞이지 않도록 모든 오류를 일반 문장으로 바꿉니다.
export async function fillLoginForm({username='',password}){
  const page=await pageTarget('browser_read');
  const s=await connect(page);
  try{
    const values=JSON.stringify({u:String(username),p:String(password)});
    const result=await evaluate(s,`(()=>{${FRAMES}const v=${values};
      const visible=e=>{const r=e.getBoundingClientRect(),c=e.ownerDocument.defaultView.getComputedStyle(e);return r.width>0&&r.height>0&&c.visibility!=='hidden'&&c.display!=='none'&&!e.disabled&&!e.readOnly;};
      const pw=__docs().flatMap(({d})=>[...d.querySelectorAll('input[type=password]')]).find(visible);
      if(!pw)return {ok:false,reason:'no-password-field'};
      const doc=pw.ownerDocument,HTMLInputElement=doc.defaultView.HTMLInputElement,Node=doc.defaultView.Node;
      const scope=pw.form||doc;
      const fields=[...scope.querySelectorAll('input')].filter(e=>visible(e)&&/^(text|email|tel|number|)$/i.test(e.type||'text')&&!/search|captcha|otp/i.test((e.name||'')+' '+(e.id||'')));
      const before=fields.filter(e=>e.compareDocumentPosition(pw)&Node.DOCUMENT_POSITION_FOLLOWING);
      const user=before.at(-1)||fields[0];
      const set=(e,val)=>{e.focus();const d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');d.set.call(e,val);e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));};
      if(v.u&&user)set(user,v.u);
      set(pw,v.p);
      const form=pw.form;
      const button=(form||doc).querySelector('button[type=submit],input[type=submit]')||[...(form||doc).querySelectorAll('button,a,input[type=button]')].find(b=>visible(b)&&/로그인|log\\s*in|sign\\s*in|확인/i.test(b.innerText||b.value||''));
      if(button)button.click();else if(form&&form.requestSubmit)form.requestSubmit();
      else pw.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,bubbles:true}));
      return {ok:true,filledUser:Boolean(v.u&&user),submitted:true};
    })()`).catch(()=>({ok:false,reason:'script-error'}));
    if(result?.ok)await waitLoad(s,true).catch(()=>{});
    return result;
  }finally{s.close();}
}

export async function latestChannelVideo(channelUrl){
  const u=new URL(channelUrl);
  if(u.origin!=='https://www.youtube.com'||!/^\/(?:@[^/]+|channel\/[^/]+)\/?$/.test(u.pathname))throw Error('채널 주소를 확인할 수 없습니다.');
  const parent=await connect(await pageTarget('browser_open'));
  let targetId;
  try{
    ({targetId}=await parent.send('Target.createTarget',{url:'about:blank',background:true}));
    const target=(await listPages()).find(p=>p.id===targetId);
    const tab=await connect(target);
    try{
      const dest=u.pathname.replace(/\/$/,'')+'/videos';
      await tab.send('Page.navigate',{url:u.origin+dest});
      for(let i=0;i<40;i++){
        const state=await evaluate(tab,`(()=>{
          const norm=s=>decodeURIComponent(s).replace(/\\/$/,'').toLowerCase();
          if(!document.body||location.origin!=='https://www.youtube.com'||norm(location.pathname)!==norm(${JSON.stringify(dest)}))return {};
          const els=[...document.querySelectorAll('yt-chip-cloud-chip-renderer,chip-shape')].filter(e=>e.getBoundingClientRect().height);
          const latest=els.find(e=>/^(최신순|최신|Latest|Newest)$/i.test(e.innerText.trim()));
          if(els.length && !latest)return {};
          if(latest && !latest.matches('[selected]') && !latest.querySelector('[aria-selected=true],[aria-pressed=true],.ytChipShapeActive') && latest.getAttribute('aria-selected')!=='true'){
            const chip=latest.querySelector('button,#chip-container')||latest;
            if(!latest.dataset.gemmaSelected){latest.dataset.gemmaSelected='1';chip.click();}return {};
          }
          const card=document.querySelector('ytd-rich-grid-renderer ytd-rich-item-renderer a#video-title-link,ytd-rich-grid-renderer ytd-rich-item-renderer a#video-title,ytd-rich-grid-renderer yt-lockup-view-model a.yt-lockup-metadata-view-model__title,ytd-rich-grid-renderer a.ytLockupMetadataViewModelTitle');
          if(card && /\\/watch\\?v=/.test(card.href))return {title:(card.title||card.innerText).trim()};
          if(/이 채널에 동영상이 없습니다|This channel has no videos/i.test(document.body.innerText))return {title:'공개 동영상 없음'};
          return {};
        })()`);
        if(state.title)return state.title;
        await new Promise(r=>setTimeout(r,500));
      }
      throw Error('동영상 탭의 최신순 첫 항목을 확인하지 못했습니다.');
    }finally{tab.close();}
  }finally{if(targetId)await parent.send('Target.closeTarget',{targetId}).catch(()=>{});parent.close();}
}
export async function subscriptionTabState(mode,entry){
  if(mode==='open')await browser({tool:'browser_open',text:entry});
  const tab=await connect(await pageTarget('browser_read'));
  try{
    return await evaluate(tab,`(()=>{
      const base={handle:0,pid:0};const mode=${JSON.stringify(mode)};
      if(location.hostname==='accounts.google.com')return {...base,state:/rejected/i.test(location.pathname)?'blocked':'login'};
      if(location.hostname!=='www.youtube.com'||location.pathname!=='/feed/channels')return {...base,state:'loading'};
      const nodes=[...document.querySelectorAll('ytd-channel-renderer')];
      const rows=nodes.flatMap(n=>{
        const a=n.querySelector('a.channel-link[href],a[href^="/@"],a[href^="/channel/"]'),name=n.querySelector('#channel-title #text,#channel-title')?.textContent.trim();
        return a && name?[name+' '+a.href]:[];
      });
      if(!rows.length){
        const login=document.querySelector('a[href*="ServiceLogin"],a[href*="accounts.google.com"][href*="sign"]');
        if(login&&mode==='signin')login.click();
        return {...base,state:login?'signin-required':'loading'};
      }
      const root=document.scrollingElement;
      if(mode==='top')window.scrollTo(0,0);
      if(mode==='scroll')window.scrollBy(0,Math.max(200,innerHeight*.85));
      const max=root.scrollHeight-root.clientHeight;
      return {...base,state:'ready',rows,position:max>0?Math.min(100,100*root.scrollTop/max):100};
    })()`);
  }finally{tab.close();}
}

export async function readImportantMail(url){
  await browser({tool:'browser_open',text:url});
  const session=await connect(await pageTarget('browser_read'));
  try{
    for(let attempt=0;attempt<20;attempt++){
      const result=await evaluate(session,`(()=>{
        if(location.hostname==='accounts.google.com')return {login:true};
        if(location.hostname!=='mail.google.com'||!/^#imp(?:$|\\/p[0-9]+$)/.test(location.hash))return {};
        const main=document.querySelector('[role="main"]');
        if(!main||main.getAttribute('aria-busy')==='true')return {};
        const subjects=[...main.querySelectorAll('tr.zA')].filter(el=>el.getClientRects().length).map(row=>row.querySelector('.bog')?.textContent?.trim()).filter(Boolean).slice(0,20);
        return {subjects,empty:!subjects.length && /중요(?:한)? (?:메일|대화)가 없습니다|no important (?:messages|conversations)/i.test(main.innerText)};
      })()`);
      if(result.login)throw Error('Gmail이 작업 탭에 로그인되어 있지 않아 중요 메일을 조회하지 못했습니다.');
      if(result.subjects?.length)return 'Gmail 중요 라벨에서 확인한 메일 ('+result.subjects.length+'개, 현재 화면 기준)\n'+result.subjects.map((v,i)=>(i+1)+'. '+v).join('\n');
      if(result.empty)return 'Gmail 중요 라벨에 표시된 메일이 없습니다.';
      await new Promise(resolve=>setTimeout(resolve,350));
    }
    throw Error('Gmail 중요 라벨의 메일 목록을 확인하지 못했습니다.');
  }finally{session.close();}
}
