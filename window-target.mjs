// Shared desktop target resolution. Never choose the first of several matching windows.
const clean=value=>String(value??'').normalize('NFKC').replace(/\s+/g,'').toLowerCase();
const processName=value=>clean(value).replace(/\.exe$/,'');
export function windowCandidates(windows,hint,{request=false}={}){
  const rows=(Array.isArray(windows)?windows:[]).filter(w=>w?.handle && w.pid && w.title && !/로컬 Gemma|PPADA 에이전트/i.test(w.title));
  const text=clean(hint);
  if(!text)return [];
  const handle=text.match(/^(?:hwnd:)?([1-9]\d*)$/i);
  if(handle)return rows.filter(w=>String(w.handle)===handle[1]);
  // An explicit stale/malformed handle must not fall back to another app.
  if(text.startsWith('hwnd:'))return [];
  const pid=text.match(/^pid:([1-9]\d*)$/i);
  if(pid)return rows.filter(w=>String(w.pid)===pid[1]);
  if(text.startsWith('pid:'))return [];
  const exact=rows.filter(w=>clean(w.title)===text || processName(w.process)===processName(hint));
  if(exact.length)return exact;
  if(!request)return rows.filter(w=>clean(w.title).includes(text) || processName(w.process).includes(processName(hint)));
  return rows.filter(w=>[w.title,...String(w.title).split(/\s+[-–—|]\s+/),w.process]
    .some(part=>clean(part).length>=3 && text.includes(clean(part))));
}

// 클릭이나 키 입력 뒤에 앞으로 나온 다른 창을 찾습니다. 같은 프로그램이 띄운 창은 computer.ps1의 In-Selection이 이미 따라가므로 넘깁니다.
// 한 프로세스가 서로 무관한 창을 여럿 가지는 프로그램은 In-Selection이 따라가지 않아 여기서 봅니다(같은 목록을 씁니다).
const SHARED_PROCESS=/^(?:explorer|chrome|msedge|firefox|whale|brave|opera|ApplicationFrameHost|Code|WindowsTerminal)$/i;
const OTHER_AI=/^(?:claude|chatgpt|codex)/i;
const OPENS_WINDOW=/열기|실행|시작|띄우|open|launch|start/i;
export function openedWindow(front,{target,pid,windows}={}){
  if(!target||!front?.handle||String(front.handle)===String(target))return null;
  if(Number(front.pid)===Number(pid)&&!SHARED_PROCESS.test(processName(front.process)))return null;
  if(OTHER_AI.test(String(front.process||''))||/^(?:Claude|ChatGPT|Codex)$/.test(String(front.title||'')))return null;
  // 목록에 없는 창(알림, 시작 메뉴, 도움말)과 앱 자신의 창은 windowCandidates가 걸러 냅니다.
  return windowCandidates(windows,'HWND:'+front.handle)[0]||null;
}
// 조작 결과로 다른 창이 앞에 열렸으면 그 창을 이어서 조작하게 합니다. 예전에는 처음 고른 창에 묶여, 다음 look이 옛 창을 도로 앞으로 가져왔습니다
// (2026-12-26 휴대폰과 연결: '휴대폰 화면 열기'를 다섯 번 눌러도 새로 뜬 'S25 Ultra' 창을 보지 못함).
export async function followOpenedWindow({result,action={},target,pid,look,bind,wait=ms=>new Promise(ok=>setTimeout(ok,ms))}){
  if(!target||!result?.window?.handle)return result;
  let front=result.window,listed=null;
  // 여는 버튼은 창이 조금 늦게 뜨기도 합니다(같은 기록의 다섯 번째 클릭). 이름이 여는 말일 때만 잠깐 더 봅니다.
  for(let i=0;i<3&&String(front?.handle)===String(target)&&OPENS_WINDOW.test(String(action.elementName||''));i++){
    await wait(400);listed=await look().catch(()=>null);
    if(!listed?.foreground)return result;
    front=listed.foreground;
  }
  if(String(front?.handle)===String(target))return result;
  listed??=await look().catch(()=>null);
  const opened=openedWindow(front,{target,pid,windows:listed?.windows});
  if(!opened||!await bind(opened))return result;
  return {...result,window:front,note:'이 조작으로 "'+opened.title+'" 창이 앞에 열려 조작 대상을 그 창으로 바꿨습니다. 이전 창으로 돌아가려면 focus에 HWND:'+target+'를 넣으세요.'};
}

export function normalizeWindowAction(action){
  if(action?.tool!=='windows')return action;
  const target=String(action.window||action.text||'').trim();
  if(!target)return action;
  return {...action,tool:'focus',text:/^\d+$/.test(target)?'HWND:'+target:target,path:''};
}

// Summarize only input capabilities. Do not send arbitrary focus properties,
// control text/Name/Value, or runtime identifiers into model prompts.
export function focusSummary(frame){
  const focus=frame?.focus;
  if(!focus||typeof focus!=='object')return '';
  if(focus.available===false)return 'Focused input: unavailable';
  const label=value=>String(value??'').replace(/[\r\n\t]/g,' ').slice(0,80);
  const flag=value=>typeof value==='boolean'?value:null;
  const pid=Number(frame?.window?.pid),windowPid=Number(focus.pid),inputPid=Number(focus.focusPid);
  return 'Focused input: '+JSON.stringify({role:label(focus.role),class:label(focus.class),editable:flag(focus.editable),readOnly:flag(focus.readOnly),valuePattern:flag(focus.valuePattern),pidMatches:pid>0&&windowPid>0&&inputPid>0?pid===windowPid&&pid===inputPid:null});
}
