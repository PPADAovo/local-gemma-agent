// Gemini 웹(gemini.google.com)으로 보내기 (2026-12-10, 사용자 요청: "한도 차면 웹으로 보내게 해").
// Antigravity(agy)의 Gemini 모델이 모두 사용 한도에 걸리면, 같은 구독으로 로그인된 사용자 Chrome의 작업 창(작업 탭 확장)에서
// gemini.google.com 새 채팅을 열고 요청을 붙여 넣어 보낸 뒤, 답이 끝날 때까지 기다려 답 글을 읽어 옵니다.
// 웹 채팅 한도는 agy 한도와 따로 계산됩니다(사용량 화면: gemini.google.com/usage). Claude·GPT나 로컬 모델로는 넘기지 않습니다.
import {connectWorkTab,workTabFailure} from './work-tab-client.mjs';
import {extractJson} from './cloud-brain.mjs';
import {buildHandoff} from './gemini-session.mjs';
import {appDataDir} from './app-data.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const LOG=fileURLToPath(new URL('./작업로그/gemini-web.log',import.meta.url));
const note=t=>{
  const file=process.env.GEMMA_WORKTAB_TEST_DIR?path.join(process.env.GEMMA_WORKTAB_TEST_DIR,'gemini-web.log'):LOG;
  return fs.mkdir(path.dirname(file),{recursive:true}).then(()=>fs.appendFile(file,new Date().toISOString()+' '+t+'\n','utf8')).catch(()=>{});
};

export const WEB_URL='https://gemini.google.com/app';
// 2026-12-11: 5만 5천 자를 새 채팅에 넣었을 때 보내기가 눌리지 않았습니다(00:30·00:47 두 번). 새 채팅에 넣는 전체 기록은 3만 자로 줄입니다.
export const WEB_BUDGET=30000; // 웹 입력창에 한 번에 붙여 넣는 글 길이(자)
const sleep=(ms,signal)=>new Promise((ok,fail)=>{const t=setTimeout(ok,ms);signal?.addEventListener?.('abort',()=>{clearTimeout(t);fail(signal.reason||Error('중지됨'));},{once:true});});

// 웹 화면에서 쓰는 스크립트(페이지 안에서 실행). 화면 구조가 바뀌어도 되도록 여러 후보를 차례로 찾습니다.
// 2026-12-10 실제 시험에서 고침: 버튼을 페이지 전체에서 찾았더니, 두 번째 요청부터 왼쪽 채팅 목록의 "웹 보내기 테스트 옵션 더보기"
// (이름에 '보내기'가 들어감) 버튼을 '보내기'로 잘못 눌러 요청이 안 갔습니다. 이제 입력칸 영역(input-area-v2) 안의 버튼만 봅니다.
const EDITOR=`(document.querySelector('rich-textarea .ql-editor')||document.querySelector('div.ql-editor[contenteditable="true"]')||document.querySelector('[contenteditable="true"][role="textbox"]'))`;
const AREA=`((e)=>e&&(e.closest('input-area-v2')||e.closest('.input-area-container')||e.closest('fieldset')||e.parentElement))(${EDITOR})`;
const BUTTONS=`[...((${AREA})||document).querySelectorAll('button')].filter(b=>b.offsetParent!==null)`;
const LABEL=`(b=>(b.getAttribute('aria-label')||'')+' '+(b.className||''))`;
export const PAGE={
  state:`(()=>{const editor=${EDITOR};
    const replies=[...document.querySelectorAll('model-response')];
    const last=replies[replies.length-1];
    const body=last&&(last.querySelector('.markdown')||last.querySelector('message-content')||last);
    const busy=${BUTTONS}.some(b=>/stop|중지|중단/i.test(${LABEL}(b)));
    const login=/accounts\.google\.com/.test(location.host)||!!document.querySelector('a[href*="ServiceLogin"]');
    return {url:location.href,editor:!!editor,replies:replies.length,queries:document.querySelectorAll('user-query').length,text:body?body.innerText:'',busy,login};})()`,
  focus:`(()=>{const e=${EDITOR};if(!e)return false;e.focus();return true;})()`,
  typed:`(()=>{const e=${EDITOR};return e?e.innerText.length:0;})()`,
  // 모드 고르기: 입력칸의 "모드 선택 도구"를 열고 이름에 target(Hydrogen/Neon/카본)이 든 항목을 누릅니다. 못 찾으면 그냥 둡니다.
  mode:target=>`(async()=>{const open=[...document.querySelectorAll('button')].find(b=>/모드 선택|mode picker|mode selector/i.test(b.getAttribute('aria-label')||''));if(!open)return 'no-button';if(new RegExp(${JSON.stringify(target)},'i').test(open.getAttribute('aria-label')||''))return 'already';open.click();await new Promise(r=>setTimeout(r,700));const item=[...document.querySelectorAll('[role="menuitemradio"]')].find(x=>new RegExp(${JSON.stringify(target)},'i').test(x.innerText||''));if(!item){document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));return 'no-item';}item.click();await new Promise(r=>setTimeout(r,300));return 'set';})()`,
  send:`(()=>{const b=${BUTTONS}.find(b=>!b.disabled&&(/send-button/.test(b.className||'')||/^(메시지 )?(보내기|전송)$|^send( message)?$/i.test((b.getAttribute('aria-label')||'').trim())));if(!b)return false;b.click();return true;})()`
};

