import {appDataDir} from './app-data.mjs';
import net from 'node:net';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {paneCommand,requirePaneDescriptor} from './work-tab-pane.mjs';
// 마지막 연결 시도가 어느 단계에서 막혔는지: ''(연결됨) · 'no-file'(확장이 한 번도 붙지 않음) · 'no-host'(연결 프로그램이 꺼져 있음) · 'identity'(앱 확인 실패)
let failure='';
export const workTabFailure=()=>failure;
export async function connectWorkTab(viewOnly=false){
 if((!process.env.GEMMA_INBOX && !viewOnly) || process.env.AGENT_BROWSER_PORT)return null;
 const brand=process.env.GEMMA_BROWSER_BRAND==='edge'?'edge':'chrome';
 let socket;failure='no-file';
 try{
  const {address}=JSON.parse(await fs.readFile(path.join(process.env.GEMMA_WORKTAB_TEST_DIR||appDataDir(),'work-tab-'+brand+'.json'),'utf8'));
  if(!/^\\\\\.\\pipe\\gemma-work-tab-[0-9a-f-]{36}$/.test(address))return null;
  failure='no-host';
  socket=net.connect(address);
  await new Promise((ok,fail)=>{socket.once('connect',ok);socket.once('error',fail);});
 }catch{socket?.destroy();return null;}
 const pending=new Map();let seq=0;
 createInterface({input:socket}).on('line',l=>{let m;try{m=JSON.parse(l);}catch{return;}const p=pending.get(m.id);if(!p)return;
 pending.delete(m.id);clearTimeout(p.timer);if(m.error)p.fail(Error(m.error));else p.ok(m.value);});
 socket.on('error',()=>{});socket.on('close',()=>{for(const p of pending.values()){clearTimeout(p.timer);p.fail(Error('작업 탭 연결이 종료되었습니다.'));}pending.clear();});
 function call(op,args={}){
  if(socket.destroyed)return Promise.reject(Error('작업 탭이 닫혔습니다.'));
  return new Promise((ok,fail)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);fail(Error('작업 탭 응답 시간 초과'));},25000);pending.set(id,{ok,fail,timer});socket.write(JSON.stringify({id,op,args})+'\n');});
 }
 // The host checks the Windows owner of this per-connection pipe.
 const proof='gemma-client-'+randomUUID();
 const verifier=net.createServer(peer=>peer.end());
 try{
  await new Promise((ok,fail)=>verifier.once('error',fail).listen('\\\\.\\pipe\\'+proof,ok));
  failure='identity';
  await call('identify',{proof,pid:process.pid});
  failure='';
 }catch{socket.destroy();return null;}
 finally{verifier.close();}
 // ref/unref(2026-12-10): Gemini 웹 채팅을 한 작업 동안 열어 두되, 연결이 프로그램 종료를 막지 않게 쉬는 동안은 unref 합니다(종료되면 연결이 닫혀 탭이 정리됨).
 return {call,close(){socket.end();},ref(){socket.ref();},unref(){socket.unref();}};
}
if(['--show','--hide'].includes(process.argv[2]) && /^[0-9a-f-]{36}$/.test(process.argv[3]||'')){
 process.env.GEMMA_BROWSER_BRAND=process.argv[4]==='edge'?'edge':'chrome';
 const client=await connectWorkTab(true);
 if(client)try{await client.call(process.argv[2]==='--show'?'showSaved':'hideSaved',{ticket:process.argv[3]});}finally{client.close();}
}
if(process.argv[2]==='--pane'){
 try{
  process.env.GEMMA_BROWSER_BRAND=process.argv[3]==='edge'?'edge':'chrome';
  let input='';for await(const chunk of process.stdin){input+=chunk;if(input.length>16000)throw Error('브라우저 요청이 너무 깁니다.');}
  const {op,args}=paneCommand(JSON.parse(input));
  const client=await connectWorkTab(true);
  if(!client)throw Error('로그인된 Chrome 작업 탭 확장에 연결하지 못했습니다. 확장이 켜져 있는지 확인해 주세요. ('+workTabFailure()+')');
  try{process.stdout.write(JSON.stringify(requirePaneDescriptor(await client.call(op,args))));}finally{client.close();}
 }catch(error){process.stderr.write(String(error?.message||error)+'\n');process.exitCode=1;}
}
