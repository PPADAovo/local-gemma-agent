// '나 대신 승인'에서 묻지 않고 실행하는 명령과 파이썬을 지켜봅니다 (2026-12-23, 초안: 제미나이, 검토·수정: Claude).
// 예전에는 명령 글자만 보고 "무엇을 할지 모르니 승인"을 물었습니다. 그래서 자기가 만든 임시 파일을 지우거나 파이썬으로 표를 만드는 일마다 멈췄습니다.
// 이제 실행하는 동안 작업 폴더 밖의 변경·자료 보내기·다른 프로그램 실행을 막고(지킴이/ps-guard.ps1, 지킴이/sitecustomize.py),
// 작업 폴더의 파일은 바꾸기 전에 사본을 남겨 채팅의 "실행 취소"에 넣습니다. 되돌릴 수 있는 일은 묻지 않습니다.
// 지킴이가 모르는 명령이면 아무것도 실행하지 않고 돌아오므로, 그때만 예전처럼 승인을 묻습니다.
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const GUARD_DIR=fileURLToPath(new URL('./지킴이/',import.meta.url)).replace(/[\\/]$/,'');
// 내용을 아는 스킬 도우미(file-approval.mjs의 SKILL_TOOL과 같은 목록)
export const GUARD_TOOLS=['_공통\\py.ps1','_공통\\office-com.ps1','spreadsheets\\xlsx-tool.py','documents\\docx-tool.py','presentations\\pptx-tool.py','pdf\\pdf-tools.py','pdf\\html-to-pdf.ps1','whisper\\transcribe.py'];
const under=(base,file)=>{const rel=path.relative(path.resolve(base),path.resolve(file));return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));};
const real=file=>{try{return fsSync.realpathSync.native(file);}catch{return file;}};
const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
let serial=0;

// 드라이브 전체나 사용자 폴더 전체처럼 너무 넓은 곳이 작업 폴더면 쓰지 않습니다(그 안은 모두 바꿔도 된다고 보게 되므로).
export function guardable(root,{home=os.homedir(),env=process.env}={}){
  const full=root&&path.resolve(root);
  if(!full||path.dirname(full)===full||under(full,home))return false;
  return ![env.SystemRoot,env.ProgramFiles,env['ProgramFiles(x86)'],env.ProgramData,env.APPDATA].some(base=>base&&(under(base,full)||under(full,base)));
}

// 명령이나 코드에 이름이 적힌 작업 폴더의 파일. 지킴이가 못 보는 방법(C로 만든 부품)으로 바꿔도 되돌릴 수 있게 미리 사본을 뜹니다.
export async function namedFiles(text,root,{limit=30,maxFile=100*1024*1024,maxTotal=300*1024*1024}={}){
  const said=String(text||'').toLowerCase(),found=[];let total=0,seen=0;
  const walk=async(dir,depth)=>{
    let items;try{items=await fs.readdir(dir,{withFileTypes:true});}catch{return;}
    for(const item of items){
      if(found.length>=limit||++seen>3000)return;
      const full=path.join(dir,item.name);
      if(item.isDirectory()){if(depth<2&&!/^(?:\.git|node_modules|__pycache__|\.venv|venv)$/i.test(item.name))await walk(full,depth+1);continue;}
      if(!item.isFile()||item.name.length<4||!said.includes(item.name.toLowerCase()))continue;
      const stat=await fs.stat(full).catch(()=>null);
      if(!stat||stat.size>maxFile||total+stat.size>maxTotal)continue;
      total+=stat.size;found.push({path:full,size:stat.size,mtimeMs:stat.mtimeMs});
    }
  };
  await walk(root,0);
  return found;
}

