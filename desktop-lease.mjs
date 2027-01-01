import net from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
const desktopEndpoint='\\\\.\\pipe\\LocalGemmaRoomDesktop-v1';

export async function desktopLease(timeout=90000,endpoint=desktopEndpoint){
 const end=Date.now()+timeout;
 for(;;){
  const server=net.createServer(peer=>peer.destroy());
  try{
   await new Promise((ok,fail)=>server.once('error',fail).listen({path:endpoint,exclusive:true},ok));
   return ()=>server.close();
  }catch(e){
   if(e.code!=='EADDRINUSE'||Date.now()>end)throw Error('다른 채팅에서 윈도우를 사용 중입니다. 현재 작업이 끝난 뒤 다시 시도하세요.');
   await delay(150);
  }
 }
}

// One scope per chat turn or room RPC. A native reply nested inside a
// look/input sequence reuses the same lock rather than waiting on itself.
export function desktopScope(timeout=300000,endpoint=desktopEndpoint){
 let pending=null;
 async function reserve(){
  if(!pending)pending=desktopLease(timeout,endpoint).catch(error=>{pending=null;throw error});
  await pending;
 }
 async function release(){
  const previous=pending;
  pending=null;
  if(previous)(await previous)();
 }
 async function use(fn){
  if(pending){await pending;return fn();}
  await reserve();
  try{return await fn()}finally{await release()}
 }
 return {reserve,release,use};
}
