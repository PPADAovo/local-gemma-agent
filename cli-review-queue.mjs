import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {root,tomorrow,ids,checkControl} from './cli-policy.mjs';
import {reviewPrompt} from './cloud-review.mjs';

async function atomic(file,job){
  const tmp=file+'.'+randomUUID()+'.tmp';
  try{
    await fs.writeFile(tmp,JSON.stringify(job),{mode:0o600,flag:'wx',flush:true});
    await fs.rename(tmp,file);
  }finally{await fs.unlink(tmp).catch(()=>{})}
}
// Publish a fully written owner file atomically. A heartbeat distinguishes reused PIDs.
async function lockFile(file){
  const temp=file+'.'+randomUUID(),owner=process.pid+':'+randomUUID();
  try{
    await fs.writeFile(temp,owner,{flag:'wx'});
    for(let i=0;i<2;i++){
      try{await fs.link(temp,file);break}
      catch(e){
        if(e.code!=='EEXIST')throw e;
        if(i)return;
        const stale=await fs.readFile(file,'utf8').catch(()=>null);
        if(stale===null)continue;
        const pid=Number(stale.split(':')[0]);
        const stat=await fs.stat(file).catch(()=>null);
        if(!stat)continue;
        if(pid>0&&Date.now()-stat.mtimeMs<1800000){
          try{process.kill(pid,0);return}catch(err){if(err.code!=='ESRCH')return}
        }
        if(await fs.readFile(file,'utf8').catch(()=>null)===stale)await fs.unlink(file).catch(()=>{});
      }
    }
  }finally{await fs.unlink(temp).catch(()=>{})}
  const heartbeat=setInterval(()=>fs.utimes(file,new Date(),new Date()).catch(()=>{}),60000);
  heartbeat.unref();
  return async()=>{clearInterval(heartbeat);if(await fs.readFile(file,'utf8').catch(()=>null)===owner)await fs.unlink(file)};
}
export function queue(dir=path.join(root,'reviews'),clock=Date.now){
  async function save(job){
    await fs.mkdir(dir,{recursive:true});
    const hash=createHash('sha256').update(JSON.stringify([job.chat,job.prompt,job.picked]));
    for(const image of job.images||[])hash.update('\0').update(image);
    const key=hash.digest('hex');
    const file=path.join(dir,key+'.json');
    const unlock=await lockFile(file+'.lock');
    if(!unlock){
      if(await fs.stat(file).catch(()=>null))return;
      throw Error('같은 검토 요청이 저장 중입니다. 대기 등록을 확인할 수 없습니다.');
    }
    try{
      const exists=await fs.stat(file).catch(e=>{if(e.code!=='ENOENT')throw e});
      if(!exists)await atomic(file,{...job,scheduledResets:job.retrySoon?0:1,partialSent:Boolean(job.checkpoint),delivery:randomUUID(),due:job.retrySoon?clock()+60000:tomorrow(clock())});
    }finally{await unlock()}
  }
  async function tick({brain,exists,append,log=()=>{},signal,deadline}){
    const control={signal,deadline};checkControl(control);
    if(typeof brain!=='function'||typeof append!=='function'||typeof exists!=='function')throw TypeError('CLI 검토 재개에 필요한 함수가 없습니다.');
    const files=await fs.readdir(dir).catch(e=>{if(e.code==='ENOENT')return [];throw e});
    for(const name of files.filter(x=>/^[a-f0-9]{64}\.json$/.test(x))){
      checkControl(control);
      const file=path.join(dir,name);
      const unlock=await lockFile(file+'.lock');
      if(!unlock)continue;
      try{
        const data=await fs.readFile(file,'utf8');
        let job;
        try{
          job=JSON.parse(data);
          if(!job?.chat||typeof job.chat!=='string'||typeof job.prompt!=='string'||!Number.isFinite(job.due)||
             !Array.isArray(job.picked)||!job.picked.length||job.picked.some(id=>!ids.includes(id)))throw Error('invalid');
        }catch{
          await fs.rename(file,file+'.'+randomUUID()+'.bad');
          log('손상된 CLI 대기 요청 격리 '+name);continue;
        }
        if(!job.pendingPartial&&job.due>clock())continue;
        if(!await exists(job.chat)){await fs.unlink(file);continue}
        checkControl(control);
        async function sendPartial(){
          checkControl(control);
          await append(job.chat,'[검토 의견 · 결론 정리 대기 중]\n'+job.pendingPartial,job.delivery+'-partial');
          delete job.pendingPartial;
          await atomic(file,job);
          return job.chat;
        }
        if(job.pendingPartial)return await sendPartial();
        if(!job.answer){
          try{
            const r=await reviewPrompt({...job,brain,signal,deadline,files:job.files||[],skipped:job.skipped||[]});
            job.answer=r.text;
          }catch(e){
            checkControl(control,e);
            job.checkpoint=e.checkpoint||job.checkpoint;
            if(job.checkpoint)delete job.images;
            if(e.code==='CLI_RETRY')job.attempts=(job.attempts||0)+1;
            const exhausted=e.code==='CLI_LIMIT'||(e.hasLimit&&job.attempts>=5);
            if(exhausted){
              job.attempts=0;
              // Legacy resetDays counted only reschedules, excluding the initial wait.
              job.scheduledResets??=(job.resetDays||0)+(job.retrySoon?0:1);
            }
            // Cover a full weekly reset, then surface a persistent account issue.
            const stop=exhausted?job.scheduledResets>=7:e.code!=='CLI_RETRY'||job.attempts>=5;
            if(stop){
              const reason=exhausted?'7일간 구독 한도 회복이 확인되지 않았습니다. 계정 상태를 확인하세요.':String(e.message).slice(0,420);
              job.answer=[e.partial,'자동 재시도 중단 · '+reason].filter(Boolean).join('\n\n');
            }else{
              if(exhausted)job.scheduledResets++;
              job.due=exhausted?tomorrow(clock()):clock()+60000*2**(job.attempts-1);
              if(e.partial&&!job.partialSent){
                job.partialSent=true;
                job.delivery ||= randomUUID();
                job.pendingPartial=e.partial;
              }
              await atomic(file,job);
              if(job.pendingPartial)return await sendPartial();
              log('CLI 재개 보류 '+name+' '+(e.code||'일시 오류'));continue;
            }
          }
          delete job.images;
          job.delivery ||= randomUUID();
          await atomic(file,job);
        }
        checkControl(control);
        await append(job.chat,'[대기했던 CLI 검토]\n'+job.answer,job.delivery);
        await fs.unlink(file);
        return job.chat;
      }catch(e){checkControl(control,e);if(e.code!=='ENOENT')log('CLI 대기 작업 유지 '+name+' '+(e.code||'오류'))}
      finally{await unlock()}
    }
  }
  return {save,tick};
}