const lines=async file=>(await fs.readFile(file,'utf8').catch(()=>'')).split('\n').flatMap(line=>{try{return line.trim()?[JSON.parse(line)]:[];}catch{return [];}});
export async function openGuard({root,changes,skills='',text='',allow=[],temp=os.tmpdir(),env=process.env}){
  const store=path.join(changes.folder(),'지킴이-'+(++serial));
  await fs.mkdir(store,{recursive:true});
  const early=[];
  for(const file of await namedFiles(text,root)){
    const copy=path.join(store,'미리-'+early.length+path.extname(file.path));
    if(await fs.copyFile(file.path,copy).then(()=>true,()=>false))early.push({...file,copy});
  }
  const allowed=allow.filter(Boolean);
  return {
    store,
    env:{PPADA_GUARD_ROOT:root,PPADA_GUARD_STORE:store,PPADA_GUARD_ALLOW:allowed.join('|'),PYTHONPATH:[GUARD_DIR,env.PYTHONPATH].filter(Boolean).join(path.delimiter),
      PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8',PYTHONUTF8:'1'},
    // 명령은 파일로 넘깁니다. 명령줄에 실으면 긴 명령이 "spawn ENAMETOOLONG"으로 실패합니다.
    async powershell(command){
      const plan=path.join(store,'설정.json');
      await fs.writeFile(plan,JSON.stringify({command,roots:[...new Set([root,real(root)])],temps:[...new Set([temp,real(temp)])],allow:allowed,store,skills,tools:GUARD_TOOLS}),'utf8');
      const loader='$ProgressPreference="SilentlyContinue"\n$ppadaPlan=[IO.File]::ReadAllText('+quote(plan)+',[Text.Encoding]::UTF8)|ConvertFrom-Json'+['folder-target.ps1','native-output.ps1','ps-guard.ps1'].map(name=>'\n. ([scriptblock]::Create([IO.File]::ReadAllText('+quote(path.join(GUARD_DIR,name))+',[Text.Encoding]::UTF8)))').join('');
      return ['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(loader,'utf16le').toString('base64')];
    },
    // 끝난 뒤: 실제로 바뀐 파일을 실행 취소 기록에 넣고, 막은 일을 알려 줍니다 (삭제 처리 초안: 제미나이).
    // 원래 있던 파일이나 폴더가 지워졌으면 일단 모두 되살려 restored에 담습니다. 꼭 지워야 하는지는 runWatched가 목록을 보여 주고 한 번만 묻습니다.
    async close(){
      const records=[],renamed=[],restored=[],kept=[],swapped=[],replaced=new Set();
      for(const file of early){
        const now=await fs.stat(file.path).catch(()=>null);
        if(!now||now.size!==file.size||now.mtimeMs!==file.mtimeMs)records.push({path:file.path,copy:file.copy});
      }
      for(const entry of await lines(path.join(store,'기록.jsonl'))){
        if(entry.act==='rename'){renamed.push(entry);continue;}
        // 파일을 지운 자리에 같은 이름의 폴더가 생기면 되살릴 자리가 없습니다. 사본을 따로 남기고 알립니다(옮기던 사진이 이렇게 사라진 일이 있었습니다).
        if(entry.act==='delete'&&entry.copy&&(await fs.stat(entry.path).catch(()=>null))?.isDirectory()){swapped.push({path:entry.path,kept:await changes.keepWhole(entry.copy,path.basename(entry.path))});continue;}
        if(entry.act!=='delete-folder'){if(entry.path)records.push({path:entry.path,copy:entry.copy||null});continue;}
        if(!entry.copy||!await fs.stat(entry.copy).catch(()=>null))continue;
        const now=await fs.stat(entry.path).catch(()=>null),inside=now?.isDirectory()?await changes.filesIn(entry.path,1):[];
        // 지운 자리에 새 파일이 든 폴더가 생겼으면(다시 빌드한 dist처럼) 바꿔 놓은 것이므로 되돌리지 않고 예전 파일만 보관합니다.
        if(now&&(inside===null||inside.length||!now.isDirectory())){
          const old=await changes.filesIn(entry.copy);
          if(!old)kept.push(await changes.keepWhole(entry.copy,path.basename(entry.path)));
          else for(const file of old){const at=path.join(entry.path,path.relative(entry.copy,file));records.push({path:at,copy:file});replaced.add(path.resolve(at).toLowerCase());}
          continue;
        }
        if(now)await fs.rm(entry.path,{recursive:true,force:true}); // 비어 있는 새 폴더
        await changes.moveFolder(entry.copy,entry.path);restored.push(path.resolve(entry.path));
      }
      let changed=records.length?await changes.settle(records):[];
      // 이름 바꾸기·옮기기·압축처럼 같은 내용의 파일이 다른 곳에 새로 생긴 것은 지운 것이 아닙니다.
      const moved=new Set(changed.filter(file=>file.status!=='deleted').map(file=>file.after));
      const back=await changes.bringBack(changed.filter(file=>file.status==='deleted'&&!moved.has(file.before)&&!replaced.has(file.path.toLowerCase())).map(file=>file.path));
      changed=changed.filter(file=>!back.includes(file.path));
      // 폴더째 되살린 것 안의 파일은 따로 적지 않습니다.
      const whole=[...restored];restored.push(...back.filter(file=>!whole.some(folder=>under(folder,file))));
      const stops=await lines(path.join(store,'막음.jsonl'));
      await fs.rm(store,{recursive:true,force:true}).catch(()=>{});
      return {changed,stops,renamed,restored,kept,swapped};
    }
  };
}
// 지우기 승인 카드의 글: 무엇이 지워지는지 그대로 보여 줍니다.
export async function describeRemoval(paths,{root='',changes,limit=12}={}){
  const rows=[];
  for(const item of paths.slice(0,limit)){
    const info=await fs.lstat(item).catch(()=>null);
    if(!info?.isDirectory()){rows.push('- '+shown(root,item)+(info?' ('+size(info.size)+')':''));continue;}
    const inside=await changes.filesIn(item);
    rows.push('- '+shown(root,item)+' 폴더 전체 ('+(inside?'파일 '+inside.length+'개':'파일 2,000개 이상')+')');
  }
  if(paths.length>limit)rows.push('- 그 밖에 '+(paths.length-limit)+'개');
  return ['원래 있던 파일을 지우려고 합니다. 승인하기 전에는 지우지 않습니다.','',...rows,'','지우기 전에 사본을 남기므로, 채팅의 실행 취소로 되돌릴 수 있어요.'].join('\n');
}

const KINDS={write:'작업 폴더 밖에 쓰기',delete:'작업 폴더 밖의 파일 지우기',run:'다른 프로그램 실행',network:'인터넷으로 보내기나 이 PC 안쪽 연결',registry:'Windows 설정 바꾸기',ask:'앱이 모르는 명령'};
const WAYS={
  write:'결과는 작업 폴더나 임시 폴더에 저장하세요.',
  delete:'작업 폴더 밖의 파일은 그대로 두고 진행하세요.',
  run:'파일을 창으로 여는 일은 open_file 도구로, 다른 프로그램은 run에서 그 명령만 따로 실행하세요.',
  network:'웹 페이지는 web_read나 GET 요청으로 읽으세요.',
  registry:'Windows 설정은 바꾸지 말고 진행하세요.',
};
const size=bytes=>bytes<1024?bytes+'B':bytes<1048576?(bytes/1024).toFixed(1)+'KB':(bytes/1048576).toFixed(1)+'MB';
const shown=(root,file)=>root&&under(root,file)?path.relative(root,file):file;
export const stopText=stop=>(KINDS[stop.kind]||stop.kind)+': '+stop.target;
// 모델이 읽는 글: 무엇이 바뀌었고 무엇을 막았는지
export function guardNote({changed=[],stops=[],renamed=[],restored=[],kept=[],swapped=[]},{root='',failed=false}={}){
  const out=[];
  if(changed.length){
    const names={created:'만듦',modified:'바꿈',deleted:'지움'};
    out.push('[앱이 확인한 파일 변화]',...changed.slice(0,30).map(file=>'- '+(names[file.status]||file.status)+': '+shown(root,file.path)+(file.status==='deleted'?'':' ('+size(file.size)+')')));
    if(changed.length>30)out.push('- 그 밖에 '+(changed.length-30)+'개');
  }
  for(const entry of renamed.slice(0,10))out.push('- 옮김: '+shown(root,entry.path)+(entry.to?' → '+shown(root,entry.to):''));
  if(restored.length)out.push('[앱이 되살린 파일] 원래 있던 파일이 지워져 되돌려 놓았습니다: '+restored.slice(0,10).map(file=>shown(root,file)).join(', ')+(restored.length>10?' 외 '+(restored.length-10)+'개':'')+'. '+(failed?'명령을 고쳐 다시 실행하세요.':'지우지 않고도 할 수 있으면 그대로 두고 진행하세요. 사용자가 부탁한 일에 꼭 필요하면 같은 명령을 다시 실행하세요. 그때 목록을 보여 주고 사용자에게 한 번만 확인받습니다.'));
  for(const file of swapped)out.push('[사본 보관] 파일 '+shown(root,file.path)+'을(를) 지우고 같은 이름의 폴더를 만들었습니다. 지운 파일은 여기에 남겼으니 사용자에게 알리세요: '+file.kept);
  if(kept.length)out.push('[사본 보관] 파일이 많아 통째로 옮겨 두었습니다: '+kept.join(', '));
  // 끝까지 잘 끝났는데 라이브러리가 제 설정 파일을 못 쓴 정도는 알리지 않습니다.
  const told=failed?stops:stops.filter(stop=>stop.kind!=='write'||!/[\\/](?:AppData|site-packages|dist-packages|ProgramData|\.config|\.local)[\\/]/i.test(stop.target));
  if(told.length){
    const unique=[...new Map(told.map(stop=>[stop.kind+stop.target,stop])).values()].slice(0,6);
    out.push('[앱이 막은 일] '+unique.map(stopText).join(' / '),'(해결 방법) '+[...new Set(unique.map(stop=>WAYS[stop.kind]).filter(Boolean))].join(' ')+' 사용자가 부탁한 일이라 꼭 그렇게 해야 하면 그 일만 하는 명령을 다시 실행하세요. 그때는 사용자에게 확인을 받습니다.');
  }
  return out.length?'\n\n'+out.join('\n'):'';
}
// 꼭 물어야 할 때의 승인 카드 글
export function describeStop(stop,{thought=''}={}){
  const files=stop.kind==='write'||stop.kind==='delete';
  const why=String(thought||'').replace(/\s+/g,' ').trim();
  return {title:({write:'작업 폴더 밖 저장 승인',delete:'파일 삭제 승인',run:'프로그램 실행 승인',network:'인터넷 전송 승인',registry:'Windows 설정 변경 승인'})[stop.kind]||'작업 승인',
    message:[({write:'작업 폴더 밖에 있는 파일을 만들거나 바꾸려고 합니다.',delete:'작업 폴더 밖에 있는 파일을 지우려고 합니다.',run:'다른 프로그램을 실행하려고 합니다.',network:'인터넷으로 자료를 보내거나 이 PC 안쪽 주소에 연결하려고 합니다.',registry:'Windows 설정(레지스트리)을 바꾸려고 합니다.'})[stop.kind]||'확인이 필요한 일을 하려고 합니다.',
      '','대상: '+stop.target,...(why&&why!=='자율 실행'&&/[가-힣]/.test(why)?['에이전트가 밝힌 이유: '+why.slice(0,160)]:[]),'',
      files?'바꾸기 전에 사본을 남기므로, 채팅의 실행 취소로 되돌릴 수 있어요. 부탁한 일과 다르면 거부하세요.':'부탁한 일과 맞으면 승인하고, 아니면 거부하세요. 거부해도 다른 방법으로 계속합니다.'].join('\n')};
}
