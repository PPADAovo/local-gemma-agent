// AI 회의실이 실제로 쓴 토큰을 읽고 기록합니다 (2026-12-23, 초안: 제미나이, 검토·수정: Claude).
// - 저장: 기억/토큰/회의실/YYYY-MM-DD.jsonl {date,service,model,route,input,output,cached,calls,estimated}
//   프로필 화면이 이 폴더를 읽습니다. 보낸 글, 답 본문, 계정 정보는 저장하지 않습니다.
// - input은 재사용(캐시)된 양을 포함한 전체 입력, output은 생각을 포함한 전체 출력, cached는 input 중 재사용된 양입니다.
// - 앱·웹은 서비스가 숫자를 주지 않아 글자 수로 어림하고 estimated:true로 표시합니다.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// 실행한 폴더와 관계없이 늘 앱 폴더에 남깁니다.
export const DEFAULT_ROOM_TOKEN_DIR=fileURLToPath(new URL('./기억/토큰/회의실/',import.meta.url));

// 없는 값은 0, 음수나 정수가 아닌 값은 null(믿을 수 없음)입니다.
const count=(value,required=false)=>value===undefined||value===null?(required?null:0):Number.isSafeInteger(value)&&value>=0?value:null;
const tokens=(input,output,cached)=>[input,output,cached].includes(null)?null:{input,output,cached:Math.min(cached,input)};
const sum=(...values)=>values.includes(null)?null:values.reduce((a,b)=>a+b,0);
const objects=text=>typeof text!=='string'?[]:text.split(/\r?\n/).flatMap(line=>{
  if(!line.trimStart().startsWith('{'))return [];
  try{return [JSON.parse(line)];}catch{return [];}
});

// claude -p --output-format json. modelUsage에는 보조 모델이 쓴 양까지 들어 있어 먼저 씁니다.
export function claudeTokens(result){
  const rows=Object.values(result?.modelUsage??{}).filter(row=>row&&typeof row==='object').map(row=>tokens(
    sum(count(row.inputTokens,true),count(row.cacheReadInputTokens),count(row.cacheCreationInputTokens)),
    count(row.outputTokens,true),count(row.cacheReadInputTokens)));
  if(rows.length&&!rows.includes(null))
    return {input:sum(...rows.map(r=>r.input)),output:sum(...rows.map(r=>r.output)),cached:sum(...rows.map(r=>r.cached))};
  const u=result?.usage;
  if(!u||typeof u!=='object')return null;
  return tokens(sum(count(u.input_tokens,true),count(u.cache_read_input_tokens),count(u.cache_creation_input_tokens)),
    count(u.output_tokens,true),count(u.cache_read_input_tokens));
}

// codex exec --json. 재사용은 입력에, 생각은 출력에 이미 들어 있습니다.
export function codexTokens(stdout){
  const rows=objects(stdout).filter(row=>row.type==='turn.completed'&&row.usage&&typeof row.usage==='object')
    .map(({usage:u})=>tokens(count(u.input_tokens,true),count(u.output_tokens,true),count(u.cached_input_tokens)));
  if(!rows.length||rows.includes(null))return null;
  return {input:sum(...rows.map(r=>r.input)),output:sum(...rows.map(r=>r.output)),cached:sum(...rows.map(r=>r.cached))};
}
// --json에서는 오류 문구가 stderr가 아니라 stdout에 나옵니다. 마지막 문구가 실제 실패 원인입니다.
export function codexErrorText(stdout){
  let last='';
  for(const row of objects(stdout)){
    const text=row.type==='error'?row.message:row.type==='turn.failed'?row.error?.message:'';
    if(typeof text==='string'&&text.trim())last=text.trim();
  }
  return last;
}

