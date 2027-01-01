import {cliEnv,root,profileDir,roomProfileEnv} from './cli-policy.mjs';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {findAgy} from './gemini-account.mjs';
import {executable,status} from './codex-account.mjs';
import {accountStatus} from './claude-account.mjs';
import {loadConfig} from './cloud-brain.mjs';

import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';

const provider=name=>({ChatGPT:'gpt',Claude:'claude',Gemini:'gemini'})[name];
const digest=email=>createHash('sha256').update(email.toLowerCase().trim()).digest('hex');
const mask=email=>email.replace(/^([^@]{1,2})[^@]*@/,'$1•••@');
const launcher=path.join(process.env.APPDATA||'','npm','node_modules','@anthropic-ai','claude-code','cli-wrapper.cjs');
const prefix=id=>id==='gpt'?'t':'c';
async function codexMail(env){
  const exe=await executable();
  return new Promise(resolve=>{
    const child=spawn(exe,['app-server'],{env,cwd:os.tmpdir(),windowsHide:true,stdio:['pipe','pipe','ignore']});
    const timer=setTimeout(()=>finish(''),15000);
    function finish(value){clearTimeout(timer);if(child.exitCode==null&&!child.killed)child.kill();resolve(value);}
    child.once('error',()=>finish(''));child.once('exit',()=>{clearTimeout(timer);resolve('');});
    child.stdin.on('error',()=>finish(''));
    const send=(method,params,id)=>child.stdin.write(JSON.stringify({method,params,id})+'\n');
    send('initialize',{clientInfo:{name:'gemma_room',version:'1.0'}},1);
    createInterface({input:child.stdout}).on('line',line=>{
      let m;try{m=JSON.parse(line);}catch{return;}
      if(m.id===1){send('initialized');send('account/read',{refreshToken:false},2);}
      if(m.id===2){
        const a=m.result?.account;
        finish(a?.type==='chatgpt'?a.email:'');
      }
    });
  });
}
async function accountMail(id,env){
  const opts={env,cwd:os.tmpdir(),windowsHide:true,timeout:22000};
  try{
    let email;
    if(id==='gpt')email=await codexMail(env);
    else if(id==='claude'){
      const {stdout}=await promisify(execFile)(process.execPath,[launcher,'auth','status','--json'],opts);
      const a=JSON.parse(stdout);
      if(a.loggedIn&&a.authMethod==='claude.ai')email=a.email;
    }else if(id==='gemini'){
      const {stdout}=await promisify(execFile)(findAgy(),['login','--status'],opts);
      email=stdout.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i)?.[0];
    }
    return typeof email==='string'&&/^[^\s@]+@[^\s@]+$/.test(email)?email.toLowerCase():'';
  }catch{return '';}
}
export async function primaryAccount(name){
  const email=await accountMail(provider(name),cliEnv());
  return email?{primary:mask(email),primaryId:digest(email)}:{};
}
// Return only masked labels for the setup screen. A provider missing authorization stays unlinked.
export async function connectedRoomServices(lookup=primaryAccount){
  return Object.fromEntries(await Promise.all(['Gemini','Claude','ChatGPT'].map(async name=>{
    const info=await lookup(name);
    return [name,info.primary||''];
  })));
}
export async function verifyRoomProfile(name,ref,read=accountMail){
  const id=provider(name),env=roomProfileEnv(id,ref);
  const email=await read(id,env);
  if(!email||!ref||digest(email)!==ref.slice(34))throw Object.assign(Error('선택한 CLI 계정의 로그인을 확인할 수 없습니다. ＋에서 계정을 다시 확인하세요.'),{code:'AUTH_REQUIRED',beforeSend:true});
}
export async function roomAccounts(name){
  const id=provider(name);
  if(!['gpt','claude'].includes(id))return {error:'서비스를 확인하세요.'};
  const dirs=await fs.readdir(path.join(root,'profiles'),{withFileTypes:true}).catch(()=>[]);
  const slots=dirs.filter(d=>d.isDirectory()&&d.name.startsWith(id+'-')).map(d=>d.name.slice(id.length+1)).filter(v=>/^[a-f0-9]{32}$/.test(v));
  const primary=primaryAccount(name);
  const rows=[];
  for(let i=0;i<slots.length;i+=3){
    rows.push(...await Promise.all(slots.slice(i,i+3).map(async slot=>{
      const base=prefix(id)+slot+'.';
      const email=await accountMail(id,roomProfileEnv(id,base+'0'.repeat(64)));
      return email?{id:base+digest(email),label:mask(email)}:null;
    })));
  }
  const info=await primary;
  const seen=new Set([info.primaryId]);
  const accounts=rows.filter(a=>{
    if(!a||seen.has(a.id.slice(34)))return false;
    seen.add(a.id.slice(34));return true;
  });
  return {...info,accounts,duplicate:!!info.primaryId&&rows.some(a=>a?.id.slice(34)===info.primaryId)};
}

