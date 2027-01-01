import net from 'node:net';
import {randomBytes} from 'node:crypto';
import {statSync} from 'node:fs';
import path from 'node:path';
import {planFolderAccess} from './request-meaning.mjs';

export function approvalCard(call,workspace){
  const raw=call.rawInput??call.locations??{};
  const command=call.kind==='execute'&&typeof raw.CommandLine==='string'?raw.CommandLine:null;
  const extra=command?Object.fromEntries(Object.entries(raw).filter(([k])=>!['CommandLine','WaitMsBeforeAsync','toolSummary'].includes(k))):raw;
  const detail=[command||JSON.stringify(extra,null,2),command&&Object.keys(extra).length?JSON.stringify(extra,null,2):''].filter(Boolean).join('\n');
  if(!detail||detail.length>3500)return null;
  const question=command?'이 명령을 한 번 실행할까요?':'이 작업을 한 번 허용할까요?';
  return {approval:true,workspace,detail,heading:question,question:question+'\n'+workspace+'\n'+detail,options:['이번만 허용'],input:false};
}

export function folderApprovalCard(plan){
  const heading='이 작업에 필요한 파일과 폴더 접근을 승인할까요?';
  return {approval:true,folderApproval:true,heading,question:heading,options:['승인하고 시작'],input:false,
    candidates:plan.candidates,needsLocation:plan.needsLocation};
}

export async function requestApproval(card,signal,options){
  return (await exchangeApproval(card,signal,options,reply=>
    reply.action==='choice'&&reply.index===0?{result:true}:null))===true;
}

// Only a confirmation of the displayed preflight returns a scope to the task caller.
export async function requestFolderApproval(preflight,signal,options){
  if(signal?.aborted)return null;
  const check=selectedFolder=>{
    // 앱이 이미 위치를 찾아 정한 후보가 있으면 그대로 보여 줍니다(folder-start.mjs).
    const plan=preflight.candidates?.length?{candidates:preflight.candidates,needsLocation:false}:(options?.planAccess??planFolderAccess)({...preflight,selectedFolder});
    const candidates=plan.candidates.map(entry=>{
      // Use local metadata when available. Display network paths directly from the preflight.
      if(!path.isAbsolute(entry.path)||entry.path.startsWith('\\\\'))return entry;
      try{
        const info=statSync(entry.path,{throwIfNoEntry:false});
        if(info?.isDirectory())return {...entry,kind:'folder'};
        if(info?.isFile())return {...entry,kind:'file'};
      }catch{}
      return entry;
    });
    return {...plan,candidates};
  };
  let plan=check();
  if(!plan.needsLocation&&!plan.candidates.length)return null;
  const chooseLocation=plan.needsLocation;
  let revision=0,selectedFolder='',locationError='';
  const card=()=>({...folderApprovalCard(plan),chooseLocation,selectedFolder,revision,locationError});
  return exchangeApproval(card(),signal,options,reply=>{
    if(reply.revision!==revision)return null;
    if(reply.action==='location'&&chooseLocation){
      revision++;
      try{
        if(typeof reply.text!=='string'||!path.isAbsolute(reply.text)||/[\u0000-\u001f]/.test(reply.text))throw Error();
        const folder=path.resolve(reply.text);
        if(!statSync(folder).isDirectory())throw Error();
        plan=check(folder);
        selectedFolder=folder;
        locationError=plan.needsLocation?'선택한 폴더에서도 필요한 접근 범위를 확정할 수 없습니다.':'';
      }catch{
        locationError='선택한 위치를 확인할 수 없습니다. 사용할 폴더를 다시 선택해 주세요.';
      }
      return {card:card()};
    }
    if(reply.action==='choice'&&reply.index===0&&!plan.needsLocation&&!locationError&&plan.candidates.length){
      return {result:{candidates:plan.candidates,selectedFolder:selectedFolder||null}};
    }
    return null;
  });
}

function exchangeApproval(card,signal,{emit=line=>process.stderr.write(line+'\n'),timeout=Infinity,onDenied=()=>{}}={},replyTo){
  if(!card||signal?.aborted)return null;
  const id=randomBytes(16).toString('hex');
  const prefix='@roomQuestion '+id+' ';
  const encode=value=>prefix+JSON.stringify(value).replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
  const line=encode(card);
  if(line.length>23000)return null;
  const replyLimit=card.folderApproval?32768:512;
  return new Promise(resolve=>{
    let settled=false,shown=false;
    const peers=new Set();
    const server=net.createServer(peer=>{
      peers.add(peer);
      peer.on('close',()=>peers.delete(peer));
      let received=false,buf='';
      peer.on('error',()=>{if(!received)deny();});
      peer.setEncoding('utf8');
      peer.on('data',part=>{
        if(settled||received)return;
        buf+=part;
        if(buf.length>replyLimit)return deny();
        if(!buf.includes('\n'))return;
        received=true;
        try{
          const decision=replyTo(JSON.parse(buf));
          if(decision?.card){
            const update=encode(decision.card);
            if(update.length>23000)return deny();
            peer.destroy();
            emit(update);
          }else finish(decision?.result??null,'user');
        }catch{deny()}
      });
    });
    const deny=()=>finish(null);
    const timer=Number.isFinite(timeout)?setTimeout(()=>finish(null,'timeout'),timeout):null;
    function finish(result,reason='channel'){
      if(settled)return;
      settled=true;
      clearTimeout(timer);
      signal?.removeEventListener('abort',deny);
      for(const peer of peers)peer.destroy();
      server.close();
      if(shown)emit(prefix+'done');
      if(result===null)onDenied(reason);
      resolve(result);
    }
    signal?.addEventListener('abort',deny,{once:true});
    server.on('error',deny);
    server.listen('\\\\.\\pipe\\GemmaRoom-'+id,()=>{
      if(settled){server.close();return;}
      shown=true;
      emit(line);
    });
  });
}
