import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const busy=e=>['EPERM','EBUSY','EACCES','EEXIST'].includes(e?.code);
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const validPid=pid=>Number.isInteger(pid)&&pid>0&&pid<=0x7fffffff;
function workerExited(pid){
 if(!validPid(pid)||pid===process.pid)return false;
 try{process.kill(pid,0);return false;}
 catch(e){return e.code==='ESRCH';}
}
function validUser(user){
 return object(user)&&user.role==='user'&&typeof user.content==='string'&&
  (user.private===undefined||typeof user.private==='boolean')&&
  (user.inputFiles===undefined||Array.isArray(user.inputFiles)&&user.inputFiles.every(file=>
   object(file)&&typeof file.name==='string'&&typeof file.original==='string'&&path.isAbsolute(file.original)));
}
function validEntry(entry){
 return entry&&typeof entry.base==='string'&&/^[a-f0-9]{64}$/.test(entry.base)&&validPid(entry.workerPid)&&
  validUser(entry.user)&&Number.isSafeInteger(entry.started)&&entry.started>0&&
  Array.isArray(entry.activity)&&entry.activity.every(item=>object(item)||typeof item==='string')&&
  Number.isFinite(entry.seconds)&&entry.seconds>=0;
}
function ownsEntry(entry,owner){
 return entry&&entry.runId===owner.runId&&entry.workerPid===owner.workerPid;
}
const pendingClears=new Map();
const waitSignal=new Int32Array(new SharedArrayBuffer(4));
const pause=ms=>Atomics.wait(waitSignal,0,0,ms);

function retryBusy(action,{fallback,attempts=5}={}){
 for(let attempt=0;;attempt++){
  try{return action();}
  catch(e){
   if(!busy(e))throw e;
   if(attempt+1===attempts){
    if(fallback)return fallback();
    throw e;
   }
   pause(30*(attempt+1));
  }
 }
}

