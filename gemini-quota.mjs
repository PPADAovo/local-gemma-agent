// Gemini 구독(Antigravity CLI)의 모델별 사용 한도를 기억해, 한도가 찬 모델은 풀릴 때까지 건너뜁니다.
// 기본 모델이 한도에 걸려도(예: "Individual quota reached ... Resets in 147h22m") 다른 모델로 바로 이어서 일합니다.
// 기록 파일에는 모델 이름과 풀리는 시각만 남깁니다(요청·응답 내용은 남기지 않음).
import {appDataDir} from './app-data.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// 앞에서부터 씁니다. ''는 CLI의 기본 모델입니다. 제미나이설정.json의 model이 있으면 그것을 맨 앞에 둡니다.
export const MODEL_CHAIN=['','gemini-3.8-flash-medium','gemini-3.8-flash-low'];
const file=()=>path.join(appDataDir(),'gemini-quota.json');
const read=()=>{try{return JSON.parse(fs.readFileSync(file(),'utf8'));}catch{return {};}};

export const isQuotaError=message=>/quota reached|quota exceeded|resource.?exhausted|upgrade your subscription|사용 한도/i.test(String(message||''));

// "Resets in 147h22m51s" → 풀리는 시각(ms). 시간을 못 읽으면 1시간 뒤로 봅니다.
export function resetAt(message,now=Date.now()){
  const m=String(message||'').match(/resets? in\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+)\s*s)?/i);
  const ms=m&&(m[1]||m[2]||m[3])?((Number(m[1]||0)*60+Number(m[2]||0))*60+Number(m[3]||0))*1000:3600e3;
  return now+ms;
}
export function markExhausted(model,message,now=Date.now(),known=knownModels()){
  const data=read();const until=resetAt(message,now);data[model||'default']=until;
  // "Individual quota reached"는 계정 전체 한도라 모든 Gemini 모델이 같은 시각까지 막힙니다(2026-12-10 실제 확인: 15개 모두 같은 96시간).
  // 그래서 한 번 확인되면 나머지 모델도 그 시각까지 막힌 것으로 기록해, 하나씩 다시 시도하지 않습니다.
  if(/individual quota/i.test(String(message||'')))for(const m of ['',...MODEL_CHAIN,...(Array.isArray(known)?known:[]).filter(id=>/^gemini-/i.test(id))])data[m||'default']=Math.max(data[m||'default']||0,until);
  try{fs.mkdirSync(path.dirname(file()),{recursive:true});fs.writeFileSync(file(),JSON.stringify(data));}catch{}
}
// 한도가 찼을 때 넘어갈 모델을 이 계정의 실제 목록(plans.json의 geminiModels, plan-tiers.mjs가 `agy models`에서 읽음)에서 고릅니다(2026-12-03).
// 2026-12-10: 예전에는 Hydrogen·Flash 두 개만 시도해서, 다른 모델(실험에서 gemini-4-neon-low, gemini-4-carbon-medium)은 아직 답하는데도
// "모든 모델이 한도"라며 멈췄습니다. 이제 계정 목록의 모든 모델을 가벼운 것부터 차례로 시도합니다(한도 걸린 모델은 풀릴 때까지 기억해 건너뜀).
export function fallbackModels(ids){
  // 2026-12-10 사용자 요청("왜 클로드로 넘어가"): Gemini 구독은 Gemini 모델만 씁니다. agy 목록에 있는 Claude·GPT 모델로는 넘어가지 않습니다.
  const list=(Array.isArray(ids)?ids:[]).map(String).filter(id=>/^[\w.-]+$/.test(id)&&/^gemini-/i.test(id));
  const family=id=>{const l=id.toLowerCase();return /orchestrator/.test(l)?4:/^gemini/.test(l)?(/hydrogen/.test(l)?0:/flash/.test(l)?1:/carbon/.test(l)?2:3):/sonnet/.test(l)?5:6;};
  const effort=id=>{const l=id.toLowerCase();return /-medium$/.test(l)?0:/-low$/.test(l)?1:/-xhigh$/.test(l)?3:/-high$/.test(l)?2:1;};
  return list.map((id,i)=>({id,i})).sort((a,b)=>family(a.id)-family(b.id)||effort(a.id)-effort(b.id)||a.i-b.i).map(x=>x.id);
}
export const knownModels=()=>{try{return JSON.parse(fs.readFileSync(path.join(appDataDir(),'plans.json'),'utf8')).geminiModels;}catch{return [];}};
// 지금 쓸 수 있는 모델 순서
export function usableModels(preferred='',now=Date.now(),known=knownModels()){
  const data=read();
  const extra=fallbackModels(known);
  // 계정의 실제 목록을 읽었으면 그 안에 없는 예전 고정 이름은 빼서, 없는 모델을 부르다 실패하지 않게 합니다.
  const legacy=Array.isArray(known)&&known.length?MODEL_CHAIN.filter(m=>m===''||known.includes(m)):MODEL_CHAIN;
  const chain=[...new Set([preferred,'',...extra,...legacy].filter(m=>m!==undefined))];
  // 2026-12-10 사용자 요청("한도 찬 게 확인됐는데 왜 자꾸 시도해, 시간까지 시도 안 하게"): 모두 막혔으면 빈 목록 → 풀리는 시각까지 agy를 부르지 않습니다.
  return chain.filter(m=>!(data[m||'default']>now));
}
export function quotaNote(now=Date.now()){
  const data=read();
  const entries=Object.entries(data).filter(([,until])=>until>now);
  const hours=[...new Set(entries.map(([,until])=>Math.ceil((until-now)/3600e3)))];
  // 계정 전체 한도로 여러 모델이 같은 시각에 풀리면 한 줄로 줄입니다.
  if(entries.length>3&&hours.length===1){const at=new Date(Math.max(...entries.map(([,u])=>u)));return 'Gemini 모델 전체 '+hours[0]+'시간 뒤('+(at.getMonth()+1)+'/'+at.getDate()+' '+String(at.getHours()).padStart(2,'0')+':'+String(at.getMinutes()).padStart(2,'0')+') 풀림';}
  return entries.map(([model,until])=>(model==='default'?'기본 모델':model)+' '+Math.ceil((until-now)/3600e3)+'시간 뒤 풀림').join(', ');
}

