import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

// Serialize checkpoint writes even when independent Edge pages finish together.
export async function auditPlan({dir,names,version,run,retryOnly=false,workers=4,signal,progress=()=>{}}){
 await mkdir(dir,{recursive:true});
 const file=join(dir,'latest.json'),executed=[];
 let state={version,runId:randomUUID(),rows:names.map((name,i)=>({
  id:i+1,name,version,target:'격리 Edge · 로컬 시험 사이트',action:name,
  status:'미실행',attempts:0,history:[],evidence:'검사 대기',location:'latest.json#/rows/'+i
 }))};
 if(retryOnly){
  try{state=JSON.parse(await readFile(file,'utf8'))}catch{throw Error('이 방의 검사 기록이 없습니다. 먼저 전체 검사를 실행하세요.')}
  if(state.version!==version||state.rows?.length!==names.length||!names.every((name,i)=>{
   const r=state.rows[i];
   return r?.id===i+1&&r.name===name&&Array.isArray(r.history)&&['통과','실패','미실행'].includes(r.status);
  }))throw Error('검사 버전이 다릅니다. 전체 검사가 필요합니다.');
 }
 let pending=Promise.resolve(),completed=0;
 function save(){
  const data=JSON.stringify(state);
  return pending=pending.then(async()=>{
   const tmp=file+'.'+randomUUID()+'.tmp';
   await writeFile(tmp,data);
   await rename(tmp,file);
  });
 }
 if(!retryOnly)await save();
 async function pass(rows){
  let cursor=0;
  async function worker(){
   while(cursor<rows.length){
    signal?.throwIfAborted();
    const row=rows[cursor++],start=Date.now();
    executed.push(row.id);
    let status='통과',evidence;
    try{
     evidence=await run(row.id,row.attempts+1);
     if(typeof evidence!=='string'||!evidence.trim())throw Error('결과 불일치');
    }catch(err){status='실패';evidence=String(err.message||err).split('\n')[0].slice(0,200)}
    row.attempts++;
    row.history.push({status,evidence,at:new Date(start).toISOString(),ms:Date.now()-start});
    Object.assign(row,{status,evidence});
    await save();
    completed++;
    if(row.status==='실패'||completed%10===0)progress(row.id,status,completed);
   }
  }
  const jobs=await Promise.allSettled(Array.from({length:Math.min(workers,rows.length)},worker));
  const error=jobs.find(j=>j.status==='rejected');
  if(error)throw error.reason;
 }
 await pass(state.rows.filter(r=>r.status!=='통과'));
 // Explicit retry requests perform exactly one additional pass. No nested retry loop.
 if(!retryOnly)await pass(state.rows.filter(r=>r.status==='실패'));
 const rows=state.rows,passed=rows.filter(r=>r.status==='통과').length;
 const failed=rows.filter(r=>r.status==='실패').length;
 const summary='통과 '+passed+' · 실패 '+failed+' · 미실행 '+(rows.length-passed-failed)+' · 이번 실행 '+executed.length+'회';
 return {...state,passed,failed,summary,executed,report:rows.map(r=>[r.id,r.name,r.status,r.evidence,'('+r.attempts+'회)'].join(' ')).join('\n')};
}
