// One dedicated, disposable work window per reply. No model API or CLI fallback.
import { connectWorkTab } from './work-tab-client.mjs';
import {appDataDir} from './app-data.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';

// Runs only in the Gemini tab. Never read cookies, login forms or session storage.
function googleIdentity(){
 if(location.origin!=='https://gemini.google.com')return '';
 const found=new Set();
 for(const node of document.querySelectorAll('a[href*="accounts.google.com/SignOutOptions"],[aria-label*="Google Account"],[aria-label*="Google 계정"],[title*="Google Account"],[title*="Google 계정"]')){
  if(!node.getClientRects().length)continue;
  const children=node.querySelectorAll?.('img[alt],[data-email]')||[];
  const labels=[...children].map(el=>el.getAttribute('data-email')||el.getAttribute('alt'));
  // Some Gemini builds put the address in the profile link, without an aria-label.
  if(node.matches?.('a[href*="accounts.google.com/SignOutOptions"]'))labels.push(node.innerText);
  for(const text of [node.getAttribute('aria-label'),node.getAttribute('title'),node.getAttribute('data-tooltip'),node.getAttribute('data-email'),node.getAttribute('aria-description'),...labels]){
   const emails=String(text||'').normalize('NFKC').replace(/\p{Cf}/gu,'').match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi)||[];
   for(const email of emails)found.add(email.toLowerCase());
  }
 }
 return found.size===1?[...found][0]:'';
}
const googleDigest=email=>createHash('sha256').update(email).digest('hex');
const googleUrl=slot=>'https://gemini.google.com/u/'+slot+'/app';
// 이유를 나눠서 알립니다. 계정 주소는 문구와 기록에 넣지 않습니다.
const googleReasons={
 login:'Chrome에서 이 계정의 로그인이 풀렸습니다. Chrome에서 다시 로그인하세요.',
 missing:'Chrome에 로그인된 계정 중에 이 계정이 없습니다. Chrome에서 로그인하거나 이 참여자를 삭제하고 ‘＋’로 다시 추가하세요.',
 unread:'Gemini 화면에서 계정 표시를 읽지 못했습니다. 잠시 뒤 다시 보내세요.',
 changed:'글을 넣는 사이 화면의 계정이 바뀌어 보내지 않았습니다. 다시 보내세요.',
 moved:'답변을 기다리는 사이 대화 화면이 바뀌었습니다. Gemini에서 이 계정의 대화를 확인하세요.'
};
const googleError=(reason='missing')=>Object.assign(Error('선택한 Google 계정을 확인하지 못했습니다. '+googleReasons[reason]),{code:'AUTH_REQUIRED'});
// Google은 로그인을 확인하느라 accounts.google.com을 잠깐 거쳐 옵니다. 이만큼 이어서 보일 때만 로그인이 풀린 것으로 봅니다.
const LOGIN_CHECKS=4;
// Chrome 로그인 순서가 바뀌면 저장한 자리에 다른 계정이 나옵니다. 입력하기 전에만 같은 계정의 자리를 다시 찾습니다(2026-12-23).
async function findGoogleSlot(cmd,digest,sleep,signal){
 const seen=new Set();
 let checks=0;
 for(let slot=0;slot<10&&checks<50;slot++){
  await cmd('Page.navigate',{url:googleUrl(slot)});
  let email='',login=0;
  for(let attempt=0;attempt<12&&checks<50;attempt++,checks++){
   await sleep(500);
   signal?.throwIfAborted();
   const current=await peekGoogle(cmd).catch(()=>({}));
   if(current.email&&!seen.has(current.email)){email=current.email;break;}
   // 옮기기 전 화면이 잠깐 더 보일 수 있어, 이미 본 계정이 계속 나올 때만 끝으로 봅니다.
   if(current.email&&attempt>=7)break;
   login=current.origin==='https://accounts.google.com'?login+1:0;
   if(login>=LOGIN_CHECKS)break;
  }
  if(!email)break;
  if(googleDigest(email)===digest)return String(slot);
  seen.add(email);
 }
 return '';
}
function googlePage(identity){
 const origin=location.origin;
 if(origin!=='https://gemini.google.com')return {origin};
 const email=identity();
 if(email)return {origin,email};
 const visible=selector=>Array.from(document.querySelectorAll(selector)).some(el=>el.getClientRects().length);
 return {origin,ready:document.readyState==='complete',
  login:visible('a[href*="accounts.google.com/ServiceLogin"],a[href*="accounts.google.com/v3/signin"],a[href*="accounts.google.com/InteractiveLogin"],a[aria-label="로그인"],a[aria-label="Sign in"]'),
  profile:visible('a[href*="accounts.google.com/SignOutOptions"],[aria-label*="Google Account"],[aria-label*="Google 계정"]'),
  editor:visible('rich-textarea .ql-editor,div.ql-editor[contenteditable=true],form [role="textbox"][contenteditable="true"][aria-label*="Gemini" i],form [role="textbox"][contenteditable="true"][aria-label*="프롬프트"],form [role="textbox"][contenteditable="true"][aria-label*="prompt" i],rich-textarea [role="textbox"][contenteditable="true"],input-area-v2 [role="textbox"][contenteditable="true"]')};
}
async function peekGoogle(cmd){
 const result=await cmd('Runtime.evaluate',{expression:'('+googlePage.toString()+')('+googleIdentity.toString()+')',returnByValue:true});
 return result?.result?.value||{};
}
async function checkChrome(){
 let settings;
 try{settings=JSON.parse((await fs.readFile(path.join(appDataDir(),'preferences.json'),'utf8')).replace(/^\uFEFF/,''));}
 catch(e){if(e.code!=='ENOENT')throw Error('앱의 Chrome 사용 설정을 확인해 주세요.');}
 if(settings?.webEnabled===false||settings?.webMode==='off'||settings?.computerUse===false||settings?.disabledApps?.includes('chrome'))
  throw Error('설정에서 인터넷과 Chrome 사용을 허용해 주세요.');
}
async function openGoogleLogin(){
 await checkChrome();
 const {chromeExtensionState}=await import('./work-tab-repair.mjs');
 const {profile,state}=chromeExtensionState();
 if(!['loaded','elsewhere'].includes(state)||!profile||/[\\/"\r\n]/.test(profile))throw Error('Chrome에서 PPADA 작업 탭 확장을 켜고 다시 시도하세요.');
 const chrome=[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean);
 for(const dir of chrome){
  const exe=path.join(dir,'Google','Chrome','Application','chrome.exe');
  if(!await fs.stat(exe).catch(()=>null))continue;
  // Open the ordinary Chrome login window. PPADA never attaches a debugger to this window.
  const child=spawn(exe,['--profile-directory='+profile,'--new-window','https://accounts.google.com/AddSession?continue=https%3A%2F%2Fgemini.google.com%2Fapp'],{detached:true,stdio:'ignore'});
  await new Promise((ok,fail)=>{child.once('error',fail);child.once('spawn',ok);});
  child.unref();return;
 }
 throw Error('Chrome을 찾을 수 없습니다.');
}
export async function listRoomGoogle(connect=connectWorkTab,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
 if(connect===connectWorkTab)await checkChrome();
 const client=await connect(true);
 if(!client)throw Error('Chrome을 열고 PPADA 작업 탭 확장을 켠 뒤 다시 확인하세요.');
 const accounts=[],seen=new Set();
 try{
  const {id}=await client.call('create',{background:true});
  const cmd=(method,params)=>client.call('command',{id,method,params});
  for(let slot=0;slot<10;slot++){
   await cmd('Page.navigate',{url:googleUrl(slot)});
   let email='',current={};
   for(let attempt=0;attempt<32;attempt++){
    await sleep(300);
    current=await peekGoogle(cmd).catch(()=>({}));
    if(current.origin==='https://accounts.google.com')break;
    if(current.email&&!seen.has(current.email)){email=current.email;break;}
    if(current.email&&attempt>=7)break;
   }
   if(!email&&!accounts.length&&!current.login&&current.origin!=='https://accounts.google.com'){
    if(current.profile)throw Error('Chrome의 Google 프로필에서 계정 표시를 읽지 못했습니다. Gemini에서 계정을 확인하고 다시 시도하세요.');
    if(current.editor)throw Error('Chrome에서 Gemini를 열었지만 계정 표시가 없습니다. 로그인 상태를 확인하세요.');
    if(current.ready)throw Error('Chrome에서 Gemini 입력창을 찾지 못했습니다. Gemini를 열고 시작 안내나 이용 조건을 확인하세요.');
    throw Error('Chrome에서 Gemini 화면을 불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.');
   }
   if(!email||seen.has(email))break;
   seen.add(email);
   const [user,domain]=email.split('@');
   accounts.push({id:'g'+slot+'.'+googleDigest(email),label:user.slice(0,2)+'•••@'+domain});
  }
  return accounts;
 }finally{client.close();}
}
// Inspect the signed-in profile and the quota on the same document. No prompt, cookies or tokens.
function usageDocument(identity){
 const origin=location.origin;
 if(origin!=='https://gemini.google.com')return {origin};
 const email=identity();
 const usage=/^\/(?:u\/\d+\/)?usage\/?$/.test(location.pathname);
 return {origin,email,usage,text:usage&&email?document.body.innerText.slice(-6000):''};
}
export async function googleUsage(account,connect=connectWorkTab,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
 const match=typeof account==='string'&&/^g([0-9])\.([0-9a-f]{64})$/.exec(account);
 if(!match)throw googleError();
 if(connect===connectWorkTab)await checkChrome();
 const client=await connect(true);
 if(!client)return {error:'Chrome 확장 확인'};
 try{
  const {parseWebUsage,webReset}=await import('./room-web-usage.mjs');
  const {id,background,ticket}=await client.call('create',{background:true});
  if(background!==true){
   if(!ticket)return {error:'Chrome 창 확인'};
   await client.call('hideSaved',{ticket});
  }
  const cmd=(method,params)=>client.call('command',{id,method,params});
  const expression='('+usageDocument.toString()+')('+googleIdentity.toString()+')';
  let best=[],verified=false,changed=false,onUsage=false;
  for(const url of ['https://gemini.google.com/u/'+match[1]+'/usage','https://gemini.google.com/usage?authuser='+match[1]]){
   await cmd('Page.navigate',{url});
   for(let attempt=0;attempt<18;attempt++){
    await sleep(450);
    const value=(await cmd('Runtime.evaluate',{expression,returnByValue:true}).catch(()=>null))?.result?.value;
    if(value?.origin==='https://accounts.google.com')break;
    if(!value?.email)continue;
    if(googleDigest(value.email)!==match[2]){changed=true;continue;}
    verified=true;
    if(!value.usage){if(attempt>6)break;continue;}
    onUsage=true;
    const rows=parseWebUsage(0,value.text);
    if(rows.length>best.length)best=rows.map(row=>[...row,webReset(0,row[1],value.text)]);
    if(rows.length===2||rows.length&&attempt>=9)break;
   }
   if(best.length)break;
  }
  if(!best.length)return {error:onUsage?'잔여량 미제공':verified?'사용량 페이지 확인':changed?'계정 순서 변경':'Chrome 로그인 확인'};
  return {usage:best.map(row=>row.join(' ')).join('\n')};
 }finally{try{await client.call('release')}finally{client.close();}}
}
export async function googleRoomAccounts(action){
 process.env.GEMMA_BROWSER_BRAND='chrome';
 try{
  if(typeof action==='string'&&action.startsWith('usage '))return await googleUsage(action.slice(6));
  if(action==='login'){await openGoogleLogin();return {opened:true};}
  if(action==='list')return {accounts:await listRoomGoogle()};
  return {error:'Google 계정 요청을 확인하세요.'};
 }catch(e){return {error:/^(Chrome|앱의 Chrome|설정에서)/.test(e.message)?e.message:'Google 계정 확인 실패 · Chrome과 작업 탭 확장을 확인하세요.'};}
}
async function waitHidden(ticket){
 if(!/^[a-f0-9-]{36}$/i.test(ticket))throw Error('브라우저 식별자를 확인하지 못했습니다.');
 const file=path.join(appDataDir(),'room-'+ticket+'.ready');
 process.stderr.write('@roomWindow '+ticket+'\n');
 for(let n=0;n<95;n++){
  try{await fs.unlink(file);return;}catch(e){if(e.code!=='ENOENT')throw e;}
  await new Promise(r=>setTimeout(r,80));
 }
 throw Error('숨김 창을 확인하지 못해 전송을 중단했습니다.');
}
const sites = new Map([
 ['Gemini',['https://gemini.google.com/app','rich-textarea .ql-editor,div.ql-editor[contenteditable=true],form [role="textbox"][contenteditable="true"][aria-label*="Gemini" i],form [role="textbox"][contenteditable="true"][aria-label*="프롬프트"],form [role="textbox"][contenteditable="true"][aria-label*="prompt" i],rich-textarea [role="textbox"][contenteditable="true"],input-area-v2 [role="textbox"][contenteditable="true"]','model-response .markdown,model-response message-content,article section[aria-label="Gemini"]']],
 ['Claude',['https://claude.ai/new','div.ProseMirror[contenteditable=true],[data-testid=chat-input][contenteditable=true]','[data-testid=assistant-message],[data-is-streaming],.font-claude-response']],
 ['ChatGPT',['https://chatgpt.com/','[data-composer-markdown][contenteditable=true],#prompt-textarea,main [role=textbox].ProseMirror[contenteditable=true],form textarea[name="prompt-textarea"],form [data-composer-markdown][contenteditable="plaintext-only"]','[data-chatgpt-assistant-response][data-final-response] [data-response-body],[data-message-author-role=assistant],article[data-turn=assistant]']]
]);
export async function roomPhotos(paths,validateOnly=false){
 if(!Array.isArray(paths))throw Error('첨부 목록을 확인하세요.');
 const base=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'대화기록','사진');
 const result=[];
 for(const file of paths){
  const root=path.resolve(base,'..','첨부');
  const parts=path.relative(root,file).split(path.sep);
  if(parts.length===3 && /^[a-f0-9-]{36}$/i.test(parts[0]) && /^[a-f0-9]{32}$/i.test(parts[1]) && !/[:\\/]/.test(parts[2])){
   if(path.relative(root,await fs.realpath(file))!==parts.join(path.sep))throw Error('잘못된 첨부 경로입니다.');
   const stat=await fs.stat(file);
   if(!stat.isFile())throw Error('첨부 파일을 찾지 못했습니다.');
   if(validateOnly)continue;
   const type=({png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',bmp:'image/bmp',pdf:'application/pdf',txt:'text/plain',csv:'text/csv',md:'text/markdown',json:'application/json',zip:'application/zip',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',mp4:'video/mp4',mp3:'audio/mpeg',webp:'image/webp'})[path.extname(file).slice(1).toLowerCase()];
   result.push({name:parts[2],type:typeof type==='string'?type:'application/octet-stream',bytes:(await fs.readFile(file)).toString('base64')});continue;
  }
  const rel=path.relative(base,file).split(path.sep);
  if(rel.length!==2||!/^[a-f0-9-]{36}$/i.test(rel[0])||!/^room-[a-f0-9]{32}\.png$/i.test(rel[1]))throw Error('잘못된 사진 경로입니다.');
  if(path.relative(base,await fs.realpath(file))!==rel.join(path.sep))throw Error('잘못된 사진 경로입니다.');
  if(validateOnly)continue;
  result.push((await fs.readFile(file)).toString('base64'));
 }
 return result;
}
function page(site,phase,prompt,images,count,model,opened,verified,identity){
 const [url,editor,answers]=site;
 if(location.origin!==new URL(url).origin)return {wrong:true};
 if(verified){const shown=identity();if(shown!==verified)return shown?{differentAccount:true}:{waitingIdentity:true};}
 const visible=e=>e.getClientRects().length>0;
 const buttons=[...document.querySelectorAll('button')].filter(visible);
 const label=b=>[b.getAttribute('aria-label'),b.getAttribute('data-testid'),b.title].join(' ');
 const isSendButton=b=>/send-button|send (message|prompt)|메시지 전송|프롬프트 전송|보내기|^\s*(send|전송)\s*$/i.test(label(b))||b.classList.contains('send-button');
 const isPickerButton=b=>/model-switcher|model-selector|model-picker|switch model|모델 선택|모델 변경|mode-picker|선택한 모델|selected model/i.test(label(b))||
  (b.hasAttribute?.('aria-haspopup')&&/Hydrogen|Helium|Carbon|Neon|하이드로젠|카본|헬륨|네온|자동 모드|Haiku|Sonnet|Opus|Fable|Instant|Thinking|^Pro\b/i.test(b.innerText||''));
 const composerScope=el=>el?.closest?.('form,input-area-v2,fieldset,[data-testid="chat-input-container"]')||el?.parentElement?.parentElement?.parentElement;
 const fields=[...document.querySelectorAll(editor)].filter(el=>visible(el)&&!el.disabled&&!el.readOnly);
 const isGemini=location.origin==='https://gemini.google.com';
 let input=fields.find(el=>el.isContentEditable)||fields[0];
 if(isGemini&&phase!=='read'&&fields.length>1){
  const active=fields.filter(el=>{
   const boxScope=composerScope(el);
   return boxScope&&[...(boxScope.querySelectorAll?.('button')||[])].some(b=>visible(b)&&(isSendButton(b)||isPickerButton(b)));
  });
  if(active.length!==1)return {missing:true,reason:'multiple'};
  input=active[0];
 }
 const replies=[...document.querySelectorAll(answers)].filter(visible);
 if(phase==='read'){
  const claude=url.includes('claude.ai'),gemini=url.includes('gemini.google.com');
  const root=replies.at(-1);
  const modern=gemini&&root?.tagName==='SECTION'&&root.getAttribute('aria-label')==='Gemini';
  // In the article layout the second child is an action toolbar, not answer text.
  const row=modern?root.firstElementChild:claude?root?.closest?.('[data-testid=assistant-message]')||root:root;
  const blocks=selector=>[...(row?.querySelectorAll?.(selector)||[])].filter(visible);
  let parts=blocks(claude?'.standard-markdown':'.markdown');
  if(!parts.length&&claude)parts=blocks('.prose');
  if(!parts.length&&row&&(!claude||row.matches?.('.font-claude-response')))parts=[row];
  const text=parts.filter(p=>!parts.some(q=>p!==q&&q.contains(p))).map(p=>p.innerText.trim()).filter(Boolean).join('\n\n');
  const busy=buttons.some(b=>/stop-button|stop (generating|response|streaming)|중지|중단|stop[-_]response/i.test(label(b)))||!!document.querySelector('[data-is-streaming=true],.result-streaming,.response-streaming');
  const done=modern?!!root.querySelector('[role=toolbar] button[aria-label*="복사"],[role=toolbar] button[aria-label*="Copy" i]'):row?.closest?.('[data-chatgpt-assistant-response][data-final-response]')?true:claude?row?.getAttribute?.('data-is-streaming')==='false':
   !!(row?.closest?.(gemini?'model-response':'article')?.querySelector('button[aria-label*="복사"],button[aria-label*="Copy"],button[data-testid="copy-turn-action-button"]'));
  const reload=gemini&&/^\/(?:u\/\d+\/)?app\/[a-z0-9_-]+$/i.test(location.pathname)?location.origin+location.pathname:'';
  if(modern&&!done)return {text:'',busy:true,done:false,reload,path:location.pathname};
  return {text,busy,done,reload,path:location.pathname};
 }
 if(!input)return {missing:true,login:!!document.querySelector('a[href*="/auth/login"],button[data-testid="login-button"]')};
 if(replies.length||(verified?!/^\/(?:u\/\d+\/)?app\/?$/.test(location.pathname):location.pathname!==new URL(url).pathname))return {unsafe:true,reason:'history'};
 const normalize=text=>String(text??'').replace(/^[\s\u200B\uFEFF]+|[\s\u200B\uFEFF]+$/g,'').replace(/\s+/g,' ').trim();
 const value=()=>{
  if(input.value!=null)return normalize(input.value);
  const raw=normalize(input.innerText);
  if(!input.cloneNode)return raw;
  const copy=input.cloneNode(true);
  for(const hint of copy.querySelectorAll('[contenteditable="false"][data-placeholder][aria-hidden="true"],.ProseMirror-widget[aria-hidden="true"][data-placeholder]'))hint.remove();
  const content=normalize(copy.textContent);
  if(!content.replace(/[\u200B\uFEFF]/g,'')&&!copy.querySelector('img,video,audio,[contenteditable="false"],[data-mention]'))return '';
  return raw||content||'\uFFFC';
 };
 // Gemini 입력창은 줄 앞의 "- ", "1. "를 목록으로 바꾸며 기호를 감춥니다. 목록 기호만 다르고 글자가 모두 같으면 같은 글입니다
 // (2026-12-23: 추가한 계정이 목록이 든 교차 검토마다 '원문과 다르다'며 빠지던 원인).
 const plainLines=text=>normalize(String(text??'').split('\n').map(line=>line.replace(/^\s*(?:(?:[-*•]|\d{1,3}\.)\s+)+/,'')).join('\n'));
 const sameDraft=()=>value()===normalize(prompt)||input.value==null&&plainLines(input.innerText)===plainLines(prompt);
 // 앱이 넣은 글만 지웁니다. 입력창이 비어 있을 때만 글을 넣으므로, 넣은 뒤의 글은 모두 앱의 것입니다.
 const erase=()=>{
  input.focus();
  if(input.tagName==='TEXTAREA'){
   Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'');
   input.dispatchEvent(new Event('input',{bubbles:true}));
  }else{document.execCommand('selectAll',false,null);document.execCommand('delete',false,null);}
 };
 if(phase==='undo'){if(sameDraft()||plainLines(input.innerText??input.value).startsWith(plainLines(prompt).slice(0,60)))erase();return {undone:!value()};}
 {
  const scope=composerScope(input);
  if(!scope&&count)return {missing:true,reason:'attachmentScope'};
  const tiles=[...scope?.querySelectorAll('img[src^="blob:"],img[src^="data:image/"],img[alt*="attachment" i],img[alt*="첨부"],img[alt*="업로드"],img[alt*="preview" i]')||[]].filter(visible);
  const remove=[...scope?.querySelectorAll('button')||[]].filter(b=>visible(b)&&/remove (attachment|file|image)|첨부.*(삭제|제거)|파일 (삭제|제거)|이미지 (삭제|제거)|remove-file|remove-attachment/i.test(label(b)));
  if(phase==='temporary'){
   // Only a separate composer in our disposable Gemini window. Never clear or submit a draft.
   if(!isGemini||!verified||!value()||remove.length||tiles.length)return {};
   const choices=buttons.filter(b=>{
    const title=(b.getAttribute('aria-label')||b.title||'').trim(),pressed=b.getAttribute('aria-pressed');
    return !b.disabled&&b.getAttribute('aria-disabled')!=='true'&&pressed!=='true'&&
     (/^(?:임시 채팅 시작|새 임시 채팅|임시 채팅 켜기|Start (?:a )?(?:new )?temporary chat|New temporary chat|Turn on temporary chat)$/i.test(title)||
      pressed==='false'&&(/^(?:임시 채팅|임시 채팅 사용 설정|Temporary chat|Enable temporary chat)$/i.test(title)||
       b.getAttribute('data-test-id')==='temp-chat-button'));
   });
   if(choices.length!==1)return {};
   choices[0].click();
   return {switched:true};
  }
  if(model&&(phase==='photo'||phase==='fill'||isGemini&&phase==='send')){
   if(phase!=='send'&&value())return {unsafe:true,reason:'draft'};
   const aliases={Instant:['인스턴트'],Thinking:['생각하기'],Pro:['프로'],Carbon:['카본'],Helium:['헬륨'],Neon:['네온'],Hydrogen:['하이드로젠']};
   const names=[model,...(aliases[model]||[])];
   const match=b=>names.some(n=>[b.innerText,b.getAttribute('aria-label')].some(t=>String(t||'').split(/[\s,·:()]+/).includes(n)));
   const picker=buttons.find(b=>/model-switcher|model-selector|model-picker|switch model|모델 선택|모델 변경|mode-picker|선택한 모델|selected model/i.test(label(b)))||
    buttons.find(b=>b.hasAttribute?.('aria-haspopup')&&/Hydrogen|Helium|Carbon|Neon|하이드로젠|카본|헬륨|네온|자동 모드|Haiku|Sonnet|Opus|Fable|Instant|Thinking|^Pro\b/i.test(b.innerText||''));
   if(!picker||!match(picker)){
    if(phase==='send')return {modelChanged:true};
    if(picker&&!opened)picker.click();
    else if(opened){
     const opt=[...document.querySelectorAll('[role=menuitem],[role=menuitemradio],[role=option],[role=menu] button')].find(b=>visible(b)&&match(b));
     if(opt){
      if(opt.disabled||opt.getAttribute('aria-disabled')==='true'||isGemini&&/(?:^|\s)(?:lock(?:_outline)?|locked|잠금|잠김)(?=\s|$)/i.test(opt.innerText+' '+label(opt)))return {locked:true};
      opt.click();
     }
    }
    return {selecting:true,opened:!!picker||opened};
   }
  }
  if((phase==='photo'||phase==='fill')&&!remove.length&&!tiles.length&&
   // 회의실이 붙이는 고정 안내가 들어 있으면 예전에 앱이 넣고 보내지 못한 글입니다. 사용자가 쓰던 초안은 건드리지 않습니다.
   /\[출력 형식\] ‘요약:’ 다음에 결론과 필요한 조치만/.test(value())){erase();return {cleared:true};}
  if(phase==='photo'||(!count&&phase==='fill')){
   if(value())return {unsafe:true,reason:'draft'};
   if(remove.length||tiles.some(tile=>count||tile.closest?.('[data-testid*=attachment],[data-file-id]')))return {unsafe:true,reason:'attachment'};
  }
  if(phase==='photo'){
   const dt=new DataTransfer();
   for(const [i,data] of images.entries()){
    const bytes=Uint8Array.from(atob(data.bytes||data),c=>c.charCodeAt(0));
    dt.items.add(new File([bytes],data.name||'photo-'+(i+1)+'.png',{type:data.type||'image/png'}));
   }
   input.focus();
   const ev=new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt});
   input.dispatchEvent(ev);
   if(!ev.defaultPrevented)input.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));
   return {pasted:true};
  }
  if(count&&(Math.max(tiles.length,remove.length)<count||scope.querySelector('[role=progressbar],[aria-busy=true],[data-uploading=true]')))return {uploading:true};
 }
 if(phase==='fill'){
  if(value())return {unsafe:true,reason:'draft'};
  input.focus();
  if(input.tagName==='TEXTAREA'){
   Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,prompt);
   input.dispatchEvent(new Event('input',{bubbles:true}));
  }else{
   // Rich editors can split multiline insertText into separate blocks.
   // Let the editor parse plain text once and still check the rendered draft before send.
   if(isGemini&&input.isContentEditable&&/[\r\n]/.test(prompt)&&typeof DataTransfer==='function'&&typeof ClipboardEvent==='function'){
    const data=new DataTransfer();
    data.setData('text/plain',prompt);
    const paste=new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data});
    input.dispatchEvent(paste);
    if(paste.defaultPrevented||value())return {filled:true};
   }
   document.execCommand('insertText',false,prompt);
  }
  return {filled:true};
 }
 if(phase==='send'){
  if(!sameDraft())return {mismatch:true};
  const scopeButtons=[...(composerScope(input)?.querySelectorAll?.('button')||[])].filter(visible);
  const send=scopeButtons.find(b=>!b.disabled&&b.getAttribute('aria-disabled')!=='true'&&isSendButton(b))||
   buttons.find(b=>!b.disabled&&b.getAttribute('aria-disabled')!=='true'&&isSendButton(b));
  if(send){send.click();return {sent:true};}
 }
 return {};
}
export async function browserReply({name,prompt,photos=[],roomModel='',desktop,roomGoogle,signal},connect=connectWorkTab,sleep=ms=>new Promise(r=>setTimeout(r,ms)),hidden=waitHidden,onGenerating=active=>process.stderr.write('@roomGenerating '+(active?'on':'off')+'\n')){
 let generating=false;
 const report=active=>{if(active!==generating){generating=active;onGenerating(active);}};
 let site=sites.get(name);
 const pinned=roomGoogle!==undefined;
 let slot='',digest='';
 if(pinned){
  const match=typeof roomGoogle==='string'&&/^g([0-9])\.([0-9a-f]{64})$/.exec(roomGoogle);
  if(name!=='Gemini'||!match)throw googleError();
  [,slot,digest]=match;
  if(connect===connectWorkTab){
   await checkChrome();
   process.env.GEMMA_BROWSER_BRAND='chrome';
  }
  site=[googleUrl(match[1]),...site.slice(1)];
 }
 if(!site||typeof prompt!=='string'||!prompt.trim())throw Error('참여자나 메시지 길이를 확인해 주세요.');
 const images=await roomPhotos(photos);
 let sendAttempted=false,undo=async()=>{};
 let client;
 try{client=await connect(true)}catch(e){e.beforeSend=true;throw e;}
 if(!client)throw Object.assign(Error('Chrome에서 PPADA 에이전트 작업 탭 확장을 켜 주세요.'),{beforeSend:true});
 try{
  const create=async()=>{
   const room=await client.call('roomCreate');
   if(!room?.ticket)throw Error('Chrome의 PPADA 에이전트 작업 탭 확장을 새로고침해 주세요.');
   await hidden(room.ticket);
   await client.call('roomReady',{ticket:room.ticket});
   return room;
  };
  const {id}=await (desktop?desktop.use(create):create());
  const cmd=(method,params)=>client.call('command',{id,method,params});
  let opened=false,triedTemporary=false,temporaryOpened=false,attached=false;
  let missingIdentity=0,conversation='';
  let touched=false,searched=false,login=0; // touched: 이 계정 화면에 글이나 첨부를 넣기 시작함
  const run=async phase=>{
   let verified='';
   if(pinned){
    const identity=await peekGoogle(cmd);
    login=identity.origin==='https://accounts.google.com'?login+1:0;
    // 좁은 창에서는 대화가 시작되면 계정 표시가 숨습니다. 보내기 직전에 계정을 확인한 같은 창이므로 주소의 계정 자리를 대조하며 읽습니다
    // (2026-12-23: 답을 받고도 '계정을 확인하지 못했다'며 버리던 원인).
    const labelHidden=!identity.email&&phase==='read'&&identity.origin==='https://gemini.google.com';
    if(!labelHidden&&!identity.email&&login<LOGIN_CHECKS)return {waitingIdentity:true};
    if(!labelHidden&&(!identity.email||googleDigest(identity.email)!==digest)){
     if(touched)throw googleError(sendAttempted?'moved':identity.email?'changed':'login');
     if(searched)throw googleError(identity.email?'missing':'login');
     searched=true;
     const found=await findGoogleSlot(cmd,digest,sleep,signal);
     if(!found)throw googleError(identity.email?'missing':'login');
     slot=found;login=0;site=[googleUrl(slot),...site.slice(1)];
     return {relocated:true};
    }
    if(!labelHidden){verified=identity.email;touched=true;}
   }
   const data=[site,phase,phase==='read'?'':prompt,phase==='photo'?images:[],images.length,roomModel,opened,verified];
   const expression='('+page.toString()+')('+data.map(v=>JSON.stringify(v)).join(',')+','+(verified?googleIdentity.toString():'null')+')';
   if(phase==='send')sendAttempted=true;
   const result=await cmd('Runtime.evaluate',{expression,returnByValue:true});
   if(!result?.result?.value)throw Error('웹 화면을 읽지 못했습니다.');
   return result.result.value;
  };
  await cmd('Page.navigate',{url:site[0]});
  let phase=images.length?'photo':'fill',last='',stable=0,mismatches=0,reloaded=false,clears=0;
  // 보내지 못하고 멈추면 넣은 글을 지워 그 계정에 초안으로 남기지 않습니다(2026-12-23: 남은 초안이 다음 요청까지 막던 원인).
  undo=async()=>{if(phase==='send'&&!sendAttempted&&(await run('undo'))?.undone)await sleep(700);};
  for(let i=0;;i++){
   await sleep(1000);
   signal?.throwIfAborted();
   const s=await run(phase).catch(e=>{
    if(phase==='read'&&/context was destroyed|Cannot find context|화면을 읽지 못했/.test(e.message))return {};
    throw e;
   });
   if(s.relocated){i=0;continue;}
   if(s.waitingIdentity){
    if(phase==='send')sendAttempted=false; // 누르기 전에 계정부터 확인하므로 아직 보내지 않았습니다.
    if(phase==='read'){if(++missingIdentity>=6)throw googleError('unread');continue;}
    if(i>=18)throw googleError('unread');
    continue;
   }
   missingIdentity=0;
   if(phase==='send'&&!s.sent)sendAttempted=false;
   if(s.differentAccount)throw googleError('changed');
   if(s.locked)throw Error(name+' 앱 모델 확인 실패 · '+roomModel+' 모델이 이 계정에서 잠겨 있어 요청을 보내지 않았습니다. 서비스 기본값을 선택하세요.');
   if(s.modelChanged)throw Error(name+' 앱 모델 확인 실패 · 선택한 모델이 바뀌어 보내지 않았습니다.');
   if(s.selecting){opened=s.opened;if(i>18)throw Error(name+' 앱 모델 확인 실패 · 서비스 기본값을 선택하거나 CLI를 이용하세요.');continue;}
   if(s.cleared){if(++clears>3)throw Error(name+' 입력창에 남은 예전 요청을 지우지 못했습니다. 이 계정의 새 채팅 입력창을 비워 주세요.');i=0;continue;}
   if(s.unsafe){
    if(s.reason==='history')throw Error(name+'에서 기존 대화가 감지되어 전송을 멈췄습니다. 새 채팅을 확인하세요.');
    if(i<4)continue;
    if(pinned&&s.reason==='draft'&&!triedTemporary&&!attached&&(phase==='photo'||phase==='fill')){
     triedTemporary=true;
     const fresh=await run('temporary');
     if(fresh.differentAccount)throw googleError('changed');
     if(fresh.waitingIdentity){triedTemporary=false;continue;}
     if(fresh.switched){temporaryOpened=true;opened=false;i=0;continue;}
    }
    // A temporary chat can inherit the previous editor until the next navigation.
    // Before any input or attachment, allow one clean load and recheck the account and draft.
    if(temporaryOpened&&!attached&&s.reason==='draft'&&(phase==='photo'||phase==='fill')){
     temporaryOpened=false;opened=false;
     await cmd('Page.navigate',{url:site[0]});
     i=0;continue;
    }
    throw Error(name+(s.reason==='attachment'?' 새 채팅에 기존 첨부가 있습니다.':' 새 채팅에 작성 중인 내용이 있습니다.')+' 웹 초안은 유지하고 이 계정에는 보내지 않았습니다.');
   }
   if(s.mismatch&&++mismatches<=2)continue;
   if(s.mismatch)throw Error(name+' 입력 내용이 원문과 달라 전송을 멈췄습니다.');
   if(phase==='read'){
    report(!!s.busy&&!s.done);
    if(s.wrong)throw Error('웹페이지가 변경되어 답변 읽기를 중단했습니다.');
    if(pinned&&s.path&&!(slot==='0'?/^\/(?:u\/0\/)?app(?:\/|$)/i:new RegExp('^/u/'+slot+'/app(?:/|$)','i')).test(s.path))throw googleError('moved');
    if(pinned&&s.reload){
     if(conversation&&conversation!==s.reload)throw googleError('moved');
     conversation=s.reload;
    }
    if(pinned&&conversation&&!s.reload){stable=0;continue;}
    const partial=/^(?:가온씨|[^\s,]{1,16}(?:씨|님))\s*[,，…]?$/.test(s.text||'');
    stable=s.text&&s.text===last&&!s.busy?stable+1:0;
    last=s.text;
    if(!s.busy&&!reloaded&&s.reload&&(stable>=7||(!s.text&&i>=30))&&(!s.done||partial)){
     reloaded=true;stable=0;last='';
     await cmd('Page.navigate',{url:s.reload});
     await sleep(2000);
     continue;
    }
    if(!partial&&stable>=(s.done?3:12))return last;
   }else if(s.pasted){attached=true;phase='fill';}
   else if(s.uploading){if(i>=60)throw Error(name+(images.some(x=>x.name)?' 파일':' 사진')+' 첨부를 확인하지 못해 보내지 않았습니다.');}
   else if(s.filled)phase='send';
   else if(s.sent)phase='read';
   else if(i>=(images.length?70:30))throw Error(name+(s.login?' 웹 로그인이 필요합니다.':s.wrong?' 웹 주소가 변경되었습니다.':s.reason==='multiple'?' 웹의 새 채팅 입력창이 여러 개 감지되어 전송을 멈췄습니다.':s.reason==='attachmentScope'?' 웹의 첨부 영역을 찾지 못해 보내지 않았습니다.':phase==='send'?' 웹에서 전송 버튼을 찾지 못했습니다.':' 웹의 새 채팅 입력창을 찾지 못했습니다.'));
  }
 }catch(error){
  await undo().catch(()=>{});
  error.beforeSend=!sendAttempted;error.sent=sendAttempted;
  if(sendAttempted&&pinned)error.message='웹 전송 확인 필요 · '+error.message;
  throw error;
 }finally{report(false);client.close();}
}
