const sessions=new Map();
const allowed=new Set(['Page.navigate','Page.getNavigationHistory','Page.navigateToHistoryEntry','Runtime.evaluate','Runtime.enable','Page.captureScreenshot','Input.dispatchKeyEvent','Input.dispatchMouseEvent','Input.insertText','Emulation.setFocusEmulationEnabled','Page.setInterceptFileChooserDialog']);
let port;
const paneStorageKey='workTabPanes';
// Session storage is cleared by an extension reload. Local storage survives it.
// Tab and window IDs are scoped to the current Chrome session.
const paneStorage=chrome.storage?.local;
let savedPanes, paneWrite=Promise.resolve();
let browserStarting=false;
let panesReady=restorePanes();
async function updateCode(want,connection){
 if(!want||!paneStorage)return;
 try{
  const {loadedCode}=await paneStorage.get('loadedCode');
  if(loadedCode===want){connection.postMessage({op:'running',args:{version:want}});return;}
  await panesReady;await savePanes();
  // 적어 두지 못하면 다시 불러오기를 되풀이하게 되므로 그만둡니다.
  await paneStorage.set({loadedCode:want});
 }catch(e){console.warn('Could not update the extension:',e?.message);return;}
 chrome.runtime.reload();
}
async function restorePanes(){
 if(!paneStorage)return;
 const stored=await paneStorage.get(paneStorageKey).catch(()=>({}));
 const records=stored[paneStorageKey];
 if(!Array.isArray(records))return;
 savedPanes=JSON.stringify(records);
 for(const record of records){
  if(!record||typeof record.ticket!=='string'||!record.ticket||
     !Number.isInteger(record.window)||!Number.isInteger(record.main)||!Array.isArray(record.ids))continue;
  const [win,main]=await Promise.all([
   chrome.windows.get(record.window).catch(()=>null),
   chrome.tabs.get(record.main).catch(()=>null)
  ]);
  if(browserStarting)return;
  if(win?.type!=='normal'||main?.windowId!==record.window||!record.ids.includes(record.main))continue;
  const popups=new Map();
  const ids=new Set(await Promise.all(record.ids.filter(Number.isInteger).map(async id=>{
   if(id===record.main)return id;
   const tab=await chrome.tabs.get(id).catch(()=>null);
   if(!tab)return;
   if(tab.windowId===record.window)return id;
   if(!record.popups?.some(([tabId,windowId])=>tabId===id&&windowId===tab.windowId))return;
   const popup=await chrome.windows.get(tab.windowId).catch(()=>null);
   if(popup?.type==='popup'){popups.set(id,tab.windowId);return id;}
  })));
  ids.delete(undefined);
  if(browserStarting)return;
  const {ticket,window,markerTab,lastUrl,lastTitle,label}=record;
  sessions.set('pane:'+ticket,{
   ticket,window,main:record.main,ids,popups,markerTab:ids.has(markerTab)?markerTab:null,
   lastUrl,lastTitle,label,attached:new Set(),owner:'',keep:true,pane:true,ended:true
  });
  // 다시 불러오는 사이에 작업 창으로 들어온 개인 탭도 독립 창으로 꺼냅니다.
  for(const tab of await chrome.tabs.query({windowId:window}).catch(()=>[])){
   if(!record.ids.includes(tab.id)&&tab.id!==markerTab)await chrome.windows.create({tabId:tab.id,type:'normal',focused:false}).catch(()=>{});
  }
 }
}
function savePanes(){
 if(!paneStorage)return;
 const records=[...new Set(sessions.values())].filter(s=>s.pane&&!s.detached&&s.ids.has(s.main)).map(s=>({
  ticket:s.ticket,window:s.window,main:s.main,ids:[...s.ids],popups:[...(s.popups||[])],
  markerTab:s.markerTab??null,lastUrl:s.lastUrl??'',lastTitle:s.lastTitle??'',label:s.label
 }));
 const snapshot=JSON.stringify(records);
 // Queue writes so a later tab removal cannot be overwritten by an older snapshot.
 paneWrite=paneWrite.then(async()=>{
  if(snapshot===savedPanes)return;
  await paneStorage.set({[paneStorageKey]:records});
  savedPanes=snapshot;
 }).catch(e=>console.warn('Could not save work panes:',e.message));
 return paneWrite;
}
function connect(){
 if(port)return;
 const connection=port=chrome.runtime.connectNative('com.localgemma.worktab');
 connection.onDisconnect.addListener(async()=>{
  void chrome.runtime.lastError;
  if(port!==connection)return;
  port=null;
  const cleanup=panesReady.then(async()=>{
   const previous=[...new Set(sessions.values())];
   sessions.clear();
   for(const s of previous){
    if(!s.pane||s.detached)continue;
    s.owner='';s.keep=true;s.paused=false;
    sessions.set('pane:'+s.ticket,s);
   }
   await Promise.all(previous.map(s=>release(s)));
   await savePanes();
  });
  panesReady=cleanup;
  await cleanup;
 });
 connection.onMessage.addListener(async({session,id,op,args={}})=>{
  // 2026-12-10: 디스크의 확장 파일이 바뀌었으면(호스트가 알려 주는 버전이 다르면) 스스로 다시 불러와 새 코드를 씁니다.
  // 예전에는 worker.js를 고쳐도 사용자가 크롬 확장을 직접 새로고침해야 적용됐습니다.
  // 같은 버전으로는 한 번만 다시 불러옵니다(경로가 달라 버전이 계속 다르면 무한 반복되지 않게, 제미나이 검토 2026-12-10).
  // 크롬을 껐다 켜면 manifest.json의 새 버전 번호만 읽고 worker.js는 옛 코드가 계속 돕니다(2026-12-26 실제 크롬에서 확인). 번호가 같아 보여 영영 갱신되지 않으므로,
  // 번호 대신 연결 프로그램이 보낸 코드 지문을 마지막으로 불러온 지문과 비교합니다. 같은 지문으로는 한 번만 다시 불러옵니다.
  if(op==='hostVersion'){await updateCode(String(args.version||''),connection);return;}
  try{const value=await dispatch(session,op,args);if(id&&port===connection)connection.postMessage({session,id,value});}
  catch(e){if(id&&port===connection)connection.postMessage({session,id,error:e.message});}
 });
}
// The extension has no "tabs" permission, so a page address is only known while the
// owned main tab is already attached for the agent (or when the pane itself navigated it).
async function capturePage(s){
 try{
  const r=await chrome.debugger.sendCommand({tabId:s.main},'Runtime.evaluate',{expression:'JSON.stringify([location.href,document.title])',returnByValue:true});
  const [url,title]=JSON.parse(r?.result?.value||'[]');
  if(/^https?:\/\//i.test(String(url))){s.lastUrl=String(url);s.lastTitle=String(title||'').slice(0,300);}
 }catch{}
}
async function release(s){
 s.ended=true;
 if(s.pane&&s.attached.has(s.main)&&await ownedTab(s,s.main))await capturePage(s);
 for(const id of s.attached)await chrome.debugger.detach({tabId:id}).catch(()=>{});
 s.attached.clear();
 for(const id of s.ids){
  const tab=await ownedTab(s,id);
  if(!tab||tab.windowId!==s.window)continue;
  if(!s.keep)await chrome.tabs.remove(id).catch(()=>{});
  else if(s.group!==undefined){
   if(tab?.groupId===s.group)await chrome.tabs.ungroup(id).catch(()=>{});
  }
 }
 // Ungrouping every kept tab makes Chrome delete the group, so forget its id.
 if(s.keep)s.group=undefined;
}
async function groupTab(s,id){
 if(s.ended)return;
 // Chrome deletes a group when its last tab leaves it (release, or the user ungrouping by hand).
 // A remembered id can therefore be stale; start a new group instead of failing the request.
 // 2026-12-09 "Tabs can only be moved to and from normal windows" 수정: 새 묶음은 창을 지정하지 않으면 Chrome이 '지금 앞에 있는 창'에 만들려고
 // 탭을 옮깁니다. 앞에 강의 팝업 같은 팝업 창이 있으면 옮기기가 막혀 작업 창 열기가 통째로 실패했습니다. 이제 작업 창(s.window)을 지정하고,
 // 탭이 다른 창(팝업)에 있으면 묶지 않습니다. 묶음(탭 색 표시)은 꾸밈이라 실패해도 작업을 멈추지 않습니다.
 const tab=await chrome.tabs.get(id).catch(()=>null);
 if(!tab||tab.windowId!==s.window)return;
 const fresh=()=>chrome.tabs.group({tabIds:[id],createProperties:{windowId:s.window}});
 // 기억해 둔 묶음이 사용자가 끌어서 다른 창으로 옮긴 것이면 거기에 넣지 않습니다(넣으면 작업 탭이 개인 창으로 끌려갑니다).
 if(s.group!==undefined){const g=await Promise.resolve().then(()=>chrome.tabGroups.get(s.group)).catch(()=>null);if(!g||g.windowId!==s.window)s.group=undefined;}
 if(s.ended)return;
 const hadGroup=s.group!==undefined;
 try{
  try{s.group=await (s.group===undefined?fresh():chrome.tabs.group({groupId:s.group,tabIds:[id]}));}
  catch(e){
   if(s.group===undefined||!/no group with id/i.test(String(e?.message||e)))throw e;
   s.group=undefined;s.group=await fresh();
  }
  await chrome.tabGroups.update(s.group,s.label);
 }catch(e){
  // 묶음 자체가 사라졌거나 새로 만들던 중 실패한 경우에만 잊습니다. 탭이 바로 닫히는 등 다른 이유면 쓰던 묶음을 그대로 둡니다(3회차 검토 반영).
  if(!hadGroup||/no group with id/i.test(String(e?.message||e)))s.group=undefined;
  console.warn('작업 탭 묶기 건너뜀:',e?.message||e);
 }
}
async function attach(s,id){
 if(s.stopped)throw Error('사용자가 작업을 취소했습니다.');
 if(!await ownedTab(s,id))throw Error('작업용 탭이 아닙니다.');
 if(s.attached.has(id))return;
 await chrome.debugger.attach({tabId:id},'1.3');
 s.attached.add(id);
 if(!await ownedTab(s,id)){await forgetTab(s,id);throw Error('다른 창으로 이동한 탭입니다.');}
 await chrome.debugger.sendCommand({tabId:id},'Page.enable');
 await chrome.debugger.sendCommand({tabId:id},'Page.setInterceptFileChooserDialog',{enabled:true});
 // 작업 탭의 다운로드는 "저장 위치 묻기" 창 없이 바로 다운로드 폴더에 저장합니다.
 // (그 창은 Windows 기본 대화상자라 에이전트가 누를 수 없어서, 파일이 .tmp로 멈춘 채 끝나지 않았습니다.)
 if(s.downloadPath)await chrome.debugger.sendCommand({tabId:id},'Page.setDownloadBehavior',{behavior:'allow',downloadPath:s.downloadPath}).catch(()=>{});
}
chrome.debugger.onDetach.addListener((src,reason)=>{
 for(const s of sessions.values()){
  if(!s.attached.delete(src.tabId) || s.ended || s.paused)continue;
  if(reason!=='canceled_by_user' && s.keep)continue;
  s.stopped=true;
  for(const id of [...s.attached]){
   s.attached.delete(id);
   chrome.debugger.detach({tabId:id}).catch(()=>{});
  }
 }
});
// 창을 벗어난 탭은 사용자가 가져간 것으로 처리한다. onDetached보다 명령이 먼저 올 수도 있다.
async function forgetTab(s,id){
 s.ids.delete(id);s.popups?.delete(id);s.views?.delete(id);
 if(s.markerTab===id)s.markerTab=null;
 if(s.attached.delete(id))await chrome.debugger.detach({tabId:id}).catch(()=>{});
}
async function ownedTab(s,id){
 if(!s.ids.has(id))return null;
 const tab=await chrome.tabs.get(id).catch(()=>null);
 if(tab&&s.ids.has(id)&&tab.windowId===(s.popups?.get(id)??s.window))return tab;
 await forgetTab(s,id);return null;
}
chrome.tabs.onDetached?.addListener(async id=>{
 await panesReady;
 await Promise.all([...sessions.values()].filter(s=>s.ids.has(id)).map(s=>forgetTab(s,id)));
 await savePanes();
});
chrome.tabs.onRemoved.addListener(async id=>{
 await panesReady;
 for(const [key,s] of sessions){
  s.ids.delete(id);s.attached.delete(id);s.popups?.delete(id);s.views?.delete(id);
  if(s.markerTab===id)s.markerTab=null;
  if((s.pane&&s.main===id)||!s.ids.size)sessions.delete(key);
 }
 await savePanes();
});

// onCreated가 tabs.create의 응답보다 먼저 도착해도 연결 표식과 작업용 탭은 분리하지 않는다.
async function createOwnedTab(s,options){
 const pending=s.creating||=new Set();
 const created=chrome.tabs.create({...options,windowId:s.window});
 pending.add(created);
 try{
  const tab=await created;
  if(tab.windowId!==s.window||!s.ids.has(s.main))throw Error('작업 창 밖에 생성된 탭은 연결하지 않았습니다.');
  s.ids.add(tab.id);return tab;
 }finally{pending.delete(created);}
}
async function newTab(tab){
 await panesReady;
 for(const s of new Set(sessions.values())){
  if(s.detached)continue;
  if(tab.windowId===s.window){
   if(s.creating?.size)await Promise.allSettled([...s.creating]);
   if(s.ids.has(tab.id)||!await ownedTab(s,s.main))return;
   const current=await chrome.tabs.get(tab.id).catch(()=>null);
   if(!current||current.windowId!==s.window||s.ids.has(tab.id)||s.detached)return;
   if(s.ids.has(current.openerTabId)){
    s.ids.add(tab.id);await groupTab(s,tab.id);
   }else if(s.pane||!s.ended){
    // Chrome이 개인 새 탭을 마지막 일반 창인 작업 패널에 넣으면 같은 탭을 그대로 꺼낸다.
    await chrome.windows.create({tabId:tab.id,type:'normal',focused:!!current.active});
   }
   return;
  }
  if(s.ended||!s.ids.has(tab.openerTabId))continue;
  // 사이트가 연 실제 팝업만 허용한다. 다른 일반 창은 opener가 있어도 제어하지 않는다.
  const win=await chrome.windows.get(tab.windowId).catch(()=>null);
  if(win?.type!=='popup'||!await ownedTab(s,tab.openerTabId))continue;
  const current=await chrome.tabs.get(tab.id).catch(()=>null);
  if(!s.ended&&current?.windowId===tab.windowId&&current.openerTabId===tab.openerTabId){
   (s.popups||=new Map()).set(tab.id,tab.windowId);s.ids.add(tab.id);
  }
 }
}
chrome.tabs.onCreated.addListener(tab=>newTab(tab).finally(savePanes).catch(e=>console.warn('작업 창 탭 구분 실패:',e.message)));
const paneDescriptor=s=>({id:String(s.main),ticket:s.ticket,marker:'GemmaWorkTab-'+s.ticket});
async function ownedWindow(s){
 const tabs=await chrome.tabs.query({windowId:s.window});
 if(tabs.some(tab=>!s.ids.has(tab.id)))throw Error('작업 창에 개인 탭이 섞여 있어 패널에 연결하지 않았습니다.');
 if(!tabs.some(tab=>tab.id===s.main))throw Error('작업 탭이 종료되었습니다.');
}
async function markerTab(s){
 await ownedWindow(s);s.keep=true;s.pane=true;
 if(s.markerTab && !await ownedTab(s,s.markerTab))s.markerTab=null;
 if(!s.markerTab){const t=await createOwnedTab(s,{url:chrome.runtime.getURL('pane.html')+'#'+s.ticket,active:true});s.markerTab=t.id;}
 else await chrome.tabs.update(s.markerTab,{active:true});
 await ownedWindow(s);
 await chrome.windows.update(s.window,{state:'normal'});
 return paneDescriptor(s);
}
async function activatePane(s){
 await ownedWindow(s);
 await chrome.tabs.update(s.main,{active:true});
 if(s.markerTab){const id=s.markerTab;s.markerTab=null;if(await ownedTab(s,id)){s.ids.delete(id);await chrome.tabs.remove(id).catch(()=>{});}}
 return paneDescriptor(s);
}
// A popup remains owned by its originating job. Its panel is only a view.
function popupView(parent,tab){
 if(parent.popups?.get(tab.id)!==tab.windowId)return;
 parent.views||=new Map();
 if(!parent.views.has(tab.id))parent.views.set(tab.id,{parent,window:tab.windowId,main:tab.id,ids:new Set([tab.id]),attached:new Set(),ticket:crypto.randomUUID()});
 return parent.views.get(tab.id).ticket;
}
async function dispatch(session,op,a){
 await panesReady;
 try{return await dispatchReady(session,op,a);}
 finally{await savePanes();}
}
async function dispatchReady(session,op,a){
 let s=sessions.get(session);
 if(/^pane/.test(op)||op==='adopt'){
  if(a.tabId!==undefined||a.windowId!==undefined)throw Error('개인 브라우저 탭을 지정할 수 없습니다.');
  if(op==='paneOpen'&&!a.ticket){
   const w=await chrome.windows.create({url:'about:blank',type:'normal',focused:false,state:'normal'}),id=w.tabs[0].id;
   s={window:w.id,main:id,ticket:crypto.randomUUID(),ids:new Set([id]),attached:new Set(),label:{title:'로컬 AI',color:'blue'},keep:true,pane:true,owner:''};
   sessions.set('pane:'+s.ticket,s);
  }else{
   s=[...sessions.values()].find(state=>state.ticket===a.ticket);
   if(!s)for(const owner of sessions.values()){
    s=[...(owner.views?.values()||[])].find(v=>v.ticket===a.ticket);
    if(s)break;
   }
   if(!s||s.detached)throw Error('작업 창이 종료되었습니다.');
   if(s.parent){
    if(!await ownedTab(s.parent,s.main)||s.parent.popups?.get(s.main)!==s.window)throw Error('팝업 연결이 종료되었습니다.');
    await ownedWindow(s);
    if(op==='paneDetach'){s.parent.views.delete(s.main);return paneDescriptor(s);}
    if(op==='adopt'||op==='paneOpen')throw Error('팝업은 원래 작업에서만 제어합니다.');
    if(op==='paneAttach'||op==='paneActivate'){
     const marker=JSON.stringify(paneDescriptor(s).marker);
     const expression=op==='paneAttach'
      ?'(()=>{const old=document.title;document.title='+marker+';setTimeout(()=>{if(document.title==='+marker+')document.title=old},9500);return old})()'
      :'(()=>{if(document.title==='+marker+')document.title='+JSON.stringify(s.oldTitle||'')+'})()';
     const r=await chrome.debugger.sendCommand({tabId:s.main},'Runtime.evaluate',{expression,returnByValue:true});
     if(op==='paneAttach')s.oldTitle=r?.result?.value;
     return paneDescriptor(s);
    }
   }
  }
  if(op==='paneDetach'){
   s.detached=true;s.pane=false;s.keep=true;
   for(const [key,state] of sessions)if(state===s)sessions.delete(key);
   await release(s);
   return paneDescriptor(s);
  }
  if(op==='adopt'){
   const existing=sessions.get(session);
   if(existing&&existing!==s)throw Error('이미 다른 작업 창을 제어하고 있습니다.');
   if(s.stopped)throw Error('사용자가 작업 탭 제어를 중지했습니다.');
   if(s.owner&&s.owner!==session&&!s.ended)throw Error('이 작업 창은 다른 작업에서 사용 중입니다.');
   await ownedWindow(s);
   for(const [key,value] of sessions)if(value===s)sessions.delete(key);
   s.owner=session;s.ended=false;s.paused=false;s.keep=true;sessions.set(session,s);
   await attach(s,s.main);await groupTab(s,s.main);return paneDescriptor(s);
  }
  if(op==='paneOpen'||op==='paneAttach')return markerTab(s);
  if(op==='paneActivate')return activatePane(s);
  await ownedWindow(s);
  if(op==='paneNavigate'){
   if(!/^https?:\/\//i.test(String(a.url)))throw Error('웹 주소만 열 수 있습니다.');
   const url=new URL(a.url);if(!['http:','https:'].includes(url.protocol))throw Error('웹 주소만 열 수 있습니다.');
   await activatePane(s);await chrome.tabs.update(s.main,{url:url.href});s.lastUrl=url.href;s.lastTitle='';
  }else if(op==='paneStatus'){
   const target=(await chrome.debugger.getTargets?.())?.find(t=>t.tabId===s.main&&t.type==='page');
   if(target&&/^https?:\/\//i.test(target.url)){
    return {...paneDescriptor(s),url:target.url,title:target.title,icon:target.faviconUrl||''};
   }
   if((s.parent||s).attached.has(s.main))await capturePage(s);
   return {...paneDescriptor(s),url:s.lastUrl||'',title:s.lastTitle||''};
  }else if(op==='paneBack'){s.lastUrl='';await chrome.tabs.goBack(s.main);}
  else if(op==='paneForward'){s.lastUrl='';await chrome.tabs.goForward(s.main);}
  else if(op==='paneReload')await chrome.tabs.reload(s.main);
  else throw Error('지원하지 않는 패널 동작입니다.');
  return paneDescriptor(s);
 }
 if(op==='showSaved'||op==='hideSaved'){
  s=[...sessions.values()].find(state=>state.ticket===a.ticket);
  if(!s||s.detached)throw Error('작업 창이 종료되었습니다.');
  if(op==='hideSaved'){await ownedWindow(s);await chrome.windows.update(s.window,{state:'minimized'});return;}
  op='show';
 }
 if(op==='roomCreate'){
  if(s)throw Error('이미 연결된 채팅 창입니다.');
  const ticket=crypto.randomUUID();
  const w=await chrome.windows.create({url:chrome.runtime.getURL('pane.html')+'#'+ticket,type:'popup',focused:false,state:'minimized'});
  const marker=w.tabs[0].id;
  s={window:w.id,main:marker,markerTab:marker,owner:session,ticket,ids:new Set([marker]),attached:new Set(),room:true};
  sessions.set(session,s);
  return {id:String(marker),ticket};
 }
 if(op==='roomReady'){
  if(!s?.room||a.ticket!==s.ticket)throw Error('채팅 창 연결을 확인하지 못했습니다.');
  await ownedWindow(s);
  if(!s.markerTab)throw Error('이미 열린 창입니다.');
  s.markerTab=null;
  await chrome.tabs.update(s.main,{url:'about:blank'});
  for(let i=0;i<40;i++){
   if(!await ownedTab(s,s.main))throw Error('채팅 창이 닫혔습니다.');
   try{await attach(s,s.main);return true;}
   catch(e){if(i===39||s.stopped)throw e;await new Promise(r=>setTimeout(r,100));}
  }
 }
 if(op==='create'){
  if(s)throw Error('작업 창이 이미 있습니다.');
  // 작업 창은 앞으로 가져오지 않습니다(focused:false). 앞으로 오면 사용자가 새로 여는 탭·입력이 작업 창으로 들어가
  // 사용자 탭과 작업 탭이 한 창에 섞였습니다. 작업 창은 앱의 [브라우저 보기]로 언제든 볼 수 있습니다.
  const w=await chrome.windows.create({url:'about:blank',type:'normal',focused:false,state:a.background===true?'minimized':'normal'});
  const id=w.tabs[0].id;s={window:w.id,main:id,owner:session,ticket:crypto.randomUUID(),ids:new Set([id]),attached:new Set(),label:{title:'로컬 AI',color:(a.label&&a.label.color)||'blue'},downloadPath:typeof a.downloadPath==='string'&&/^[A-Za-z]:\\/.test(a.downloadPath)?a.downloadPath:undefined};sessions.set(session,s);
  try{await attach(s,id);await groupTab(s,id);return {id:String(id),ticket:s.ticket,...(a.background===true?{background:w.state==='minimized'}:{})};}
  catch(e){await release(s);sessions.delete(session);throw e;}
 }
 if(!s)return;
 if(op==='release'){sessions.delete(session);s.owner='';if(s.keep&&!s.detached)sessions.set('pane:'+s.ticket,s);await release(s);return;}
 if(op==='suspend'){s.paused=true;for(const id of [...s.attached]){s.attached.delete(id);await chrome.debugger.detach({tabId:id}).catch(()=>{});}return;}
 if(op==='resume'){s.paused=false;return;}
 if(s.stopped && op!=='show')throw Error('브라우저에서 작업 탭 제어가 중지되었습니다.');
 if(op==='keep'){s.keep=true;return;}
 if(op==='show'){
  await ownedWindow(s);
  const last=await chrome.windows.get(s.window);const screens=await chrome.system.display.getInfo();
  const screen=screens.find(x=>last.left>=x.workArea.left&&last.left<x.workArea.left+x.workArea.width)||screens.find(x=>x.isPrimary)||screens[0];
  const b=screen.workArea,width=Math.min(b.width,Math.max(480,Math.floor(b.width*.48)));
  await chrome.windows.update(s.window,{state:'normal'});await ownedWindow(s);await chrome.windows.update(s.window,{left:b.left+b.width-width,top:b.top,width,height:b.height,focused:true});return;
 }
 const pages=async()=>(await Promise.all([...s.ids].map(id=>ownedTab(s,id)))).filter(Boolean).map(t=>({id:String(t.id),targetId:String(t.id),type:'page',openerId:t.openerTabId?String(t.openerTabId):undefined,workTab:true,popupWindow:t.windowId!==s.window,...(t.windowId!==s.window?{popupTicket:popupView(s,t)}:{})}));
 if(op==='list')return pages();
 if(op!=='command')throw Error('지원하지 않는 요청입니다.');
 if(s.paused)throw Error('사용자 입력을 기다리고 있습니다.');
 const id=Number(a.id);if(!await ownedTab(s,id))throw Error('작업 탭 범위를 벗어났습니다.');
 const m=a.method,p=a.params||{};
 if(m==='Target.getTargets')return {targetInfos:await pages()};
 if(m==='Target.createTarget'){const url=p.url||'about:blank';if(url!=='about:blank'&&!/^https?:\/\//i.test(url))throw Error('웹 주소만 열 수 있습니다.');await ownedWindow(s);const t=await createOwnedTab(s,{url,active:false});await groupTab(s,t.id);return {targetId:String(t.id)};}
 if(m==='Target.closeTarget'){if(!await ownedTab(s,Number(p.targetId)))throw Error('잘못된 탭');await chrome.tabs.remove(Number(p.targetId));return {};}
 if(!allowed.has(m))throw Error('지원하지 않는 탭 동작입니다.');
 if(m==='Page.navigate'&&!/^https?:\/\//i.test(p.url))throw Error('웹 주소만 열 수 있습니다.');
 await attach(s,id);if(s.stopped)throw Error('사용자가 작업을 취소했습니다.');
 const result=await chrome.debugger.sendCommand({tabId:id},m,p);
 if(m==='Page.navigate'&&id===s.main){s.lastUrl=String(p.url);s.lastTitle='';}
 return result;
}
chrome.runtime.onStartup.addListener(()=>{
 browserStarting=true;
 const startup=panesReady.then(async()=>{
  for(const [key,s] of sessions)if(s.pane)sessions.delete(key);
  await savePanes();
 });
 panesReady=startup;
 connect();
 return startup;
});
chrome.runtime.onInstalled.addListener(connect);chrome.action.onClicked.addListener(connect);
chrome.alarms.create('connect',{periodInMinutes:1});chrome.alarms.onAlarm.addListener(connect);connect();