function readTicket(directory){
 try{
  const [ticket]=fs.readdirSync(directory);
  return ticket===undefined?0:Number(ticket);
 }catch(e){
  if(e.code==='ENOENT')return null;
  throw e;
 }
}
function withCheckpointLock(file,action){
 const directory=path.dirname(file);
 const prefix=path.basename(file)+'.lock-';
 const name=prefix+process.pid+'-'+randomUUID();
 const slot=path.join(directory,name);
 const contenders=()=>fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{
  if(!entry.isDirectory()||entry.name===name||!entry.name.startsWith(prefix))return [];
  const match=/^(\d+)-[\da-f-]{36}$/.exec(entry.name.slice(prefix.length));
  if(!match)return [];
  const pid=Number(match[1]);
  return validPid(pid)&&!workerExited(pid)?[{name:entry.name,pid,directory:path.join(directory,entry.name)}]:[];
 });
 fs.mkdirSync(slot);
 try{
  // Publish a ticket before entering. An empty slot is still choosing its ticket.
  let ticket=1;
  for(const other of contenders()){
   const otherTicket=readTicket(other.directory);
   if(otherTicket>=ticket)ticket=otherTicket+1;
  }
  fs.writeFileSync(path.join(slot,String(ticket)),'',{flag:'wx'});
  const deadline=Date.now()+1000;
  for(const other of contenders()){
   for(;;){
    const otherTicket=readTicket(other.directory);
    if(otherTicket===null||otherTicket>ticket||otherTicket===ticket&&other.name>name||workerExited(other.pid))break;
    if(Date.now()>=deadline)throw Object.assign(Error('진행 기록이 사용 중입니다.'),{code:'EBUSY'});
    pause(15);
   }
  }
  return action();
 }finally{
  try{fs.rmSync(slot,{recursive:true,force:true,maxRetries:4,retryDelay:30});}catch{}
 }
}
export class ChatCheckpoint {
 constructor(directory){this.directory=directory;this.active=null;}
 file(id){if(!/^[a-zA-Z0-9-]+$/.test(id))throw Error('Invalid chat ID');return path.join(this.directory,id+'.pending');}
 read(id,{ignoreBusy=true}={}){
  return this.#readSnapshot(id,{ignoreBusy}).entry;
 }
 #readSnapshot(id,{ignoreBusy=false}={}){
  const file=this.file(id);
  let raw=null;
  try{
   raw=fs.readFileSync(file,'utf8');
   const entry=JSON.parse(raw);
   return {raw,entry:object(entry)&&entry.id===id?entry:null};
  }catch(e){
   if(e instanceof SyntaxError||['ENOENT','EISDIR','ENOTDIR'].includes(e.code)||ignoreBusy&&busy(e))return {raw,entry:null};
   throw e;
  }
 }
 assertIdle(id){
  this.#assertIdle(id,this.read(id,{ignoreBusy:false}));
 }
 #assertIdle(id,entry){
  const completed=pendingClears.get(path.resolve(this.file(id)));
  const alreadyCompleted=completed&&ownsEntry(entry,completed);
  if(this.active?.id===id||!alreadyCompleted&&validEntry(entry)&&
     !workerExited(entry.workerPid))throw Error('이 대화에서 작업이 진행 중입니다.');
 }
 begin(id,base,user){
  const file=this.file(id);
  fs.mkdirSync(this.directory,{recursive:true});
  withCheckpointLock(file,()=>{
   const {raw,entry}=retryBusy(()=>this.#readSnapshot(id));
   this.#assertIdle(id,entry);
   const owner={id,base:digest(base),user,workerPid:process.pid,started:Date.now(),runId:randomUUID(),start:base.length};
   this.#write(file,owner,[],0,()=>{
    if(this.#readSnapshot(id).raw!==raw)throw Error('다른 작업자가 이 대화의 진행 기록을 변경했습니다.');
    return true;
   },raw===null?'wx':null);
   pendingClears.delete(path.resolve(file));
   this.active=owner;
  });
 }
 record(activity,seconds){
  const owner=this.active;
  if(!owner)return;
  const file=this.file(owner.id);
  try{
   withCheckpointLock(file,()=>{
    const stillOwnsEntry=()=>ownsEntry(this.read(owner.id,{ignoreBusy:false}),owner);
    if(retryBusy(stillOwnsEntry))this.#write(file,owner,activity,seconds,stillOwnsEntry);
   });
  }catch{/* 이번 진행 기록은 건너뜀 */}
 }
 #write(file,owner,activity,seconds,canWrite,fallbackFlag='w'){
  const tmp=file+'.'+randomUUID()+'.tmp';
  // Prefer atomic replacement. Windows can block renaming an open file.
  try {
   const body=JSON.stringify({...owner,activity,seconds});
   fs.writeFileSync(tmp,body,{flag:'wx',flush:true});
   const fallback=fallbackFlag===null?undefined:()=>{
    if(canWrite())fs.writeFileSync(file,body,{flag:fallbackFlag,flush:true});
   };
   retryBusy(()=>{
    if(canWrite())fs.renameSync(tmp,file);
   },{fallback,attempts:fallbackFlag===null?12:5});
  }
  finally {try{fs.rmSync(tmp,{force:true});}catch{}}
 }
 recover(id,base,{includeInProgress=true}={}){
  if(this.active?.id===id)return base;
  const entry=this.read(id);
  if(!validEntry(entry)||!Array.isArray(base)||entry.base!==digest(base))return base;
  const completed=pendingClears.get(path.resolve(this.file(id)));
  if(completed&&ownsEntry(entry,completed))return base;
  const interrupted=workerExited(entry.workerPid);
  if(!interrupted&&!includeInProgress)return base;
  const {content,inputFiles,private:privateTurn}=entry.user;
  const user={role:'user',content,...(inputFiles?{inputFiles:inputFiles.map(({name,original})=>({name,original}))}:{}),
   ...(privateTurn?{private:true}:{})};
  const contentStatus=interrupted?'작업이 중단되었습니다. 저장된 작업 내역을 확인하고 계속 진행할 수 있습니다.':'작업이 진행 중입니다.';
  return [...base,user,{role:'assistant',content:contentStatus,complete:false,
   ...(interrupted?{interrupted:true}:{inProgress:true}),runStarted:entry.started,activity:entry.activity,seconds:entry.seconds,
   ...(privateTurn?{private:true}:{})}];
 }
 clear(id,owner=this.active,{discard=false}={}){
  const file=path.resolve(this.file(id));
  if(owner?.id===id&&this.active===owner)this.active=null;
  const localOwner=owner?.id===id&&owner.workerPid===process.pid?owner:null;
  const completed=pendingClears.get(file);
  try{
   const discarded=discard?this.#readSnapshot(id,{ignoreBusy:true}):null;
   const discardBody=discarded?.entry&&workerExited(discarded.entry.workerPid)?discarded.raw:null;
   withCheckpointLock(file,()=>retryBusy(()=>{
    const {raw,entry}=this.#readSnapshot(id);
    const owned=localOwner&&ownsEntry(entry,localOwner);
    const deferred=completed&&ownsEntry(entry,completed);
    if(owned||deferred||discardBody!==null&&raw===discardBody)fs.rmSync(file,{force:true});
   },{attempts:12}));
   pendingClears.delete(file);
  }catch(e){
   if(e.code==='ENOENT')pendingClears.delete(file);
   else if(!busy(e))throw e;
   else if(localOwner&&!completed)pendingClears.set(file,{runId:localOwner.runId,workerPid:localOwner.workerPid});
  }
 }
}