// agy acp의 session/prompt 응답. 재사용과 생각이 입력·출력에 들어 있는지가 버전마다 달라
// 합계(totalTokens)와 정확히 맞는 조합을 고릅니다. 맞는 것이 없으면 적게 셉니다.
export function acpTokens(usage){
  if(!usage||typeof usage!=='object')return null;
  const i=count(usage.inputTokens,true),o=count(usage.outputTokens,true),read=count(usage.cachedReadTokens),
    write=count(usage.cachedWriteTokens),thought=count(usage.thoughtTokens),total=count(usage.totalTokens);
  if([i,o,read,write,thought,total].includes(null))return null;
  if(total)for(const [r,w,t] of [[0,0,0],[0,0,thought],[read,0,0],[0,write,0],[read,0,thought],[0,write,thought],[read,write,0],[read,write,thought]])
    if(i+r+w+o+t===total)return tokens(i+r+w,o+t,read);
  return tokens(i,o,read);
}

// 회의실의 실행 단계(cloud-agent.mjs)가 끝날 때마다 받는 한 줄입니다. 이 줄이 없어 실제 작업에 쓴 양이 장부에서 빠져 있었습니다(2026-12-30).
// Claude의 modelUsage는 켜 둔 동안의 누적이라, 이어서 물을 때 두 번 세지 않게 이번 차례의 usage만 씁니다.
export function agentTokens(id,row){
  if(!row||typeof row!=='object')return null;
  if(id==='claude')return claudeTokens({usage:row.usage});
  if(id==='gpt')return codexTokens(JSON.stringify(row));
  return id==='gemini'?acpTokens(row.usage):null;
}

// API 키로 부를 때의 응답입니다.
export function apiTokens(id,data){
  const m=data?.usageMetadata;
  if(m&&typeof m==='object'){
    const i=count(m.promptTokenCount,true),o=count(m.candidatesTokenCount),t=count(m.thoughtsTokenCount),total=count(m.totalTokenCount);
    if([i,o,t,total].includes(null))return null;
    return tokens(i,i+o+t===total?o+t:o,count(m.cachedContentTokenCount));
  }
  const u=data?.usage;
  if(!u||typeof u!=='object')return null;
  if(id==='claude')return claudeTokens({usage:u});
  return tokens(count(u.prompt_tokens??u.input_tokens,true),count(u.completion_tokens??u.output_tokens,true),
    count(u.prompt_tokens_details?.cached_tokens??u.input_tokens_details?.cached_tokens));
}

// 저장된 회의 답변 45건을 세어 보니 글자 1개가 토큰 0.49개쯤이었습니다(2026-12-23).
export const estimateTokens=text=>Math.ceil(String(text??'').length*.49);

// 요청 하나 안의 여러 호출(재시도, 판정 확인, 최종 응답자)을 서비스·모델·경로별로 합칩니다.
export function usageCollector(){
  const rows=new Map();
  return {
    add({service,model,route,input,output,cached,estimated=false}={}){
      const row=tokens(count(input,true),count(output,true),count(cached));
      if(!row||row.input+row.output===0)return;
      const key=JSON.stringify([service,model||'',route,estimated]);
      const prior=rows.get(key)??{service:String(service||'알수없음'),model:String(model||''),route:String(route||''),input:0,output:0,cached:0,calls:0,estimated:estimated===true};
      for(const field of ['input','output','cached'])prior[field]+=row[field];
      prior.calls++;
      rows.set(key,prior);
    },
    entries:()=>[...rows.values()].map(row=>({...row}))
  };
}

// 기록에 실패해도 회의는 계속합니다. 여러 요청이 동시에 끝나므로 한 번에 이어 씁니다.
export async function recordRoomTokens(entries,{dir=DEFAULT_ROOM_TOKEN_DIR,now=Date.now()}={}){
  try{
    if(!entries.length)return false;
    const date=new Date(now).toISOString();
    await fs.mkdir(dir,{recursive:true});
    await fs.appendFile(path.join(dir,date.slice(0,10)+'.jsonl'),entries.map(entry=>JSON.stringify({date,...entry})+'\n').join(''),'utf8');
    return true;
  }catch{return false;}
}
