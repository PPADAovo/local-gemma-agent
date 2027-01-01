import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {cliEnv,roomProfileEnv} from './cli-policy.mjs';

const tables=JSON.parse(await fs.readFile(new URL('./room-models.json',import.meta.url),'utf8'));
const levels=['none','minimal','low','medium','high','xhigh','max','ultra','persistent'];
const format=list=>levels.filter(x=>list.includes(x)).join(' ');
const valid=id=>typeof id==='string'&&/^[a-z0-9][a-z0-9.-]{0,80}$/.test(id);
const options={windowsHide:true,cwd:os.tmpdir(),timeout:20000,env:cliEnv()};
export const knownApiModel=(name,id)=>Object.hasOwn(tables.api[name],id);

export function agyModels(text){
 const result={};
 for(const line of text.split(/\r?\n/)){
  const m=line.trim().match(/^(gemini-[a-z0-9.-]+)-(minimal|low|medium|high|xhigh)(?:\s|$)/);
  if(m&&valid(m[1]))result[m[1]]=format([...(result[m[1]]||'').split(' '),m[2]]);
 }
 return result;
}
export function codexModels(rows){
 return Object.fromEntries(rows.filter(r=>valid(r.slug)&&r.visibility==='list'&&Array.isArray(r.supported_reasoning_levels))
  .map(r=>[r.slug,format(r.supported_reasoning_levels.map(l=>l.effort))]));
}
async function codexList(profile,defaults){
 const {executable}=await import('./codex-account.mjs');
 const {stdout}=await promisify(execFile)(await executable(),['debug','models'],{...options,env:roomProfileEnv('gpt',profile),timeout:6500,maxBuffer:8*1024*1024});
 const rows=JSON.parse(stdout).models;
 if(defaults)for(const r of rows)if(valid(r.slug)&&levels.includes(r.default_reasoning_level))defaults[r.slug]=r.default_reasoning_level;
 return codexModels(rows);
}
export function claudeModels(rows){
 return Object.fromEntries(rows.filter(r=>valid(r.value)&&r.value!=='default'&&/^(?:opus|sonnet|haiku|fable|claude-)/.test(r.value))
  .map(r=>[r.value,format(r.supportedEffortLevels||[])]));
}
// The SDK initialize message requests metadata only. Never submit a user turn.
async function claudeList(profile){
 const exe=path.join(process.env.APPDATA||'','npm','node_modules','@anthropic-ai','claude-code','bin','claude.exe');
 const child=spawn(exe,['-p','--no-session-persistence','--tools','','--strict-mcp-config','--input-format','stream-json','--output-format','stream-json','--verbose'],{...options,env:roomProfileEnv('claude',profile)});
 child.stderr.resume();
 child.stdin.on('error',()=>{});
 return new Promise((resolve,reject)=>{
  child.once('error',reject);
  child.once('exit',()=>reject(Error('no catalog')));
  const stream=createInterface({input:child.stdout});
  stream.on('line',line=>{
   try{
    const r=JSON.parse(line);
    if(r.type!=='control_response'||r.response?.request_id!=='room-models')return;
    resolve(claudeModels(r.response.response.models));
    stream.close();child.stdin.end();child.kill();
   }catch{}
  });
  child.stdin.write(JSON.stringify({type:'control_request',request_id:'room-models',request:{subtype:'initialize'}})+'\n');
 });
}
async function geminiList(){
 const {findAgy}=await import('./gemini-account.mjs');
 return agyModels((await promisify(execFile)(findAgy(),['models'],options)).stdout);
}
// Discover only the selected subscription. Only model names and effort metadata leave this process.
export async function peerCatalog({name,profile,model}){
 const defaults={},result={defaults};
 if(name==='Gemini'&&!profile)return {...result,models:await geminiList()};
 if(!['ChatGPT','Claude'].includes(name))throw Error('검토 계정을 확인하세요.');
 const gpt=name==='ChatGPT',env=roomProfileEnv(gpt?'gpt':'claude',profile||undefined);
 result.models=gpt?await codexList(profile||undefined,defaults):await claudeList(profile||undefined);
 if(gpt){
  const file=path.join(env.CODEX_HOME||path.join(os.homedir(),'.codex'),'config.toml');
  const config=(await fs.readFile(file,'utf8').catch(()=>'')).split(/^\s*\[/m)[0];
  const setting=config.match(/^\s*model_reasoning_effort\s*=\s*["']([a-z]+)["']/m)?.[1];
  const current=model||config.match(/^\s*model\s*=\s*["']([a-z0-9.-]+)["']/m)?.[1];
  result.current=setting||defaults[current];
 }else{
  const file=path.join(env.CLAUDE_CONFIG_DIR||path.join(os.homedir(),'.claude'),'settings.json');
  result.current=await fs.readFile(file,'utf8').then(s=>JSON.parse(s)?.effortLevel).catch(()=>undefined);
 }
 if(!levels.includes(result.current))delete result.current;
 return result;
}
if(process.argv[1]===fileURLToPath(import.meta.url)&&process.argv[2]==='peer'){
 try{
  let input='';
  for await(const chunk of process.stdin)input+=chunk;
  console.log(JSON.stringify(await peerCatalog(JSON.parse(input))));
 }catch{console.log('{}');}
}
export async function validateEffort(mode,name,id,effort,discover=true,profile){
 if(!effort)return;
 // Leaving --model unset lets the signed-in CLI resolve the account model.
 if(mode==='cli'&&!id&&['Claude','ChatGPT'].includes(name)&&['low','medium','high','xhigh','max'].includes(effort))return;
 let allowed=tables[mode]?.[name]?.[id];
 if(mode==='cli'&&name==='ChatGPT'&&discover){
  const actual=await codexList(profile).catch(()=>({}));
  allowed=actual[id]??allowed;
 }
 if(mode==='cli'&&allowed===undefined){
  if(discover&&name==='Claude'&&id?.startsWith('claude-'))allowed=(await claudeList(profile).catch(()=>({})))[id];
  if(discover&&name==='Gemini'&&id?.startsWith('gemini-'))allowed=(await geminiList().catch(()=>({})))[id];
  if(name==='ChatGPT'&&id==='gpt-5')allowed=tables.api.ChatGPT[id];
 }
 if(!levels.includes(effort)||!allowed?.split(' ').includes(effort))
  throw Object.assign(Error(name+' · '+id+'에서 지원하지 않는 생각 수준입니다. 모델 설정을 확인하세요.'),{code:'MODEL_UNAVAILABLE'});
}
const apiProviders={Gemini:'gemini',Claude:'claude',ChatGPT:'gpt'};
async function apiList(name,cfg){
 const key=cfg[apiProviders[name]].key;
 if(!key)return {status:'API 키 없음'};
 const [url,headers]={
  Gemini:['https://generativelanguage.googleapis.com/v1beta/models?pageSize=500',{'x-goog-api-key':key}],
  Claude:['https://api.anthropic.com/v1/models?limit=100',{'x-api-key':key,'anthropic-version':'2023-06-01'}],
  ChatGPT:['https://api.openai.com/v1/models',{authorization:'Bearer '+key}]
 }[name];
 const r=await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(6500)});
 if(!r.ok)return {status:r.status===401?'키 인증 실패 (401)':'목록 조회 실패 ('+r.status+')'};
 const data=await r.json();
 const ids=new Set(name==='Gemini'?data.models.filter(m=>m.supportedGenerationMethods?.includes('generateContent')).map(m=>m.name.replace(/^models\//,'')):data.data.map(m=>m.id));
 const models=Object.fromEntries(Object.entries(tables.api[name]).filter(([id])=>ids.has(id)));
 return {models,status:Object.keys(models).length?'API 목록 확인':'지원 모델 없음'};
}
export async function catalog(mode,notify=()=>{}){
 const cfg=mode==='api'?await (await import('./cloud-brain.mjs')).loadConfig():null;
 const sources={Gemini:geminiList,Claude:claudeList,ChatGPT:codexList};
 const result={};
 await Promise.all(Object.keys(sources).map(async name=>{
  let data={status:'목록 확인 실패'};
  try{
   if(cfg)data=await apiList(name,cfg);
   else{
   const models=await sources[name]();
   if(Object.keys(models).length)data={models,status:name==='ChatGPT'?'Codex 모델 목록':'CLI 목록 확인'};
   }
  }catch{}
  result[name]=data;notify({name,...data});
 }));
 return result;
}
if(process.argv[1]===fileURLToPath(import.meta.url)&&['api','cli'].includes(process.argv[2]))
 await catalog(process.argv[2],row=>console.log(JSON.stringify(row)));