// 웹에 붙여 넣을 글: 시스템 지시·형식·대화 기록을 글로 한 번에(웹 채팅은 앞 대화를 기억하지 않는 새 채팅으로 씀).
export function webPrompt(messages,format){
  if(format)return buildHandoff({messages,format,budget:WEB_BUDGET,why:'Antigravity 사용 한도가 차서 Gemini 웹 채팅으로 보냄'});
  const system=messages.filter(m=>m.role==='system').map(m=>m.content).join('\n\n');
  const convo=messages.filter(m=>m.role!=='system').map(m=>(m.role==='assistant'?'[YOUR EARLIER ANSWER]\n':'[USER]\n')+String(m.content??'')).join('\n\n');
  const text=(system?'[SYSTEM INSTRUCTIONS]\n'+system+'\n\n':'')+'[CONVERSATION]\n'+convo+'\n\n[YOUR TASK NOW]\nWrite the next assistant answer as plain text.';
  return text.length>WEB_BUDGET?'…(앞부분 생략)\n'+text.slice(-WEB_BUDGET):text;
}
// 웹 답 글 → complete()와 같은 모양(형식이 있으면 JSON 글자, 없으면 답 글)
export function parseWebAnswer(text,format){
  const t=String(text||'').trim();
  if(!t)throw Error('Gemini 웹이 빈 답을 보냈습니다.');
  if(!format)return t;
  const value=extractJson(t);
  if(!value||typeof value!=='object')throw Object.assign(Error('Gemini 웹 답에서 JSON을 찾지 못했습니다: '+t.slice(0,200)),{code:'EXTERNAL_FORMAT'});
  return JSON.stringify(value);
}

