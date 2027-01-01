import {appDataDir} from './app-data.mjs';
import net from 'node:net';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {viewerOperation} from './work-tab-pane.mjs';
const execute=promisify(execFile);
async function identify({proof,pid}){
 if(!/^gemma-client-[0-9a-f-]{36}$/.test(proof) || !Number.isSafeInteger(pid) || pid<1)throw Error('Invalid client');
 const script=String.raw`$ErrorActionPreference='Stop'
 $ProgressPreference='SilentlyContinue'
 [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
 Add-Type -Namespace Gemma -Name PipeOwner -MemberDefinition '[System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError=true)] public static extern bool GetNamedPipeServerProcessId(Microsoft.Win32.SafeHandles.SafePipeHandle h,out uint pid);'
 $p=[IO.Pipes.NamedPipeClientStream]::new('.', $env:GEMMA_PROOF, [IO.Pipes.PipeDirection]::In)
 try{
  $p.Connect(2500)
  [uint32]$peer=0
  if(![Gemma.PipeOwner]::GetNamedPipeServerProcessId($p.SafePipeHandle,[ref]$peer) -or $peer -ne [uint32]$env:GEMMA_PEER){throw 'Owner mismatch'}
  $client=Get-CimInstance Win32_Process -Filter "ProcessId=$peer"
  $parent=Get-CimInstance Win32_Process -Filter "ProcessId=$($client.ParentProcessId)"
  if(!$client -or !$parent){throw 'Process unavailable'}
  if($client.ExecutablePath -ne $env:GEMMA_NODE){throw 'Node path mismatch'}
  if([IO.Path]::GetDirectoryName($parent.ExecutablePath) -ne $env:GEMMA_ROOT){throw 'Gemma parent directory mismatch'}
  if($parent.Name -notmatch '^로컬 Gemma(?:-[^\\/]*)?\.exe$' -or $parent.CreationDate -gt $client.CreationDate){throw 'Unexpected application'}
  if($client.CommandLine -match '(?:^|\s)agent\.mjs\s+--rpc(?:\s|$)'){'agent'}
  elseif($client.CommandLine -match '(?:^|\s)work-tab-client\.mjs\s+--(?:show|hide|pane)(?:\s|$)'){'viewer'}
  else{throw 'Unexpected client'}
 }finally{$p.Dispose()}`;
 const encoded=Buffer.from(script,'utf16le').toString('base64');
 const {stdout}=await execute(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-EncodedCommand',encoded],{windowsHide:true,timeout:20000,env:{...process.env,GEMMA_NODE:process.execPath,GEMMA_PEER:String(pid),GEMMA_PROOF:proof,GEMMA_ROOT:path.dirname(fileURLToPath(import.meta.url))}});
 const role=stdout.trim();if(!['agent','viewer'].includes(role))throw Error('Invalid identity');return role;
}
import {createInterface} from 'node:readline';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import vm from 'node:vm';
const directory=(process.env.GEMMA_WORKTAB_TEST_DIR||appDataDir());
const address='\\\\.\\pipe\\gemma-work-tab-'+randomUUID();
const sockets=new Map();
// 앱 확인(identify)에 실패한 이유를 남깁니다. 예전에는 이유 없이 연결만 끊겨 원인을 알 수 없었습니다.
const note=text=>fs.appendFile(path.join(directory,'work-tab-host.log'),new Date().toISOString()+' '+String(text).replace(/\s+/g,' ').slice(0,600)+'\n').catch(()=>{});
function send(m){
 const b=Buffer.from(JSON.stringify(m)),n=Buffer.alloc(4);n.writeUInt32LE(b.length);process.stdout.write(Buffer.concat([n,b]));
}
// 크롬에서 도는 확장 코드가 이 폴더의 work-tab 파일과 같은지 알립니다. 다르면 확장이 스스로 다시 불러옵니다.
// 버전 번호는 올리는 것을 잊기 쉽고, 크롬을 껐다 켜면 번호만 새것이 되고 코드는 옛것이 남아서(2026-12-26 실제 크롬에서 확인) 파일 내용의 지문을 함께 보냅니다.
// 이 프로그램은 크롬이 켜져 있는 동안 계속 돌기 때문에 30초마다 다시 보고, 연결된 작업이나 패널 요청이 없을 때만 알립니다.
const root=fileURLToPath(new URL('./',import.meta.url));
let seenCode='',toldCode='';
async function extensionCode(){
 const folder=path.join(root,'work-tab'),hash=createHash('sha256');let version='';
 for(const name of ['manifest.json','worker.js','pane.html','pane.js']){
  const text=await fs.readFile(path.join(folder,name),'utf8');
  if(name==='manifest.json')version=String(JSON.parse(text).version||'');
  // 고치는 중이거나 문법이 깨진 파일을 불러오게 하면 확장이 멈추므로 알리지 않습니다.
  if(name.endsWith('.js'))new vm.Script(text,{filename:name});
  hash.update(name+'\0'+text+'\0');
 }
 return version+'+'+hash.digest('hex').slice(0,12);
}
async function tellCode(){
 if(sockets.size)return;
 const code=await extensionCode().catch(()=>''),steady=Boolean(code)&&code===seenCode;seenCode=code;
 // 두 번 이어서 같을 때만(파일을 나눠 쓰는 중이 아닐 때) 알립니다.
 if(steady&&code!==toldCode&&!sockets.size){toldCode=code;send({op:'hostVersion',args:{version:code}});}
}
async function startUpdates(){
 await tellCode();await new Promise(ok=>setTimeout(ok,300));await tellCode();
 setInterval(tellCode,30000);
}
// 지금 크롬에서 실제로 도는 확장 코드를 한 줄로 남깁니다. 고친 확장이 적용됐는지 여기서 봅니다.
const running=version=>fs.writeFile(path.join(root,'작업로그','확장-적용상태.txt'),new Date().toLocaleString('sv-SE')+' '+String(version).slice(0,60)+(version===seenCode?' (최신)':' (옛 코드)')+'\n').catch(()=>{});
const server=net.createServer(s=>{
 const session=randomUUID();sockets.set(session,s);
 let role='',identifying=false;
 createInterface({input:s}).on('line',async line=>{
  try{
   if(line.length>900000)throw Error();
   const {id,op,args}=JSON.parse(line);
   if(!role){
    if(op!=='identify' || identifying)throw Error();
    identifying=true;role=await identify(args);
    if(!s.destroyed)s.write(JSON.stringify({id,value:true})+'\n');
    return;
   }
   if(role==='viewer' && !viewerOperation(op))throw Error();
   send({session,id,op,args});
  }catch(error){if(!role){
    const raw=String(error?.stderr||error?.message||error);
    const reason=raw.match(/Owner mismatch|Process unavailable|Node path mismatch|Gemma parent directory mismatch|Unexpected application|Unexpected client|Invalid client|Invalid identity/)?.[0];
    note('앱 확인 실패: '+(reason||raw.replace(/<[^>]*>/g,' ').slice(-480)));
   }s.destroy();}
 });
 s.on('error',()=>{});s.on('close',()=>{sockets.delete(session);send({session,op:'release'});});
});
await fs.mkdir(directory,{recursive:true});
await new Promise((ok,fail)=>server.once('error',fail).listen(address,ok));
const file=path.join(directory,'work-tab-'+(process.argv.includes('edge')?'edge':'chrome')+'.json');
const tmp=file+'.'+process.pid;await fs.writeFile(tmp,JSON.stringify({address}));await fs.rename(tmp,file);
await startUpdates();
let buf=Buffer.alloc(0);
process.stdin.on('data',d=>{buf=Buffer.concat([buf,d]);while(buf.length>=4){const n=buf.readUInt32LE();if(n>24*1024*1024)process.exit(1);if(buf.length<n+4)return;
 const message=JSON.parse(buf.subarray(4,4+n).toString());buf=buf.subarray(4+n);if(message.op==='running'){void running(message.args?.version);continue;}sockets.get(message.session)?.write(JSON.stringify(message)+'\n');}});
process.stdin.on('end',()=>process.exit(0));process.stdout.on('error',()=>process.exit(0));