// The command owns OAuth and the callback. The desktop only opens the official
// URL in a separate browser session. Nothing from the command is logged.
export function loginLink(id,value){
  const invalid=()=>Error('공식 로그인 주소를 확인하지 못했습니다. 다시 시도하세요.');
  if(typeof value!=='string'||value.length>8192||/[\s"\\<>]/.test(value))throw invalid();
  let url,redirect;
  try{url=new URL(value);redirect=new URL(url.searchParams.get('redirect_uri'));}catch{throw invalid();}
  const target=url.origin+url.pathname;
  const allowed=id==='gpt'?['https://auth.openai.com/oauth/authorize','https://chatgpt.com/oauth/authorize']:
    id==='claude'?['https://claude.com/cai/oauth/authorize','https://claude.ai/oauth/authorize']:[];
  if(!allowed.includes(target)||url.username||url.password||!url.searchParams.get('state')||
     url.searchParams.getAll('redirect_uri').length!==1||redirect.protocol!=='http:'||
     !['127.0.0.1','localhost','[::1]'].includes(redirect.hostname)||!redirect.port||redirect.username||redirect.password)throw invalid();
  return value;
}
export function profileResult(id,slot,email,info){
  if(!email)return {error:'로그인 결과를 확인하지 못했습니다. 계정 확인을 눌러 다시 조회하세요.'};
  if(info.primaryId===digest(email))return {error:'기본 계정으로 로그인했습니다. 다른 이메일을 선택해 주세요.'};
  return {id:prefix(id)+slot+'.'+digest(email)};
}
export function codexLogin(exe,env,open,launch=spawn){
  return new Promise((resolve,reject)=>{
    const child=launch(exe,['app-server'],{env,cwd:os.tmpdir(),windowsHide:true,stdio:['pipe','pipe','ignore']});
    const lines=createInterface({input:child.stdout});
    let done=false,loginId;
    const finish=ok=>{
      if(done)return;
      done=true;lines.close();child.stdin.end();
      if(child.exitCode==null&&!child.killed)child.kill();
      if(ok)resolve();else reject(Error('ChatGPT 로그인에 실패했습니다. 열려 있는 다른 Codex 로그인을 마친 뒤 다시 시도하세요.'));
    };
    child.once('error',()=>finish(false));child.once('exit',()=>finish(false));
    child.stdin.on('error',()=>finish(false));
    const send=(method,params,id)=>child.stdin.write(JSON.stringify({method,params,id})+'\n');
    lines.on('line',line=>{
      if(done)return;
      let m;try{m=JSON.parse(line);}catch{return;}
      if(m.id===1){
        if(m.error)return finish(false);
        send('initialized');send('account/login/start',{type:'chatgpt'},2);
      }else if(m.id===2&&!loginId){
        if(m.error||!m.result?.loginId)return finish(false);
        loginId=m.result.loginId;
        try{open(loginLink('gpt',m.result.authUrl));}catch{return finish(false);}
      }else if(loginId&&m.method==='account/login/completed'&&m.params?.loginId===loginId)finish(m.params.success===true);
    });
    send('initialize',{clientInfo:{name:'gemma_room',version:'1.0'}},1);
  });
}
async function claudeLogin(env,open){
  const {createServer}=await import('node:net');
  const helper=env.PPADA_SIGNIN_HELPER;
  if(!helper||!path.isAbsolute(helper))throw Error('로그인 연결 프로그램을 확인하세요.');
  const key=randomUUID().replaceAll('-','');
  const endpoint='\\\\.\\pipe\\GemmaRoomOAuth-'+key;
  // Claude's BROWSER command receives the local callback URL. The link printed
  // in the terminal instead requires a manual one-time code. Never capture it.
  let opened=false;
  const server=createServer(socket=>{
    let line='';
    socket.on('error',()=>{});
    socket.setEncoding('utf8');
    socket.on('data',chunk=>{
      line+=chunk;
      if(line.length>8192||opened)return socket.destroy();
      if(!line.includes('\n'))return;
      try{open(loginLink('claude',line.split('\n')[0]));opened=true;}catch{}
      socket.end();
    });
  });
  try{
    await new Promise((ok,fail)=>{server.once('error',fail);server.listen(endpoint,ok);});
    await new Promise((ok,fail)=>{
      const child=spawn(process.execPath,[launcher,'auth','login','--claudeai'],{
        env:{...env,BROWSER:helper,PPADA_CLAUDE_BROWSER:key},cwd:os.tmpdir(),windowsHide:true,stdio:['pipe','pipe','ignore']});
      let output='';
      const failed=()=>fail(Error('Claude 로그인에 실패했습니다. Claude Code 설치와 브라우저를 확인하세요.'));
      child.on('error',failed);child.on('close',code=>code===0?ok():failed());
      child.stdout.on('data',chunk=>{
        output=(output+chunk.toString()).slice(-2000);
        if(!opened&&/Paste code here/i.test(output)){
          setTimeout(async()=>{
            if(!opened&&child.exitCode===null){
              const {stopModelProcess}=await import('./model-process-lifecycle.mjs');
              await stopModelProcess(child);failed();
            }
          },5000).unref();
        }
      });
    });
  }finally{server.close();}
}
async function addProfile(id,notify){
  const name=id==='gpt'?'ChatGPT':'Claude';
  const slot=randomUUID().replaceAll('-','');
  const dir=profileDir(id,slot);
  await fs.mkdir(path.dirname(dir),{recursive:true});
  await fs.mkdir(dir,{mode:0o700});
  const env=roomProfileEnv(id,prefix(id)+slot+'.'+'0'.repeat(64));
  if(await accountMail(id,env))return {error:'새 계정을 위한 독립 로그인 환경을 확인하지 못했습니다.'};
  const open=url=>notify({url});
  if(id==='gpt')await codexLogin(await executable(),env,open);
  else await claudeLogin(env,open);
  let email='';
  for(let attempt=0;attempt<4&&!email;attempt++){
    if(attempt)await new Promise(resolve=>setTimeout(resolve,700));
    email=await accountMail(id,env);
  }
  return profileResult(id,slot,email,await primaryAccount(name));
}


if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
const [action,...ids]=process.argv.slice(2);
const allowed=['gemini','claude','gpt'];
if(!ids.length||ids.some(id=>!allowed.includes(id)))process.exit(2);
const env=cliEnv();
function run(file,args,probe=false){
  return new Promise(resolve=>{
    if(!file)return resolve(false);
    const p=spawn(file,args,{env,windowsHide:probe,stdio:probe?['ignore','pipe','ignore']:'inherit',timeout:probe?15000:0});
    let signed=false,buffer='';
    p.stdout?.on('data',chunk=>{buffer+=chunk;signed=/Signed in as .+ \(Google OAuth\)/i.test(buffer)});
    p.on('error',()=>resolve(false));
    p.on('close',code=>resolve(code===0&&(!probe||signed)));
  });
}
if(action==='profile-connect'&&process.env.PPADA_SIGNIN_HELPER&&['gpt','claude'].includes(ids[0])){
  const notify=data=>process.stdout.write(JSON.stringify(data)+'\n');
  try{const result=await addProfile(ids[0],notify);notify(result);if(result.error)process.exitCode=1;}
  catch{process.exitCode=1;notify({error:ids[0]==='gpt'?'ChatGPT 로그인 창을 확인하세요. 다른 Codex 로그인과 동시에 실행할 수 없습니다.':'Claude 로그인을 마치지 못했습니다. 로그인 창을 다시 열어 주세요.'});}
}else if(action==='profile-login'&&['gpt','claude'].includes(ids[0])){
  const id=ids[0],slot=randomUUID().replaceAll('-','');
  const dir=profileDir(id,slot);
  await fs.mkdir(path.dirname(dir),{recursive:true});
  await fs.mkdir(dir,{mode:0o700});
  const isolated=roomProfileEnv(id,prefix(id)+slot+'.'+'0'.repeat(64));
  if(await accountMail(id,isolated))throw Error('빈 로그인 프로필을 만들지 못했습니다.');
  for(const k of Object.keys(env))delete env[k];
  Object.assign(env,isolated);
  const ok=id==='gpt'?await run(await executable(),['login']):await run(process.execPath,[launcher,'auth','login','--claudeai']);
  // An OAuth callback can finish after the login command exits.
  let verified=false;
  if(ok)for(let attempt=0;attempt<3&&!verified;attempt++){
    if(attempt)await new Promise(resolve=>setTimeout(resolve,700));
    verified=!!await accountMail(id,isolated);
  }
  process.exitCode=verified?0:1;
}else if(action==='login'){
  const id=ids[0];
  const ok=id==='gemini'?await run(findAgy(),['login']):
    id==='gpt'?await run(await executable(),['login']):
    await run(process.execPath,[path.join(process.env.APPDATA,'npm','node_modules','@anthropic-ai','claude-code','cli-wrapper.cjs'),'auth','login','--claudeai']);
  process.exitCode=ok?0:1;
}else if(action==='api'||action==='cli'){
  const cfg=action==='api'?await loadConfig():null;
  const ready=await Promise.all(ids.map(async id=>{
    try{
      const ok=cfg?!!cfg[id]?.key?.trim():id==='gemini'?await run(findAgy(),['login','--status'],true):
        id==='claude'?await accountStatus():(await status()).ok;
      return ok?id:'';
    }catch{return ''}
  }));
  console.log(ready.filter(Boolean).join(','));
}else process.exitCode=2;
}
