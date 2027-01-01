import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,createPublicKey,verify,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const uuid=/^[a-f0-9-]{36}$/;
const local=root=>path.join(root,'작업로그','Drive-사서함');
const caseFile=(root,id)=>path.join(local(root),id+'.json');
const read=async f=>JSON.parse((await fs.readFile(f,'utf8')).replace(/^\uFEFF/,''));
async function cfg(root){
 const c=await read(path.join(root,'개발자설정.json'));
 if(!c.errorReports||!c.driveSyncFolder||!path.isAbsolute(c.driveSyncFolder)||!(await fs.stat(c.driveSyncFolder)).isDirectory())return;
 return c;
}
async function put(dir,name,body){
 await fs.mkdir(dir,{recursive:true});
 const target=path.join(dir,name),temp=target+'.'+randomUUID()+'.tmp';
 const data=JSON.stringify(body,null,2);
 try{
   await fs.writeFile(temp,data,{flag:'wx'});
   try{await fs.copyFile(temp,target,constants.COPYFILE_EXCL);}
   catch(e){if(e.code!=='EEXIST'||await fs.readFile(target,'utf8')!==data)throw e;}
 }finally{await fs.rm(temp,{force:true});}
}
export async function send(root,report,context={}){
 const dir=local(root);await fs.mkdir(dir,{recursive:true});
 const {repairable}=await import('./self-repair.mjs');
 const versions={};
 for(const name of await fs.readdir(root)){
   if(!repairable(name))continue;
   const file=path.join(root,name),st=await fs.lstat(file);
   if(st.isFile()&&st.size<2e6)versions[name]=hash(await fs.readFile(file));
 }
 report.versions=versions;
 report.protocol=1;
 await fs.writeFile(caseFile(root,report.id),JSON.stringify({report,...context}),{flag:'wx'});
}
export async function receipt(root,id,status){
 if(!uuid.test(id))return;
 const dir=path.join(local(root),'out');await fs.mkdir(dir,{recursive:true});
 await put(dir,id+'-'+status+'.json',{id,status,at:new Date().toISOString()});
}
export async function flush(root){
 const c=await cfg(root);if(!c)return;
 for(const [dir,folder] of [[path.join(root,'작업로그','Drive-대기'),'01_requests'],[path.join(local(root),'out'),'03_results']]){
   const dest=path.join(c.driveSyncFolder,folder);
   for(const name of (await fs.readdir(dir).catch(()=>[])).filter(n=>/^[a-f0-9-]{36}(-[a-z]+)?\.json$/.test(n)).slice(0,100)){
     try{
       const f=path.join(dir,name);
       if(!(await fs.lstat(f)).isFile())continue;
       const body=await read(f);
       if(folder==='01_requests'){
         const row=await read(caseFile(root,body.id));
         if(JSON.stringify(row.report)!==JSON.stringify(body))continue;
       }
       await put(dest,name,body);await fs.unlink(f);
     }catch{}
   }
 }
 for(const d of ['01_requests','02_replies','03_results','04_questions','05_context'])await fs.mkdir(path.join(c.driveSyncFolder,d),{recursive:true});
}
export async function receive(root,apply){
 const c=await cfg(root);if(!c||c.selfRepair!=='auto')return;
 const pem=await fs.readFile(path.join(root,'drive-reviewer.pub'),'utf8').catch(()=>'');
 if(!pem)return;
 const key=createPublicKey(pem);if(key.asymmetricKeyType!=='ed25519')return;
 const dir=path.join(c.driveSyncFolder,'02_replies');
 for(const name of (await fs.readdir(dir).catch(()=>[])).sort()){
   const id=name.slice(0,-5);
   if(!uuid.test(id)||!name.endsWith('.json'))continue;
   const file=caseFile(root,id),lock=file+'.claimed';
   if(await fs.stat(lock).catch(()=>null))continue;
   let p,row;
   try{
     row=await read(file);
     if(row.report.id!==id)continue;
     const f=path.join(dir,name),st=await fs.lstat(f);
     if(!st.isFile()||st.size>100000)continue;
     const envelope=await read(f);
     if(typeof envelope.payload!=='string'||!verify(null,Buffer.from(envelope.payload),key,Buffer.from(envelope.signature,'base64')))continue;
     p=JSON.parse(envelope.payload);
     if(p.id!==id||!['patch','stop'].includes(p.action)||typeof p.author!=='string'||!/^[- .가-힣a-zA-Z0-9_]{1,48}$/.test(p.author))continue;
     if(p.action==='patch'&&(!Array.isArray(p.edits)||!p.edits.length||p.edits.length>2))continue;
     await fs.writeFile(lock,new Date().toISOString(),{flag:'wx'});
   }catch{continue;}
   let status='blocked';
   try{
     const age=Date.now()-Date.parse(row.report.created);
     if(!(age>=0&&age<86400000))status='expired';
     else if(p.action==='patch'&&p.edits.some(e=>!e||typeof e.file!=='string'||!Object.hasOwn(row.report.versions,e.file)||e.sha256!==row.report.versions[e.file]))status='stale';
     else status=await apply(p,row);
   }catch{}
   await receipt(root,id,status);
   await flush(root);
   return {status,id,author:p.author};
 }
}
const tools=new Set('look click double_click right_click type key scroll drag move browser_read browser_click browser_type wait_for browser_wait_for'.split(' '));
export async function recordPerformance(root,samples,result){
 const rows=samples.filter(x=>tools.has(x.tool)).map(x=>({tool:x.tool,ms:Math.round(x.ms),exception:!!x.exception}));
 if(!rows.length)return;
 const c=await read(path.join(root,'개발자설정.json'));
 if(!c.errorReports)return;
 const dir=local(root);await fs.mkdir(dir,{recursive:true});
 const file=path.join(dir,'performance.jsonl');
 if((await fs.stat(file).catch(()=>null))?.size>2e6)await fs.rename(file,file+'.previous');
 await fs.appendFile(file,JSON.stringify({rows:rows.slice(-200),completed:result.complete===true&&!result.unverified,failedEvents:(result.events||[]).filter(e=>e.ok===false).length})+'\n');
}
async function metrics(root){
 const lines=(await fs.readFile(path.join(local(root),'performance.jsonl'),'utf8').catch(()=>'')).trim().split('\n').filter(Boolean).slice(-100);
 const byTool={};let completed=0,failedEvents=0;
 for(const line of lines){
   try{
    const row=JSON.parse(line);if(row.completed===true)completed++;
    failedEvents+=Number(row.failedEvents)||0;
    for(const x of row.rows)if(tools.has(x.tool)&&Number.isFinite(x.ms)){
      const v=byTool[x.tool]??={calls:0,exceptions:0,totalMs:0,maxMs:0};
      v.calls++;v.totalMs+=x.ms;v.maxMs=Math.max(v.maxMs,x.ms);if(x.exception)v.exceptions++;
    }
   }catch{}
 }
 return {tasks:lines.length,completed,failedEvents,byTool};
}
export async function source(root,rel){
 if(typeof rel!=='string'||!(/^[\p{L}0-9_.-]+\.(mjs|cs|xaml)$/u.test(rel)||/^(computer|browser-windows)\.ps1$/.test(rel)||/^스킬\/[\p{L}0-9_-]+\/SKILL\.md$/u.test(rel)))throw Error('범위 밖');
 if(/secret|token|oauth|credential|password|account|login|인증|비밀번호|^\.|\.\./i.test(rel))throw Error('보호 파일');
 let f=root;
 for(const part of rel.split('/')){
   f=path.join(f,part);
   if((await fs.lstat(f)).isSymbolicLink())throw Error('링크 제외');
 }
 const st=await fs.lstat(f);
 if(!st.isFile()||st.nlink!==1||st.size>1000000||await fs.realpath(f)!==path.join(await fs.realpath(root),...rel.split('/')))throw Error('경로 또는 크기 제한');
 const bytes=await fs.readFile(f),text=bytes.toString('utf8');
 if(/-----BEGIN [A-Z ]*PRIVATE KEY|(?:sk-|ghp_|github_pat_|AIza|xox[baprs]-)[a-zA-Z0-9_-]{18,}|Bearer\s+[a-zA-Z0-9._-]{18,}|(?:password|secret|api_?key|token)\s*["']?\s*[:=]\s*["'][^"'\s]{10,}["']|[\w.+-]+@[\w-]+\.[a-z]{2,}|[A-Z]:[\\/]+Users[\\/]+[^\\/\s]+/i.test(text))throw Error('민감 정보 의심');
 return {file:rel,sha256:hash(bytes),text};
}
export async function reviewRequests(root){
 const c=await cfg(root);if(!c||!c.shareReviewSources)return;
 const key=createPublicKey(await fs.readFile(path.join(root,'drive-reviewer.pub'),'utf8'));
 if(key.asymmetricKeyType!=='ed25519')return;
 const dir=path.join(c.driveSyncFolder,'04_questions'),out=path.join(c.driveSyncFolder,'05_context'),audit=path.join(root,'작업로그','검토요청');
 for(const d of [dir,out,audit])await fs.mkdir(d,{recursive:true});
 for(const name of (await fs.readdir(dir)).sort()){
   const id=name.slice(0,-5);
   if(!uuid.test(id)||!name.endsWith('.json')||await fs.stat(path.join(audit,name)).catch(()=>null))continue;
   let p;
   try{
     const f=path.join(dir,name),st=await fs.lstat(f);
     if(!st.isFile()||st.size>32000)continue;
     const envelope=await read(f);
     if(typeof envelope.payload!=='string'||!verify(null,Buffer.from(envelope.payload),key,Buffer.from(envelope.signature,'base64')))continue;
     p=JSON.parse(envelope.payload);
     if(p.id!==id||!['request','feedback'].includes(p.action)||typeof p.author!=='string'||typeof p.message!=='string'||!Array.isArray(p.files))continue;
   }catch{continue;}
   const age=Date.now()-Date.parse(p.created),items=[];
   const valid=age>=-60000&&age<86400000&&p.files.length<=8;
   if(valid&&p.action==='request'){
     for(const rel of p.files){
       try{items.push(await source(root,rel));}
       catch(e){items.push({file:String(rel).slice(0,180),denied:e.code?'읽기 불가':e.message});}
     }
   }
   const status=!valid?'만료 또는 8개 초과':p.action==='feedback'?'개선 의견 접수':'요청 처리';
   const result={id,status,items};
   if(valid&&p.metrics===true)result.metrics=await metrics(root);
   const target=path.join(out,name);
   if(!await fs.stat(target).catch(()=>null))await put(out,name,result);
   else if(JSON.stringify(await read(target))!==JSON.stringify(result))continue;
   await put(audit,name,{id,at:new Date().toISOString(),author:p.author.slice(0,60),status,message:p.message.slice(0,3000),requested:p.files,results:items.map(({text,...item})=>item),metrics:result.metrics});
   return;
 }
}
