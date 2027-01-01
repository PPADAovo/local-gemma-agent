import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {executable} from './codex-account.mjs';
import {cliEnv,roomProfileEnv,gate} from './cli-policy.mjs';

import {findAgy} from './gemini-account.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

// A background usage refresh can outlive the WPF reader during an update.
process.stdout.on('error',error=>{if(error.code!=='EPIPE')throw error;});

const started=Date.now();
function usage(provider,rows){
  for(const [minutes,left,reset] of rows)report(provider,minutes,left,reset);
  const id=['gemini','claude','gpt'][provider];
  const until=gate.reconcile(id,rows,profile,started);
  if(until!==null)console.log(['capacity',provider,until,started].join(' '));
}
function report(provider,minutes,left,reset){
  if(!(mode==='api'?[1,2]:[10080,300]).includes(minutes)||!Number.isFinite(left)||left<0||left>100)return;
  if(Number.isFinite(reset)&&reset<=Date.now())return;
  console.log([provider,minutes,left>0?Math.max(1,Math.round(left*100)):0,Number.isFinite(reset)?reset:0].join(' '));
}
async function gemini(){
  const {stdout}=await promisify(execFile)(findAgy(),['usage','--json'],{env:cliEnv(),windowsHide:true,timeout:15000});
  const info=JSON.parse(stdout);
  if(info.status!=='SUCCESS'||info.command?.name!=='usage')return;
  const buckets=info.command.data.groups.find(g=>g.name==='Gemini Models').buckets;
  usage(0,buckets.filter(b=>['weekly','5h'].includes(b.window)).map(b=>[
    b.window==='weekly'?10080:300,Number.isFinite(b.remaining_fraction)?100*b.remaining_fraction:NaN,Date.parse(b.reset_time)]));
}
async function claude(env=cliEnv()){
  const exe=process.env.APPDATA+'/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe';
  const {stdout}=await promisify(execFile)(exe,['-p','/usage','--no-session-persistence','--tools','','--strict-mcp-config','--output-format','json'],{env,windowsHide:true,timeout:45000});
  const result=JSON.parse(stdout);
  if(result.is_error||result.total_cost_usd!==0)return;
  const {parseClaude}=await import('./room-quota.mjs');
  usage(1,parseClaude(result.result));
}
let mode=process.argv[2],usageEnv=cliEnv();
const profile=mode==='profile'?process.argv[3]:undefined;
if(mode==='profile'){
  const ref=process.argv[3],name=ref?.startsWith('t')?'ChatGPT':'Claude';
  try{
    const {verifyRoomProfile}=await import('./room-onboarding.mjs');
    await verifyRoomProfile(name,ref);
    usageEnv=roomProfileEnv(name==='ChatGPT'?'gpt':'claude',ref);
    if(name==='Claude')await claude(usageEnv);
    else mode='codex';
  }catch{process.exitCode=1;}
}
if(mode==='gemini'){
  // A parked room needs only the subscription meter, never a model prompt.
  await gemini().catch(()=>{process.exitCode=1;});
}else if(mode==='api'){
  const {monthlyUsage}=await import('./room-api-usage.mjs');
  for(const [i,values] of (await monthlyUsage()).entries())
    values.forEach((value,k)=>console.log([i,k+1,0,value<0?'unknown':value].join(' ')));
}else if(mode==='cli'||mode==='codex'){
if(mode==='cli')claude().catch(()=>{});
if(mode==='cli')gemini().catch(()=>{});
const child=spawn(await executable(),['app-server'],{windowsHide:true,env:usageEnv,stdio:['pipe','pipe','ignore']});
const timer=setTimeout(()=>child.kill(),10000);
child.on('error',()=>clearTimeout(timer));
child.stdin.on('error',()=>{});
child.on('exit',()=>clearTimeout(timer));
const send=(method,params,id)=>child.stdin.write(JSON.stringify({method,params,id})+'\n');
send('initialize',{clientInfo:{name:'gemma_room',version:'1.0'}},1);
createInterface({input:child.stdout}).on('line',line=>{
  let msg;
  try{msg=JSON.parse(line)}catch{return}
  if(msg.id===1){
    send('initialized');
    send('account/rateLimits/read',{},2);
  }
  if(msg.id===2){
    const limits=msg.result?.rateLimits;
    const rows=[];
    for(const w of [limits?.primary,limits?.secondary]){
      if(Number.isFinite(w?.usedPercent))
        rows.push([w.windowDurationMins,100-w.usedPercent,Number.isFinite(w.resetsAt)?w.resetsAt*1000:NaN]);
    }
    if(limits?.primary&&!limits.secondary&&limits.primary.windowDurationMins===10080&&/^pro(?:[_ -]?(100|200|500))?$/i.test(limits.planType)){
      console.log("2 300 -5 0");
      rows.push([300,-5,0]);
    }
    try{usage(2,rows)}catch{process.exitCode=1}
    child.kill();
  }
});
}

