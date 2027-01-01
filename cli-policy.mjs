import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
export const root=path.join(process.env.LOCALAPPDATA||os.homedir(),'LocalGemma','SubscriptionCLI');
export const ids=['gemini','gpt','claude'];
export function cliEnv(src=process.env){
  const env={...src};
  for(const key of Object.keys(env))if(/^(?:OPENAI_|ANTHROPIC_|CLAUDE_CODE_|CLAUDE_CONFIG_DIR|CLAUDE_API_|GOOGLE_|GEMINI_|ANTIGRAVITY_|CODEX_(?:API|HOME|BASE)|AZURE_OPENAI_|AWS_|CLOUD_ML_)/i.test(key))delete env[key];
  return env;
}
// Only provider-bound opaque identifiers can select a CLI configuration directory.
export function profileDir(id,slot){
  if(!['gpt','claude'].includes(id)||typeof slot!=='string'||!/^[a-f0-9]{32}$/.test(slot))throw Error('로그인 프로필이 올바르지 않습니다.');
  return path.join(root,'profiles',id+'-'+slot);
}
export function roomProfileEnv(id,profile,src=cliEnv()){
  if(profile===undefined)return src;
  const match=typeof profile==='string'&&/^([tc])([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(profile);
  if(!match||match[1]!==({gpt:'t',claude:'c'})[id])throw Object.assign(Error('선택한 CLI 계정을 확인하세요.'),{code:'AUTH_REQUIRED'});
  const env={...src};
  for(const key in env)if(/^(?:CODEX_|CLAUDE_CONFIG_DIR|CLAUDE_CODE_|CLAUDECODE$|ANTHROPIC_|OPENAI_)/i.test(key))delete env[key];
  env[id==='gpt'?'CODEX_HOME':'CLAUDE_CONFIG_DIR']=profileDir(id,match[2]);
  return env;
}
export function tomorrow(now=Date.now()){
  const day=86400000,offset=9*3600000;
  return (Math.floor((now+offset)/day)+1)*day-offset;
}
// Never classify echoed prompts, raw stderr or successful free-form answers.
export function checkControl({signal,deadline}={},error){
  if(signal?.aborted)throw signal.reason??Object.assign(Error('취소됨'),{code:'ABORT_ERR'});
  if(error?.name==='AbortError'||['ABORT_ERR','TASK_DEADLINE'].includes(error?.code))throw error;
  if(Number.isFinite(deadline)&&Date.now()>=deadline)throw Object.assign(Error('작업 시간 제한에 도달했습니다.'),{code:'TASK_DEADLINE'});
}
// agy sometimes reports exhaustion as the entire ACP end_turn message.
// Require its warning marker and exact text so quoted diagnostics stay answers.
export function checkGeminiWarning(text,now=Date.now()){
  const match=/^⚠\uFE0F?\s*Individual quota reached\.(?:\s+Please upgrade your subscription to increase your limits\.)?(?:\s+Resets in\s+(?=\d)(?:(\d{1,4})h\s*)?(?:(\d{1,2})m\s*)?(?:(\d{1,2})s)?\.?)?$/i.exec(text.trim());
  if(!match)return;
  const seconds=Number(match[1]||0)*3600+Number(match[2]||0)*60+Number(match[3]||0);
  throw Object.assign(Error('Gemini 구독 한도 소진'),{code:'CLI_LIMIT',resetAt:seconds?now+seconds*1000:undefined});
}
export function quota(e){
  if(['CLI_LIMIT','usage_limit_reached'].includes(e?.code))return true;
  if(['AUTH_REQUIRED','TASK_DEADLINE','MODEL_RESPONSE_TIMEOUT','ABORT_ERR'].includes(e?.code))return false;
  const msg=String(e?.message||'').slice(0,500);
  if(/rate.?limit|429|per.minute|retry.after|upgrade your subscription|billing disabled|payment required/i.test(msg))return false;
  return /usage_limit_reached|(?:weekly|daily|session|usage|subscription|claude(?: ai)?) limit (?:reached|exceeded|hit|resets)|(?:hit|reached|exceeded).{0,25}(?:your limit|usage limit|weekly limit|session limit)|(?:사용량?|주간|세션)\s*한도(?:가|에|를)?\s*(?:걸렸|초과|소진|도달|차서)|^한도 (?:소진|초과)$/i.test(msg)
    || (/quota (?:reached|exceeded|exhausted)/i.test(msg)&&!/per.minute|rate.limit|429|retry.after/i.test(msg));
}
export const transient=e=>e?.code==='CLI_RETRY'||!['CLI_FAILED','QUOTA_UNVERIFIED','AUTH_REQUIRED','BILLING_UNCONFIRMED','ABORT_ERR','CLI_UNAVAILABLE','EXTERNAL_TOOL_REQUEST'].includes(e?.code)&&/rate.?limit|429|too many requests|resource.?exhausted|network|timeout|timed out|ECONN|일시|네트워크|시간 초과/i.test([e?.code,e?.message].join(' '));
// Only for status commands, which never receive the user's prompt.
export function statusFailure(e){
  if(e.name==='AbortError')return e;
  if(e.code==='ENOENT')return Object.assign(Error('CLI 실행 파일 설치 필요'),{code:'CLI_UNAVAILABLE'});
  if(['TASK_DEADLINE','ABORT_ERR','CLI_LIMIT','QUOTA_UNVERIFIED','AUTH_REQUIRED','BILLING_UNCONFIRMED'].includes(e?.code))return e;
  const cause=[e?.code,e?.stderr,e?.message].join(' ').slice(-1500);
  if(/not logged in|not signed in|invalid credentials|unauthorized|sign.in required/i.test(cause))
    return Object.assign(Error('구독 로그인 필요'),{code:'AUTH_REQUIRED'});
  if(transient(e)||/network|timed? ?out|ECONN|EAI_AGAIN|ENOTFOUND|429|503|unreachable|temporarily/i.test(cause))
    return Object.assign(Error('CLI 연결 상태 일시 확인 실패'),{code:'CLI_RETRY'});
  return Object.assign(Error('CLI 인증 상태 확인 실패'),{code:'CLI_FAILED'});
}
export function cliFailure(e){
  if(e.name==='AbortError')return e;
  let obj={};
  try{obj=JSON.parse(e.stdout)}catch{}
  const line=String(e.stderr||'').replace(/\x1b\[[0-9;]*m/g,'').split(/\r?\n/).filter(x=>/^(?:ERROR:|Error:|HTTP 429|You.ve hit)/i.test(x)).at(-1);
  const reason=obj.error?.message||obj.error?.type||(obj.is_error&&obj.result)||line;
  if(['ABORT_ERR','TASK_DEADLINE','MODEL_RESPONSE_TIMEOUT'].includes(e.code))return e;
  if(!reason)return Object.assign(Error('CLI 실행 실패'),{code:e.code});
  return Object.assign(Error(String(reason).slice(0,450)),{code:obj.error?.code||e.code});
}
// A dated subscription reset is in the service's time zone, including across New Year.
function datedClaudeReset(message,now){
  const m=String(message||'').slice(0,500).match(/\bresets?\s+([a-z]{3})\s+(\d{1,2}),\s*(\d{1,2})(?::(\d\d))?\s*(am|pm)\s*\(Asia\/Seoul\)/i);
  if(!m)return;
  const month='jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(m[1].toLowerCase());
  const day=Number(m[2]),hour=Number(m[3]),minute=Number(m[4]||0);
  if(month<0||day<1||day>31||hour<1||hour>12||minute>59)return;
  const local=new Date(now+9*3600000);
  const year=local.getUTCFullYear()+(local.getUTCMonth()===11&&month===0?1:0);
  const wall=Date.UTC(year,month,day,hour%12+(m[5].toLowerCase()==='pm'?12:0),minute);
  const at=wall-9*3600000;
  if(new Date(wall).getUTCMonth()===month&&at>now&&at<=now+8*86400000)return at;
}
export function policy(dir=root,clock=Date.now){
  function quotaFile(id,profile){
    if(!ids.includes(id))throw Error('알 수 없는 CLI');
    if(profile!==undefined)roomProfileEnv(id,profile,{});
    return path.join(dir,id+(profile===undefined?'':'.'+profile.slice(34))+'.until');
  }
  // Rows must come from one live subscription query, never the web/API meter cache.
  function reconcile(id,rows,profile,started){
    const file=quotaFile(id,profile),now=clock();
    if(!Number.isSafeInteger(started)||started>now||now-started>75000||rows.length!==2)return null;
    const windows=new Set(),empty=[];
    for(const [minutes,left,reset] of rows){
      if(![10080,300].includes(minutes)||windows.has(minutes))return null;
      windows.add(minutes);
      if(id==='gpt'&&minutes===300&&left===-5&&reset===0)continue;
      if(!Number.isFinite(left)||left<0||left>100)return null;
      if(reset&&(!Number.isSafeInteger(reset)||reset<=now||reset>9999999999999))return null;
      if(!left){
        if(!reset)return null;
        empty.push(reset);
      }
    }
    const stamp=fs.statSync(file,{throwIfNoEntry:false});
    if(stamp&&stamp.mtimeMs>started)return null;
    const until=empty.length?Math.max(...empty):0;
    if(until){
      if(fs.existsSync(path.join(dir,id+'.confirmed')))fs.writeFileSync(file,String(until));
    }else if(stamp)fs.unlinkSync(file);
    return until;
  }
  function check(id,profile){
    if(!ids.includes(id))throw Error('알 수 없는 CLI');
    const file=quotaFile(id,profile);
    let until;
    try{until=Number(fs.readFileSync(file,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
    if(until>clock())throw limit(id,until);
    if(!fs.existsSync(path.join(dir,id+'.confirmed')))throw Object.assign(Error(id+' · 유료 초과 사용 및 자동 충전 해제 여부 확인 필요 · 자동 호출 보류'),{code:'BILLING_UNCONFIRMED'});
  }
  const limit=(id,at)=>Object.assign(Error(id+' 구독 한도 소진 · 재확인 예정 '+new Date(at+9*3600000).toISOString().slice(0,19).replace('T',' ')+' (한국 시간)'),{code:'CLI_LIMIT',resetAt:at});
  async function run(id,fn,control={}){
    checkControl(control);
    check(id,control.roomProfile);
    for(let attempt=0;;attempt++)try{checkControl(control);const value=await fn();checkControl(control);return value}catch(e){
      checkControl(control,e);
      if(!control.singleAttempt&&!attempt&&transient(e)&&!quota(e)&&/rate.?limit|429|too many requests/i.test(e.message)){
        const delay=Math.max(0,Math.min(1200,(control.deadline??Infinity)-Date.now()));
        try{await (await import('node:timers/promises')).setTimeout(delay,undefined,{signal:control.signal})}
        catch(error){checkControl(control,error);throw error}
        checkControl(control);check(id,control.roomProfile);continue;
      }
      const reset=String(e.message||'').match(/hit your \d+-hour limit.{0,40}resets?\s+(\d{1,2}):(\d\d)\s*(am|pm)\s*\(Asia\/Seoul\)/i);
      if(reset){
        const now=clock(),day=86400000;
        let at=tomorrow(now)-day+((Number(reset[1])%12+(reset[3].toLowerCase()==='pm'?12:0))*60+Number(reset[2]))*60000;
        if(at<=now)at+=day;
        fs.writeFileSync(quotaFile(id,control.roomProfile),String(at));
        throw Object.assign(Error(id+' 사용량 소진 · resets '+reset[1]+':'+reset[2]+reset[3]+' (Asia/Seoul)'),{code:'CLI_LIMIT'});
      }
      if(!quota(e))throw e;
      const now=clock();
      const at=Number.isSafeInteger(e.resetAt)&&e.resetAt>now&&e.resetAt<=9999999999999
        ?e.resetAt:(id==='claude'&&datedClaudeReset(e.message,now))||Math.min(tomorrow(now),now+15*60000);
      fs.writeFileSync(quotaFile(id,control.roomProfile),String(at));
      throw limit(id,at);
    }
  }
  return {check,run,reconcile};
}
export const gate=policy();
