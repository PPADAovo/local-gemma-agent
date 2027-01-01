import {gate,cliEnv,root} from './cli-policy.mjs';
// 설치·로그인은 앱 폴더의 "제미나이-연결.cmd"로 합니다. '제미나이설정.json'에 {"model":"..."}을 넣으면 모델을 고정합니다.
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execModelProcess} from './model-process-lifecycle.mjs';
import {fileURLToPath} from 'node:url';

const CONFIG=fileURLToPath(new URL('./제미나이설정.json',import.meta.url));
async function config(){try{return JSON.parse((await fs.readFile(CONFIG,'utf8')).replace(/^﻿/,''));}catch{return {};}}
export function preferredGeminiModel(ids){
  const models=new Set(Array.isArray(ids)?ids:[]);
  if(![...models].some(id=>/^gemini-[\w.-]+-(minimal|low|medium|high|xhigh)$/.test(id)))return 'gemini-4-carbon-high';
  for(const model of ['gemini-4-carbon','gemini-4-neon','gemini-helium','gemini-4-hydrogen'])
    for(const level of ['xhigh','high','medium','low','minimal'])
      if(models.has(model+'-'+level))return model+'-'+level;
  return '';
}
async function configuredModel(){
  const c=await config();
  if(/^gemini-[\w.-]+$/i.test(c.model))return c.model;
  const {appDataDir}=await import('./app-data.mjs');
  const plans=await fs.readFile(path.join(appDataDir(),'plans.json'),'utf8').then(JSON.parse).catch(()=>null);
  return preferredGeminiModel(plans?.geminiModels);
}
export function findAgy(){
  const dirs=[...(process.env.PATH||'').split(path.delimiter),path.join(process.env.LOCALAPPDATA||'','agy','bin'),path.join(process.env.LOCALAPPDATA||'','Antigravity'),path.join(process.env.LOCALAPPDATA||'','Antigravity','bin'),path.join(os.homedir(),'.gemini','bin'),path.join(os.homedir(),'.local','bin'),path.join(process.env.APPDATA||'','npm')];
  for(const d of dirs)for(const e of process.platform==='win32'?['.exe']:[''])if(d){const f=path.join(d,'agy'+e);try{if(fsSync.statSync(f).isFile())return f;}catch{}}
  return null;
}
export function accountQuota(info){
  const groups=info?.command?.data?.groups;
  const buckets=Array.isArray(groups)?groups.find(g=>g?.name==='Gemini Models')?.buckets:null;
  const left=['weekly','5h'].map(w=>Array.isArray(buckets)?buckets.find(b=>b?.window===w)?.remaining_fraction:undefined);
  if(info?.status!=='SUCCESS'||info?.command?.name!=='usage'||!left.every(x=>Number.isFinite(x)&&x>=0&&x<=1))
    throw Object.assign(Error('Gemini 구독 잔여량 확인 실패 · 요청 보류'),{code:'QUOTA_UNVERIFIED'});
  if(left.includes(0)){
    const empty=buckets.filter(b=>['weekly','5h'].includes(b?.window)&&b.remaining_fraction===0);
    const dates=empty.map(b=>Date.parse(b.reset_time));
    const resetAt=dates.every(t=>t>Date.now())?Math.max(...dates):undefined;
    throw Object.assign(Error('Gemini 구독 한도 소진'),{code:'CLI_LIMIT',resetAt});
  }
  return true;
}
// 방금(3분 안) 확인했고 한도가 넉넉하면 다시 확인하지 않습니다. 요청마다 로그인과 한도를 두 번씩 확인하느라 답이 5초쯤 늦게 시작됐습니다(2026-12-23).
// recent를 켠 곳(로컬 채팅)만 쓰고, 확인이 실패하면 기록을 지워 다음에는 반드시 다시 확인합니다.
const RECENT=path.join(root,'gemini.checked');
async function seenRecently(exe){
  try{const seen=JSON.parse(await fs.readFile(RECENT,'utf8')),age=Date.now()-seen.at;return seen.exe===exe&&age>=0&&age<180000&&seen.left>=0.15;}catch{return false;}
}
async function verify(options={}){
  options.signal?.throwIfAborted();
  const exe=findAgy();
  if(options.recent&&exe&&await seenRecently(exe))return exe;
  if(!exe||/\.(cmd|bat)$/i.test(exe))throw Object.assign(Error('Antigravity CLI(agy.exe) 설치 필요'),{code:'CLI_UNAVAILABLE'});
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'gemma-usage-'));
  try{
    const auth=await execModelProcess(exe,['login','--status'],{cwd,env:cliEnv(),windowsHide:true,timeout:15000,deadline:options.deadline,signal:options.signal});
    if(!/Signed in as .+ \(Google OAuth\)/i.test(auth.stdout+auth.stderr))throw Object.assign(Error('Google OAuth 로그인 필요'),{code:'AUTH_REQUIRED'});
    const {stdout}=await execModelProcess(exe,['usage','--json'],{cwd,env:cliEnv(),windowsHide:true,timeout:25000,deadline:options.deadline,signal:options.signal});
    let info;
    try{info=JSON.parse(stdout)}catch{info=null}
    accountQuota(info);
    const left=Math.min(...info.command.data.groups.find(g=>g?.name==='Gemini Models').buckets.filter(b=>['weekly','5h'].includes(b?.window)).map(b=>b.remaining_fraction));
    await fs.writeFile(RECENT,JSON.stringify({exe,left,at:Date.now()}),'utf8').catch(()=>{});
    return exe;
  }catch(e){
    if(options.signal?.aborted)throw options.signal.reason;
    await fs.rm(RECENT,{force:true}).catch(()=>{});
    throw (await import('./cli-policy.mjs')).statusFailure(e);
  }finally{
    // 방금 끝난 agy.exe가 임시 폴더를 잠깐 잡고 있어도(EBUSY) 답변까지 실패로 만들지 않습니다(2026-12-23).
    await fs.rm(cwd,{force:true,recursive:true,maxRetries:5,retryDelay:200}).catch(()=>{});
  }
}
export async function status(options={}){
  try{await gate.run('gemini',()=>verify(options),options);return {ok:true}}
  catch(e){
    if(options.signal?.aborted)throw options.signal.reason;
    if(e?.name==='AbortError'||['TASK_DEADLINE','ABORT_ERR'].includes(e?.code))throw e;
    return {ok:false,code:e?.code||'CLI_FAILED',message:e?.message||'Gemini 구독 사용량 확인 실패 · 자동 호출 보류'};
  }
}
const cliComplete=(messages,format,options={})=>gate.run('gemini',async()=>{
  const exe=await verify(options).catch(error=>{error.beforeSend=true;throw error;});
  const model=options.roomModel||await configuredModel();
  const {acpComplete}=await import('./gemini-acp.mjs');
  return acpComplete(messages,format,{exe,model,responseTimeoutMs:options.responseTimeoutMs,roomWorkspace:options.roomWorkspace,autoListProject:options.autoListProject===true,roomPacketDir:options.roomPacketDir,roomPolicy:options.roomPolicy,signal:options.signal,deadline:options.deadline,onProgress:options.onProgress,...(options.onUsage?{onUsage:options.onUsage}:{}),...(options.onStep?{onStep:options.onStep,onDetail:options.onDetail}:{})});
},options);
// 작업 하나를 이어서 하는 길(cloud-agent.mjs)이 켤 실행 파일. 구독 로그인과 남은 한도를 먼저 확인합니다.
export async function agentLaunch(options={}){
  const exe=await verify({...options,recent:true}).catch(error=>{error.beforeSend=true;throw error;});
  const {acpTokens}=await import('./room-token-usage.mjs');
  return {command:exe,args:[],env:{...cliEnv(),NO_COLOR:'1',FORCE_COLOR:'0'},model:await configuredModel(),tokens:row=>acpTokens(row?.usage)};
}
// 상태 조회와 실제 답변을 분리합니다. 이미 변경을 시도한 CLI 작업은 웹에 다시 맡기지 않습니다.
export async function complete(messages,format,options={}){
  return answerWithQuota(cliComplete,messages,format,options);
}
export async function checkWebAfterLimit(){
  const number=100+Math.floor(Math.random()*800);
  const limit=async()=>{throw Object.assign(Error('시험용 한도'),{code:'CLI_LIMIT'});};
  const result=await answerWithQuota(limit,[{role:'user',content:number+'에 8을 더한 정수만 답하세요.'}],null,
    {signal:AbortSignal.timeout(110000),singleAttempt:true});
  return String(result).trim()===String(number+8);
}
async function answerWithQuota(ask,messages,format,options){
  try{return await ask(messages,format,options);}
  catch(error){
    options.signal?.throwIfAborted();
    if(error?.code!=='CLI_LIMIT'||options.roomProfile||options.webFallback===false||
       options.roomPolicy&&!options.roomPolicy.readOnly||options.roomWorkspace&&!options.roomPolicy?.readOnly||
       options.deadline&&Date.now()>=options.deadline)throw error;
    options.onWebFallback?.();
    const notice=options.roomPolicy?.report||options.quotaProgress||options.onProgress;
    notice?.('Gemini 구독 한도에 도달해 Gemini 웹으로 이어갑니다.');
    const input=options.roomInspection&&options.roomPolicy?.readOnly?messages:options.roomVision?[...messages,{role:'user',content:'웹에서는 제공된 자료로만 답하세요. 로컬 도구를 실행하거나 파일을 직접 읽을 수 없습니다. 확인하지 못한 사항은 명시하세요. 앞에서 요청한 응답 형식을 유지하세요.'}]:messages;
    try{
      const answer=await manualWeb(input,format,{...options,singleAttempt:true});
      options.signal?.throwIfAborted();
      if(!String(answer??'').trim())throw Error('빈 응답');
      notice?.('Gemini 웹에서 답변을 받았습니다.');
      return answer;
    }catch(cause){
      options.signal?.throwIfAborted();
      if(cause?.googleVerification){
        // Desktop RPC carries exceptions as text. Keep this distinct from a CLI quota reset.
        throw Object.assign(Error('[GEMINI_WEB_VERIFICATION] '+cause.message),{code:'AUTH_REQUIRED',cause});
      }
      if(cause?.code==='TASK_DEADLINE'||cause?.name==='AbortError')throw cause;
      throw Object.assign(Error('Gemini 구독 한도 소진 · 웹 연결 실패 · '+String(cause.message||cause).slice(0,180)),{code:'CLI_LIMIT',resetAt:error.resetAt,cause});
    }
  }
}
export async function manualWeb(messages,format,options={}){
  const {webComplete}=await import('./gemini-web.mjs');
  const {judgeTier}=await import('./gemini-quota.mjs');
  return webComplete(messages,format,{...options,tier:judgeTier(format)});
}
