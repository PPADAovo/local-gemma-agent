import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';

const local='로컬 백업 사용 · GitHub 전송 보류';
async function github(args,input){
 const gh=path.join(process.env.ProgramFiles,'GitHub CLI','gh.exe');
 const proc=promisify(execFile)(gh,input?[...args,'--input','-']:args,{
  timeout:12000,windowsHide:true,maxBuffer:3000000,
  env:{...process.env,GH_HOST:'github.com',GH_PROMPT_DISABLED:'1',GH_NO_UPDATE_NOTIFIER:'1'}
 });
 proc.child.stdin.on('error',()=>{});
 proc.child.stdin.end(input?JSON.stringify(input):'');
 return JSON.parse((await proc).stdout);
}

// Work only from a verified local backup. Never stage the user's git index.
export async function backupRoomCode({repo,files,votes},call=github){
 if(!/^[\w-]+\/[\w.-]+$/.test(repo)||repo.endsWith('/..')||!Array.isArray(votes)||votes.length<2||
    !votes.every(v=>v==='[백업 동의]')||!files?.length||files.length>10)return local;
 for(const {name,content} of files){
  if(typeof content!=='string'||Buffer.byteLength(content)>500000||content.includes('\0')||
    !/^(?:[\w-]+\/)*[\w.-]+\.(?:[cm]?js|jsx|tsx?|cs|xaml|py|go|rs|java|kt|cpp|c|h|css|html)$/i.test(name)||
    /(?:^|\/)\.|credential|secret|password|token|private|config|settings|history|prefs|preferences/i.test(name)||
    /(?:PRIVATE KEY|(?:secret|password|token|api[_-]?key)\s*['"]?\s*[:=]\s*['"][^'"]+['"]|gh[pousr]_|github_pat_|sk-[a-z0-9]{12}|[\w.+-]+@[\w.-]+\.[a-z]{2,})/i.test(content))return local;
 }
 let submitted=false;
 try{
  const info=await call(['repo','view',repo,'--json','nameWithOwner,visibility,viewerPermission,defaultBranchRef']);
  if(info.nameWithOwner!==repo||info.visibility!=='PRIVATE'||info.viewerPermission!=='ADMIN')return local;
  const api=(suffix,input)=>call(['api','repos/'+repo+'/'+suffix],input);
  const base=await api('commits/'+encodeURIComponent(info.defaultBranchRef.name));
  const matches=async(file,ref)=>{
   const value=await api('contents/'+file.name+'?ref='+encodeURIComponent(ref));
   if(value.type!=='file'||!value.content)throw Error('unpublished');
   return Buffer.from(value.content,'base64').equals(Buffer.from(file.content));
  };
  const tree=[];
  for(const file of files)if(!await matches(file,base.sha))
   tree.push({path:file.name,mode:'100644',type:'blob',content:file.content});
  if(!tree.length)return 'GitHub 원본 대조 완료 · '+repo+' · '+base.sha;
  const branch='codex/room-backup-'+randomUUID();
  submitted=true;
  const saved=await api('git/trees',{base_tree:base.commit.tree.sha,tree});
  const commit=await api('git/commits',{message:'Back up reviewed source before room edits [skip ci]',tree:saved.sha,parents:[base.sha]});
  await api('git/refs',{ref:'refs/heads/'+branch,sha:commit.sha});
  for(const file of files)if(!await matches(file,branch))throw Error('mismatch');
  return 'GitHub 원본 대조 완료 · '+repo+' · '+branch+' · '+commit.sha;
 }catch{return submitted?'GitHub 백업 결과 미확인 · 재전송 없이 로컬 백업 사용':local+' · 연결 또는 기존 파일 미확인'}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 let raw='';
 process.stdin.setEncoding('utf8');
 for await(const part of process.stdin)raw+=part;
 try{console.log(await backupRoomCode(JSON.parse(raw.replace(/^\uFEFF/,''))))}catch{console.log(local)}
}