// 2026-12-10 사용자 요청("판단은 빠른 모델 쓰고 중요한 것만 높은 모델"): 무엇을 묻는지(답 형식)로 무게를 나눕니다.
// 중요(heavy): 사용자에게 보일 최종 답(형식 없음·answer 칸), 막힌 단계 다시 판단(decision), 코드 수정·원인 분석(edits·cause).
// 그 밖의 판단(요청 이해·다음 행동 고르기·결과 확인·기억 고르기)은 빠른(fast) 모델로 보냅니다.
export function judgeTier(format){
  if(!format)return 'heavy';
  const keys=Object.keys(format?.properties||{});
  return keys.some(k=>['answer','decision','edits','cause','advice'].includes(k))?'heavy':'fast';
}
// 빠른 모델: 제미나이설정.json의 fastModel → 계정 목록에서 Hydrogen(낮음) → Flash 순으로 고릅니다. 없으면 ''(기본 모델).
export function fastModel(config={},known=knownModels()){
  if(typeof config.fastModel==='string'&&/^[\w.-]+$/.test(config.fastModel))return config.fastModel;
  const list=(Array.isArray(known)?known:[]).filter(id=>/^gemini-/i.test(id));
  for(const re of [/hydrogen.*-low$/i,/hydrogen.*-medium$/i,/hydrogen/i,/flash.*-low$/i,/flash/i]){const hit=list.find(id=>re.test(id));if(hit)return hit;}
  return '';
}
