import {ChatCheckpoint} from './chat-checkpoint.mjs';
import {topic,fallback,summarize} from './chat-title.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
const directory=new URL('./대화기록/',import.meta.url);
const checkpoints=new ChatCheckpoint(fileURLToPath(directory));
export async function beginChatCheckpoint(id,text,{files=[],image='',privateTurn=false}={}){
  const {original,base,recovered}=await loadChatState(id);
  checkpoints.assertIdle(id,base);
  // Materialize a previous interruption, or create the entry for a new chat.
  if(original===null||recovered!==base)
    await saveChat(id,recovered,{autoTitle:false,expected:original});
  const paths=[...new Set([...(Array.isArray(files)?files:[]),image].filter(p=>typeof p==='string'&&path.isAbsolute(p)))];
  const inputFiles=paths.map(original=>({name:path.basename(original),original}));
  checkpoints.begin(id,recovered,{role:'user',content:text,...(privateTurn?{private:true}:inputFiles.length?{inputFiles}:{})});
}
export function checkpointProgress(activity,seconds){try{checkpoints.record(activity,seconds);}catch{/* 진행 기록 실패로 작업을 죽이지 않음(2026-12-10) */}}
function location(id){
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))throw Error('잘못된 대화 ID');
  return new URL(id+'.json',directory);
}
async function readChat(id){
  try{return await fs.readFile(location(id),'utf8');}
  catch(e){if(e.code==='ENOENT')return null;throw e;}
}
async function loadChatState(id,{includeInProgress=false}={}){
  const original=await readChat(id),base=JSON.parse(original??'[]');
  const recovered=checkpoints.recover(id,base,{includeInProgress});
  if(recovered===base)return {original,base,recovered};
  // Prefer a final save that arrived while the checkpoint was being read.
  const latest=await readChat(id);
  if(latest===original)return {original,base,recovered};
  const current=JSON.parse(latest??'[]');
  return {original:latest,base:current,recovered:current};
}
export async function loadChat(id){return (await loadChatState(id,{includeInProgress:true})).recovered;}
let previewBatch;
export async function prepareChatPreviews(id,paths){
  previewBatch=null;
  const pictures=[...new Set(paths.filter(p=>typeof p==='string' && /\.(png|jpe?g|gif|bmp|webp|heic|tiff?)$/i.test(p)))].slice(0,10);
  if(!pictures.length)return;
  location(id);
  const start=(await loadChatState(id)).recovered.length;
  const media=new URL('./사진/'+id+'/',directory);
  await fs.mkdir(media,{recursive:true});
  const copies=[];
  for(const picture of pictures){
    const dest=new URL(randomUUID()+path.extname(picture).toLowerCase(),media);
    await fs.copyFile(picture,dest);
    copies.push(fileURLToPath(dest));
  }
  previewBatch={id,start,copies};
}
export async function saveChat(id,turns,{autoTitle=true,expected}={}){
  const pending=checkpoints.active;
  if(pending?.id===id){
    const added=turns.slice(pending.start),user=added.find(row=>row.role==='user');
    if(user&&pending.user.inputFiles)user.inputFiles=pending.user.inputFiles;
    if(pending.user.private)for(const row of added)row.private=true;
  }
  if(turns.at(-1)?.role==='assistant' && !turns.at(-1).createdAt)turns.at(-1).createdAt=new Date().toISOString();
  if(previewBatch?.id===id){
    const turn=turns.slice(previewBatch.start).find(t=>t.role==='user');
    if(turn)turn.previewImages=previewBatch.copies;
  }
  await fs.mkdir(directory,{recursive:true});
  const tmp=new URL(randomUUID()+'.tmp',directory);
  try{
    await fs.writeFile(tmp,JSON.stringify(turns),{flag:'wx',flush:true});
    if(expected!==undefined&&await readChat(id)!==expected)throw Error('채팅 변경 감지');
    await fs.rename(tmp,location(id));
  }finally{await fs.rm(tmp,{force:true});}
  if(pending?.id===id)checkpoints.clear(id,pending);
  if(autoTitle)await ensureAutoTitle(id,turns).catch(()=>{});
}
export async function ensureAutoTitle(id,turns){
  location(id);
  const source=topic(turns);if(!source || (await metadata(id)).title)return;
  const dir=new URL('titles/',directory),file=new URL(id+'.txt',dir);
  try{await fs.access(file);return;}catch(e){if(e.code!=='ENOENT')throw e;}
  const title=await summarize(source);if(!title)return;
  await fs.mkdir(dir,{recursive:true});await fs.writeFile(file,title,{flag:'wx'});
}
// Only the new desktop's initial load may split legacy rooms. Keep the original ID for the first mode.
async function splitRoom(id,turns){
  const mode=t=>t.transport||'browser';
  const modes=[...new Set(turns.map(mode))];
  if(modes.length<2)return false;
  const dir=new URL('room-backups/',directory);
  await fs.mkdir(dir,{recursive:true});
  const backup=new URL(id+'.json',dir);
  const original=await fs.readFile(location(id),'utf8');
  if(JSON.stringify(JSON.parse(original))!==JSON.stringify(turns))throw Error('채팅 변경 감지');
  try{await fs.writeFile(backup,original,{flag:'wx'});}
  catch(e){if(e.code!=='EEXIST'||await fs.readFile(backup,'utf8')!==original)throw e;}
  const parts=modes.map(m=>JSON.stringify(turns.filter(t=>mode(t)===m)));
  for(let i=1;i<modes.length;i++){
    const dest=location((await import('node:crypto')).createHash('sha256').update(id+':'+modes[i]).digest('hex').slice(0,32).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,'$1-$2-$3-$4-$5'));
    try{await fs.writeFile(dest,parts[i],{flag:'wx'});}
    catch(e){if(e.code!=='EEXIST'||await fs.readFile(dest,'utf8')!==parts[i])throw e;}
  }
  const tmp=new URL(id+'.tmp',dir);
  await fs.writeFile(tmp,parts[0]);
  if(await fs.readFile(location(id),'utf8')!==original)throw Error('채팅 변경 감지');
  await fs.rename(tmp,location(id));
  return true;
}
export async function listChats(query='',startup=false){
  let changed=false;
  await fs.mkdir(directory,{recursive:true});
  const files=(await fs.readdir(directory)).filter(f=>f.endsWith('.json'));
  const chats=await Promise.all(files.map(async file=>{
    const id=path.basename(file,'.json');
    const [{base,recovered:turns},stat,meta]=await Promise.all([
      loadChatState(id,{includeInProgress:true}),fs.stat(location(id)),metadata(id)
    ]);
    if(startup&&turns===base&&turns[0]?.room==="browser"&&await splitRoom(id,turns)){changed=true;return null;}
    const legacyProject=turns[0]?.room==='browser'&&turns.find(m=>m.role==='user'&&/\n\[프로젝트\] [^\r\n]+$/.test(m.content))?.content.split('\n[프로젝트] ').pop();
    let title=meta.title || await fs.readFile(new URL('titles/'+id+'.txt',directory),'utf8').catch(()=> '') || (turns.some(turn=>turn.role==='user')?fallback(topic(turns)):'새 채팅');
    const term=query.trim().toLocaleLowerCase();
    const found=term && turns.find(turn=>turn.content.toLocaleLowerCase().includes(term));
    if(term && !found && !title.toLocaleLowerCase().includes(term))return null;
    const start=found?Math.max(0,found.content.toLocaleLowerCase().indexOf(term)-12):0;
    if(legacyProject&&!meta.title)title=title.replace('[프로젝트] '+legacyProject,'').replace(/\s*\[프로젝트\].*$/,'').trim()||'새 채팅';
    return {id,title,...(legacyProject?{legacyProject}:{}),...(turns[0]?.room==="browser"?{room:"browser",transport:turns[0].transport||"browser"}:{}),updated:stat.mtimeMs,snippet:found?found.content.slice(start,start+70):'',archived:!!meta.archived,unread:!!meta.unread,section:meta.section||''};
  }));
  if(changed)return listChats(query);
  return chats.filter(Boolean).sort((a,b)=>b.updated-a.updated);
}
async function metadata(id){
  location(id);
  try{return JSON.parse(await fs.readFile(new URL('meta/'+id+'.json',directory),'utf8'));}
  catch(e){if(e.code==='ENOENT')return {};throw e;}
}
export async function manageChat(id,action,value){
  const source=location(id);
  await fs.access(source);
  const meta=new URL('meta/'+id+'.json',directory);
  if(action==='delete'){
    const trace=fileURLToPath(new URL('첨부/'+id+'/진단기록.json',directory));
    const real=await fs.realpath(trace).catch(e=>{if(e.code!=='ENOENT')throw e;});
    if(real&&path.relative(trace,real)==='')await fs.unlink(trace);
    checkpoints.clear(id,undefined,{discard:true});await fs.unlink(source);await fs.rm(new URL('titles/'+id+'.txt',directory),{force:true});await fs.rm(meta,{force:true});
    // 이 채팅의 메모(보낸 말 목록)와 최근 작업 기록도 함께 지웁니다.
    for(const name of [id+'.md',id+'-작업.json'])await fs.rm(new URL('채팅메모/'+name,directory),{force:true});
    return {};
  }
  if(action==='fork'){const copy=randomUUID();await saveChat(copy,(await loadChatState(id)).recovered);return {id:copy};}
  if(action==='forkAnswer'){
    const {index,content}=JSON.parse(value),{recovered:turns}=await loadChatState(id);
    const answers=turns.map((turn,i)=>turn.role==='assistant'?i:-1).filter(i=>i>=0);
    const end=answers[index];if(!Number.isInteger(index)||end==null||turns[end].content!==content)throw Error('저장된 답변을 확인할 수 없습니다.');
    // 목록은 첫 질문으로 표시하고 다음 답변 저장 때 제목을 생성한다.
    const copy=randomUUID();await saveChat(copy,turns.slice(0,end+1),{autoTitle:false});return {id:copy};
  }
  if(action==='forkBeforeMessage'){
    const {userIndex,content}=JSON.parse(value);
    if(!Number.isSafeInteger(userIndex)||userIndex<0||typeof content!=='string')throw Error('잘못된 메시지 위치입니다.');
    const {recovered:turns}=await loadChatState(id);
    let seen=0;
    const index=turns.findIndex(t=>t.role==='user'&&seen++===userIndex);
    if(index<0||turns[index].content!==content)throw Error('대화가 바뀌었습니다. 대화를 다시 열고 편집해 주세요.');
    const copy=randomUUID();
    await saveChat(copy,turns.slice(0,index),{autoTitle:false});
    return {id:copy};
  }
  if(!['title','archived','unread','section'].includes(action))throw Error('잘못된 채팅 작업');
  const item=await metadata(id);
  item[action]=['archived','unread'].includes(action)?value==='true':String(value).slice(0,160);
  await fs.mkdir(new URL('meta/',directory),{recursive:true});
  const tmp=new URL(randomUUID()+'.tmp',directory);
  try{await fs.writeFile(tmp,JSON.stringify(item),{flag:'wx',flush:true});await fs.rename(tmp,meta);}finally{await fs.rm(tmp,{force:true});}
  return {};
}