// 한 작업(앱의 요청 하나 = 이 프로그램 한 번 실행) 안에서는 웹 채팅 하나만 씁니다(2026-12-10 사용자 요청: "판단할 때 생성한 건 하나로").
// 처음에는 전체 기록을 보내고, 다음부터는 새로 생긴 메시지와 이번 답 형식만 같은 채팅에 이어서 보냅니다.
// 기록이 앞부분부터 달라졌으면(정리·요약) 같은 채팅에 전체 기록을 다시 보냅니다.
// 2026-12-13 사용자 지적("제미나이 두뇌 쓸 때 토큰을 너무 많이 써"): 채팅 하나를 '다음 행동 판단'과 '보조 호출'(작업 명세·완료 검증·요약)이
// 같이 썼습니다. 보조 호출이 한 번 끼어들면 판단 쪽 기록이 맞지 않게 되어, 다음 판단마다 2만 5천~3만 2천 자 전체 기록을 다시 보냈습니다
// (2026-12-13 로그: 5천 자 보조 호출 바로 뒤에 매번 3만 자 전체 재전송).
// 이제 대화마다 채팅(lane)을 따로 둡니다. 형식(스키마) 모양으로 가르지 않고(처음엔 tool 칸으로 갈랐더니 실제 판단 형식에는 tool 칸이 없어
// 모든 판단이 매번 새 채팅에 2~3만 7천 자를 보냈음, 2026-12-13 10:38~10:53 로그), '지난번 보낸 마지막 메시지 뒤에 새 메시지만 붙었는지'로 고릅니다.
// 이어지는 대화는 자기 채팅에 새 메시지만, 이어지지 않는 요청(보조 호출 등)은 새 채팅으로 보내고 다른 대화의 채팅은 건드리지 않습니다.
// 탭(작업 창)은 하나만 쓰고, 채팅마다 주소를 기억해 그 주소로 옮겨 다닙니다. 최근 대화 4개까지 기억합니다.
let web=null; // {client,id} 작업 창 연결
const newLane=(url='')=>({url,sent:[],roles:[],system:'',format:'',formatAge:0,replies:0});
let lanes=[]; // 최근에 쓴 것이 앞
const MAX_LANES=4;
// 마지막으로 보낸 메시지를 지금 대화에서 찾을 수 있으면(같은 대화가 이어짐) 그 뒤 위치, 아니면 -1.
const strongAlign=(lane,hashes)=>{if(!lane.sent.length)return -1;const last=lane.sent.at(-1);for(let k=hashes.length-1;k>=0;k--)if(hashes[k]===last)return k+1;return -1;};
export function pickLane(hashes,roles){
  let lane=lanes.find(l=>strongAlign(l,hashes)>0);
  // 앞 메시지 내용만 줄어든 같은 대화(첫 메시지가 같고 차례가 맞음)
  if(!lane)lane=lanes.find(l=>l.sent.length&&l.sent[0]===hashes[0]&&alignSent(l.sent,l.roles,hashes,roles)>=0);
  if(!lane)lane=newLane();
  lanes=[lane,...lanes.filter(l=>l!==lane)].slice(0,MAX_LANES);
  return lane;
}
// 연결이 끊긴 뒤에는 Gemini가 무엇을 받았는지 확실하지 않으므로 기록을 지우고 다음엔 새 채팅에 전체를 보냅니다.
function forgetSent(){lanes=[];}
const digest=t=>{let h=0;const x=String(t);for(let i=0;i<x.length;i++)h=(h*31+x.charCodeAt(i))|0;return x.length+':'+h;};
const imageMime=b64=>b64.startsWith('iVBOR')?'image/png':b64.startsWith('R0lG')?'image/gif':b64.startsWith('UklG')?'image/webp':'image/jpeg';
const imageExt=m=>m==='image/png'?'png':m==='image/gif'?'gif':m==='image/webp'?'webp':'jpg';
function collectImages(messages){
  const out=[];
  for(const m of messages){
    if(!Array.isArray(m.images))continue;
    for(const img of m.images){
      const data=String(img||'').replace(/^data:[^;]+;base64,/,'').trim();
      if(!data)continue;
      const mime=imageMime(data);
      out.push({data,mime,name:'attachment-'+(out.length+1)+'.'+imageExt(mime)});
    }
  }
  return out.slice(-4);
}
function closeConnection(){const w=web;web=null;if(w){w.client.call('release').catch(()=>{}).finally(()=>{try{w.client.close();}catch{}});}}
export function resetWebChat(){closeConnection();lanes=[];}
// 2026-12-11: 같은 채팅에 이어 보낼 수 있는지(이미 보낸 메시지가 몇 개인지)를 느슨하게 맞춥니다.
// 예전에는 앞 기록이 글자 하나라도 달라지면(지난 화면 사진이 빠지는 것만으로도) 매번 전체 기록 + 2만 5천 자 형식을 새로 보내,
// 요청이 4만 5천 자까지 커졌고 Gemini 웹이 답을 못 했습니다(2026-12-11 08:40, 6분 대기 뒤 작업 중단).
// 돌려주는 값: 이미 웹 채팅에 들어가 있는 메시지 수(그 뒤만 보내면 됨). 맞출 수 없으면 -1(전체를 다시 보냄).
export function alignSent(sent,sentRoles,hashes,roles){
  if(!Array.isArray(sent)||!sent.length)return -1;
  if(sent.length<=hashes.length&&sent.every((h,i)=>h===hashes[i]))return sent.length;
  const last=sent[sent.length-1];
  for(let k=hashes.length-1;k>=0;k--)if(hashes[k]===last)return k+1; // 앞쪽이 정리·요약돼도 마지막으로 보낸 메시지를 찾으면 그 뒤만
  if(Array.isArray(sentRoles)&&sentRoles.length===sent.length&&sent.length<=hashes.length&&sentRoles.every((r,i)=>r===roles[i]))return sent.length; // 지난 메시지 내용만 줄어든 경우
  return -1;
}
// 형식(JSON 스키마)이 지난번과 같으면 다시 붙이지 않고 모양만 한 줄로 상기시킵니다.
export function schemaOutline(format){
  try{
    const p=format?.properties||{};
    return 'Shape: {'+Object.entries(p).map(([k,v])=>'"'+k+'": '+(v?.type==='array'?'[{'+Object.keys(v.items?.properties||{}).map(x=>'"'+x+'"').join(', ')+'}]':String(v?.type||'value'))).join(', ')+'}';
  }catch{return '';}
}
export function followUpPrompt(messages,format,sentCount,{compactSchema=false,system=''}={}){
  const rest=messages.filter(m=>m.role!=='system').slice(sentCount);
  const label=m=>m.role==='assistant'?'[YOUR EARLIER ANSWER]':'[USER / TOOL RESULT]';
  const parts=[];
  if(system)parts.push('[UPDATED SYSTEM INSTRUCTIONS — these replace the earlier system instructions]\n'+system);
  parts.push('[NEW MESSAGES SINCE YOUR LAST ANSWER]\n'+(rest.map(m=>label(m)+'\n'+String(m.content??'')).join('\n\n')||'(none)'));
  if(format&&compactSchema)parts.push('[JSON SCHEMA FOR THIS ANSWER]\nUnchanged — use exactly the same JSON schema, tool names and argument schemas as in my earlier message in this chat. '+schemaOutline(format),'[YOUR TASK NOW]\nWrite the next answer as text: one JSON object matching that schema, inside a ```json code block. Do NOT use tools.');
  else if(format)parts.push('[JSON SCHEMA FOR THIS ANSWER]\n'+JSON.stringify(format),'[YOUR TASK NOW]\nWrite the next answer as text: one JSON object matching the schema above, inside a ```json code block. Do NOT use tools.');
  else parts.push('[YOUR TASK NOW]\nWrite the next assistant answer as plain text.');
  const text=parts.join('\n\n');
  return text.length>WEB_BUDGET?'…(앞부분 생략)\n'+text.slice(-WEB_BUDGET):text;
}
// 같은 프로그램 안에서 두 요청이 동시에 오면 같은 입력창에 글이 섞이므로 하나씩 차례로 보냅니다(제미나이 검토 2026-12-10).
let queue=Promise.resolve();
// 다시 쓸 Gemini 작업 창의 표(ticket)를 앱 데이터 폴더에 둡니다.
const tabFile=()=>path.join(process.env.GEMMA_WORKTAB_TEST_DIR||appDataDir(),'gemini-web-tab.json');
async function savedTab(file){try{const {ticket}=JSON.parse(await fs.readFile(file,'utf8'));return typeof ticket==='string'&&/^[0-9a-f-]{36}$/i.test(ticket)?ticket:'';}catch{return '';}}
async function saveTab(file,ticket){try{await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,JSON.stringify({ticket}),'utf8');}catch{}}
// 2026-12-11: 답이 오지 않아 시간 초과로 끝나면 바로 포기하지 않고, 새 채팅으로 한 번 더 보냅니다(예전에는 한 번 늦으면 작업 전체가 멈춤).
export function webComplete(messages,format,options={}){
  const run=queue.then(async()=>{
    try{return await webCompleteOnce(messages,format,options);}
    catch(error){
      if(options.singleAttempt||error?.code!=='EXTERNAL_TIMEOUT'||options.signal?.aborted)throw error;
      if(options.deadline&&Date.now()>options.deadline-90000)throw error;
      note('답 없음 → 새 채팅으로 한 번 더 보냄: '+String(error.message).slice(0,120));
      options.onProgress?.('Gemini 웹 · 답이 오지 않아 새 채팅으로 다시 보내는 중');
      closeConnection();forgetSent();
      return await webCompleteOnce(messages,format,{...options,timeoutMs:Math.min(options.timeoutMs||6*60000,4*60000)});
    }
  });
  queue=run.catch(()=>{});return run;
}
async function webCompleteOnce(messages,format,{onProgress=()=>{},deadline,signal,connect=connectWorkTab,roomVision=false,timeoutMs=6*60000,tier='heavy'}={}){
  const images=collectImages(messages);
  // 웹 한 번 기다림 한도(timeoutMs)로 끝나면 EXTERNAL_TIMEOUT, 작업 전체 마감(deadline)이면 TASK_DEADLINE(예전엔 둘 다 TASK_DEADLINE이라 답을 다 만든 뒤 최종 점검만 늦어도 작업 전체가 실패로 덮임).
  const end=Math.min(Date.now()+timeoutMs,deadline||Infinity);
  // 비교에는 글만 씁니다(지난 화면 사진은 다음 차례에 기록에서 빠지므로, 사진까지 넣으면 매번 '달라졌다'가 됨).
  const turns=messages.filter(m=>m.role!=='system');
  const hashes=turns.map(m=>digest(m.role+'\n'+String(m.content??'')));
  const roles=turns.map(m=>m.role);
  const formatHash=format?digest(JSON.stringify(format)):'';
  const systemHash=digest(messages.filter(m=>m.role==='system').map(m=>m.content).join('\n'));
  // Independent room calls share a trailing safety notice, not a conversation.
  const lane=roomVision?newLane():pickLane(hashes,roles);
  const laneName=(lane.sent.length?'이어서':'새 채팅')+' '+lanes.length+'개 중';
  try{
    const openTab=async()=>{
      if(web)return;
      const client=await connect(true);
      if(!client)throw Error('Gemini 웹으로 보내려면 Chrome의 "PPADA 에이전트 작업 탭" 확장이 켜져 있어야 합니다. ('+workTabFailure()+')');
      onProgress('Gemini 웹 · 앱 브라우저에서 gemini.google.com 여는 중');
      try{
        // 2026-12-13 사용자 지적("탭 아직도 새로 열음"): 요청(=에이전트 실행)마다 Gemini 작업 창을 새로 만들어 탭이 계속 늘었습니다.
        // 이제 처음 한 번 만든 창을 살려 두고(keep) 표(ticket)를 저장해, 다음 실행에서는 그 창을 다시 씁니다(adopt). 못 쓰게 됐으면 새로 만듭니다.
        const saved=await savedTab(tabFile());
        let target=null;
        if(saved)target=await client.call('adopt',{ticket:saved}).catch(e=>{note('지난 Gemini 창 다시 쓰기 실패 → 새로 만듦: '+String(e?.message||e).slice(0,100));return null;});
        if(!target){
          target=await client.call('create',{label:{title:'로컬 AI',color:'purple'}});
          await client.call('keep').catch(()=>{});
        }
        const {id,ticket}=target;web={client,id};
        if(typeof ticket==='string'&&/^[0-9a-f-]{36}$/i.test(ticket)){
          await saveTab(tabFile(),ticket);
          // 2026-12-13 사용자 요청("새 창으로 채팅을 물어보는데 앱 내 브라우저로 쓰게 해"): 작업 창을 따로 띄워 두지 않고
          // 앱에 알려 앱 안 브라우저 패널에 붙입니다(끝의 show). 같은 표면 앱은 이미 있는 패널 탭을 고르기만 합니다. 앱 밖에서 실행할 때는 알리지 않습니다.
          if(process.env.GEMMA_INBOX)process.stderr.write('@worktab '+ticket+' '+(process.env.GEMMA_BROWSER_BRAND==='edge'?'edge':'chrome')+' show\n');
        }
      }
      catch(e){try{client.close();}catch{}throw e;}
      process.once('exit',()=>{try{web?.client.close();}catch{}});
    };
    await openTab();
    let {client,id}=web;
    let recovered=false;
    const roomUrl=url=>/^https:\/\/gemini\.google\.com\/app\/[0-9a-f]{8,}(?:[?#].*)?$/i.test(url||'');
    client.ref?.();
    const cmd=(method,params={})=>client.call('command',{id,method,params});
    const run=async expression=>(await cmd('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true}))?.result?.value;
    // 채팅 페이지를 (다시) 불러와 입력칸이 준비될 때까지 기다립니다.
    await cmd('Page.navigate',{url:lane.url||WEB_URL});
    let st,waiting=0;
    for(;;){
      await sleep(1000,signal);
      // 전송 전의 오류와 답변 지연을 구분한다. 취소·접근 거부를 삼키지 않는다.
      st=await run(PAGE.state).catch(error=>{
        if(/context was destroyed|cannot find context/i.test(error.message))return null;
        throw error;
      });
      if(/^https:\/\/(?:www\.)?google\.com\/sorry(?:[/?#]|$)/i.test(st?.url||'')){
        const message='Google에서 자동 요청을 제한했습니다. Gemini 웹에서 직접 확인이 필요합니다. 요청을 전송하지 않았습니다.';
        note(message);
        onProgress(message);
        throw Object.assign(Error(message),{code:'AUTH_REQUIRED',googleVerification:true});
      }
      if(st?.login)throw Object.assign(Error('Gemini 웹에 로그인되어 있지 않습니다. 작업 창의 Chrome에서 Google에 로그인해 주세요.'),{code:'AUTH_REQUIRED'});
      if(st?.editor)break;
      waiting++;
      if(waiting===3||waiting===15){
        const state=!st?'페이지 응답 없음':st.url===WEB_URL?'입력창 대기':'페이지 확인 필요';
        note('전송 전 · '+state);
        onProgress('Gemini 웹 · '+state+' · 아직 전송하지 않았습니다.');
      }
      if(waiting===15&&st?.url===WEB_URL&&!lane.url&&!st.busy&&!st.queries){
        signal?.throwIfAborted();
        await cmd('Page.navigate',{url:WEB_URL});
      }
      if(waiting>=35||Date.now()>=end)throw Error('Gemini 웹 입력창을 찾지 못해 요청을 전송하지 않았습니다.');
    }
    // 이어 쓰는 채팅이면 앞 답들이 다 그려질 때까지 잠깐 기다립니다(뒤쪽 탭은 늦게 그려, 지난 답을 새 답으로 읽을 뻔했음).
    // Gemini 웹은 채팅이 길어지면 화면에 답 칸을 최근 10개까지만 남깁니다(2026-12-11 확인). 그래서 10개를 넘겨 기다리지 않습니다.
    for(let k=0;k<10&&st.replies<Math.min(lane.replies||0,10);k++){await sleep(1000,signal);st=(await run(PAGE.state).catch(()=>null))||st;}
    const before=Math.max(st.replies,lane.replies||0);
    const base=alignSent(lane.sent,lane.roles,hashes,roles);
    const continuing=base>=0;
    // 형식이 지난번과 같으면 다시 붙이지 않습니다(8번에 한 번은 전체를 다시 보내 잊지 않게). 시스템 지시가 바뀌었으면 바뀐 지시만 덧붙입니다.
    const compactSchema=continuing&&Boolean(format)&&lane.format===formatHash&&(lane.formatAge||0)<8;
    const newSystem=continuing&&lane.system!==systemHash?messages.filter(m=>m.role==='system').map(m=>m.content).join('\n\n'):'';
    const prompt=continuing?followUpPrompt(messages,format,base,{compactSchema,system:newSystem}):webPrompt(messages,format);
    lane.formatAge=compactSchema?(lane.formatAge||0)+1:0;lane.format=formatHash;
    const mode=tier==='fast'?'Hydrogen':'Neon';
    const picked=await run(PAGE.mode(mode)).catch(e=>'error:'+String(e.message).slice(0,40));
    note('보냄 준비: '+JSON.stringify({lane:laneName,url:st.url,before,continuing,tier,mode,picked,len:prompt.length}));
    onProgress('Gemini 웹 · '+(tier==='fast'?'빠른 모델(Hydrogen)':'깊은 모델(Neon)')+(continuing?' · 같은 채팅에 이어서 보내는 중':' · 보내는 중'));
    // 2026-12-10 실제 실패: 보내기가 먹지 않았는데(새 질문 칸이 안 생김) 20초 뒤 '다시 불러오기'가 입력창 글까지 지워 6분 동안 기다리다 시간 초과.
    // 이제 보낸 뒤 새 질문 칸이 생겼는지(queries) 확인하고, 안 생겼으면 보내기 버튼·Enter로 다시 누르고, 글이 사라졌으면 다시 넣어 보냅니다.
    const queries0=st.queries||0;
    // 새 답인지는 '답 칸 개수'가 아니라 '마지막 답 글이 보내기 전과 달라졌는지'로도 봅니다.
    // 답 칸이 10개로 꽉 찬 채팅에서는 새 답이 와도 개수가 그대로라, 답이 왔는데도 못 알아보고 90초·6분 동안 기다리다 실패했습니다(2026-12-11 00:28·00:45, 2026-12-10 23:40).
    const prevText=String(st.text||'');
    const isNew=s=>Boolean(s)&&(s.replies>before||(String(s.text||'').trim()!==''&&String(s.text)!==prevText));
    const press=async()=>{if(!await run(PAGE.send).catch(()=>false)){await cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});}};
    const typeAndSend=async()=>{
      if(!await run(PAGE.focus))throw Error('Gemini 웹 입력창에 글을 넣지 못했습니다.');
      if(images.length){
        onProgress('Gemini 웹 · 첨부 사진 '+images.length+'장을 올리는 중');
        const attached=await run(`(async()=>{const editor=${EDITOR};if(!editor)return 0;const dt=new DataTransfer();const items=${JSON.stringify(images)};for(const it of items){const bin=atob(it.data);const arr=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);dt.items.add(new File([arr],it.name,{type:it.mime}));}editor.focus();const ev=new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt});editor.dispatchEvent(ev);if(!ev.defaultPrevented)editor.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));return items.length;})()`).catch(()=>0);
        if(!attached)throw Error('Gemini 웹 입력창에 사진을 붙이지 못했습니다.');
        await sleep(1800,signal);
      }
      // 사진을 붙이면 입력 위치가 사진 칸으로 옮겨져 글이 안 들어간 적이 있습니다(2026-12-11 01:00: 빈 입력창(1자)을 '들어갔다'로 보고 40초 동안 보내기만 누름).
      // 글을 넣기 직전에 입력칸을 다시 잡고, 실제로 들어간 글자 수가 보낸 글의 절반 이상인지 확인합니다. 안 들어갔으면 다른 방법으로 한 번 더 넣습니다.
      const want=Math.max(2,Math.floor(prompt.length*0.5));
      await run(PAGE.focus);
      await cmd('Input.insertText',{text:prompt});
      await sleep(800,signal);
      if((await run(PAGE.typed).catch(()=>0))<want){
        note('입력창에 글이 덜 들어감 → 다른 방법으로 다시 넣음');
        await run(`(()=>{const e=${EDITOR};if(!e)return false;e.focus();const r=document.createRange();r.selectNodeContents(e);const s=getSelection();s.removeAllRanges();s.addRange(r);document.execCommand('insertText',false,${JSON.stringify(prompt)});return true;})()`).catch(()=>false);
        await sleep(800,signal);
      }
      if((await run(PAGE.typed).catch(()=>0))<want)throw Object.assign(Error('Gemini 웹 입력창에 글이 들어가지 않았습니다.'),{code:'EXTERNAL_TIMEOUT'});
      await press();
    };
    await typeAndSend();
    for(let tries=0;;tries++){
      await sleep(2500,signal);
      const now=await run(PAGE.state).catch(()=>null);
      if(now&&((now.queries||0)>queries0||isNew(now)||now.busy))break; // 보내짐
      if(Date.now()>end)throw Object.assign(Error('Gemini 웹에 요청을 보내지 못했습니다(보내기 버튼이 눌리지 않음).'),{code:deadline&&Date.now()>=deadline-1000?'TASK_DEADLINE':'EXTERNAL_TIMEOUT'});
      if(tries>=16)throw Object.assign(Error('Gemini 웹에 요청을 보내지 못했습니다(40초 동안 새 질문 칸이 생기지 않음).'),{code:'EXTERNAL_TIMEOUT'});
      const left=await run(PAGE.typed).catch(()=>0);
      // 입력창이 비었으면(빈 칸은 1자) 보내진 것입니다. 질문 칸 개수도 화면에 10개까지만 남아 늘지 않을 수 있습니다.
      if(left<=1&&tries<=1){note('입력창이 비워짐 → 보내진 것으로 봄');break;}
      note('보내기 다시 시도 '+(tries+1)+': 입력창 글 '+left+'자');
      if(left>1){if(tries%2===1)await press();}
      else if(tries%4===3){
        // 입력창이 비었는데 새 질문 칸이 안 보이면, 뒤쪽 탭이라 안 그려졌을 수도 있으니 다시 불러와 확인한 뒤에만 다시 보냅니다(두 번 보내지 않게).
        const url=(await run(PAGE.state).catch(()=>null))?.url||lane.url||WEB_URL;
        await cmd('Page.navigate',{url});await sleep(3000,signal);
        const again=await run(PAGE.state).catch(()=>null);
        if(again&&((again.queries||0)>queries0||isNew(again)))break;
        await typeAndSend();
      }
    }
    onProgress('Gemini 웹 · 응답을 기다리는 중');
    // 2026-12-10 실제 시험: 작업 탭이 화면에 안 보이는(뒤쪽) 탭이면 Gemini 웹이 답을 화면에 늦게/안 그려, 답이 다 와도 끝을 알 수 없었습니다.
    // 그래서 ① 채팅 주소(/app/…)가 있는데 20초 동안 새 답 글이 안 보이면 그 채팅을 다시 불러와 읽고,
    // ② 답이 멈춘 것처럼 보이면 한 번 더 다시 불러와 같은 글인지 확인한 뒤 끝으로 봅니다(그리다 만 글을 답으로 쓰지 않게).
    let last='',same=0,sent=Date.now(),seen=Date.now(),confirm=null,resent=false;
    const reload=async url=>{await cmd('Page.navigate',{url});seen=Date.now();same=0;await sleep(2500,signal);};
    for(let poll=0;;poll++){
      await sleep(1500,signal);
      if(Date.now()>end)throw Object.assign(Error('Gemini 웹 응답이 제한 시간 안에 끝나지 않았습니다.'),{code:deadline&&Date.now()>=deadline-1000?'TASK_DEADLINE':'EXTERNAL_TIMEOUT'});
      st=await run(PAGE.state).catch(e=>({error:String(e.message).slice(0,80)}));
      note('#'+poll+' '+JSON.stringify({url:st?.url,n:st?.replies,len:(st?.text||'').length,busy:st?.busy,error:st?.error}));
      if(!st||st.error){
        if(!roomVision||!/작업 탭 범위|작업 탭 연결이 종료|작업 탭이 닫/.test(st?.error||''))continue;
        if(recovered||!roomUrl(lane.url))throw Error('Gemini 작업 탭 연결이 끊겨 답변을 확인할 수 없습니다. 중복 전송을 생략했습니다.');
        recovered=true;
        closeConnection();
        await openTab();
        ({client,id}=web);
        client.ref?.();
        onProgress('Gemini 웹 · 보낸 대화에서 답변만 다시 확인합니다.');
        await reload(lane.url);
        continue;
      }
      if(roomVision&&roomUrl(lane.url)&&roomUrl(st.url)&&st.url.split(/[?#]/)[0]!==lane.url.split(/[?#]/)[0])
        throw Error('Gemini 작업 탭의 대화가 바뀌어 다른 답변을 제외했습니다.');
      if(recovered&&!roomUrl(st.url))continue;
      // 보낸 지 90초가 지나도록 답이 시작조차 안 되면(생성 중 표시도 없음) 요청이 처리되지 않은 것입니다. 6분을 다 기다리지 않고 바로 다시 보냅니다.
      if(!isNew(st)&&!st.busy&&Date.now()-sent>90000)throw Object.assign(Error('Gemini 웹이 90초 동안 답을 시작하지 않았습니다.'),{code:deadline&&Date.now()>=deadline-1000?'TASK_DEADLINE':'EXTERNAL_TIMEOUT'});
      const chat=/\/app\/[0-9a-f]{8,}/i.test(st.url||'');
      if(chat)lane.url=st.url;
      if(isNew(st)&&st.text.trim()){
        if(st.text!==last){last=st.text;same=0;seen=Date.now();if(confirm!==null&&confirm!==last)confirm=null;continue;}
        if(st.busy){same=0;continue;}
        if(++same<2)continue;
        if(confirm===null){confirm=last;if(chat){await reload(st.url);continue;}} // 채팅 주소가 아직 없으면 다시 불러오지 않음(새 빈 채팅으로 가서 답을 잃지 않게)
        break; // 다시 불러와도 같은 글 → 끝
      }
      // Navigating while a blank response is still generating can discard it.
      if(st.busy)seen=Date.now();
      else if(chat&&Date.now()-seen>20000)await reload(st.url);
    }
    let answer;
    try{answer=parseWebAnswer(last,format);}
    catch(e){if(/quota|사용 한도|limit reached|한도에 도달/i.test(last)&&last.length<400)throw Error('Gemini 웹도 사용 한도에 걸렸습니다: '+last.slice(0,200));throw e;}
    // 형식 없는 짧은 글 답에서만 한도 문구를 한도 초과로 봅니다(정상 JSON 답을 한도로 오인하지 않게).
    if(!format&&/(?:quota|usage) (?:reached|exceeded)|사용 한도에 도달|한도에 도달했/i.test(last)&&last.length<300)throw Error('Gemini 웹도 사용 한도에 걸렸습니다: '+last.slice(0,200));
    // 이번 답까지 보낸 것으로 기록(다음 요청에서 이 답 메시지가 대화에 붙어 오면 그 뒤만 보냄).
    lane.sent=hashes;lane.roles=roles;lane.system=systemHash;lane.replies=Math.max(st.replies,before+1);
    // 다음 판단까지 연결은 열어 두지만 프로그램이 끝나는 것은 막지 않게 합니다(끝나면 연결이 닫히며 탭이 정리됨).
    client.unref?.();
    return answer;
  }catch(error){
    web?.client.unref?.();
    // 연결·탭이 끊겼으면 다음 요청 때 새로 엽니다(같은 채팅 주소는 기억해서 이어 씀).
    if(web&&(signal?.aborted||['TASK_DEADLINE','EXTERNAL_TIMEOUT','AUTH_REQUIRED'].includes(error.code)||/연결|닫혔|종료|범위|시간 초과|취소|중지/.test(String(error.message)))){closeConnection();forgetSent();}
    throw error;
  }
}
