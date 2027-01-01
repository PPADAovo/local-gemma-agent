// 폴더 정리: 파일을 종류별 폴더로 옮기고, 내용이 완전히 같은 파일은 따로 모읍니다 (2026-12-22).
// 모델이 매번 PowerShell을 새로 짜면 글자 하나만 틀려도 여러 번 실패했습니다. 지우거나 덮어쓰지 않고 옮기기만 하며, 기록으로 되돌릴 수 있습니다.
import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';

const KINDS=[
  ['이미지',/\.(?:png|jpe?g|gif|webp|bmp|heic|svg|tiff?|ico|psd|ai)$/i],
  ['문서',/\.(?:docx?|hwpx?|pdf|txt|md|rtf|odt|pptx?|show|epub)$/i],
  ['표',/\.(?:xlsx?|xlsm|csv|tsv|cell|ods)$/i],
  ['영상',/\.(?:mp4|mov|avi|mkv|wmv|webm|m4v|flv)$/i],
  ['음악',/\.(?:mp3|m4a|wav|flac|ogg|aac|wma)$/i],
  ['압축파일',/\.(?:zip|7z|rar|tar|gz|alz|egg|iso)$/i],
  ['프로그램',/\.(?:exe|msi|msix|appx|apk|dmg|bat|cmd)$/i],
  ['코드',/\.(?:[cm]?js|tsx?|jsx|py|java|cs|cpp|c|h|html?|css|json|xml|ya?ml|ipynb|ps1|sh)$/i],
];
export const kindOf=name=>KINDS.find(([,pattern])=>pattern.test(name))?.[0]||'기타';
const SKIP=/^(?:desktop\.ini|thumbs\.db|\.ds_store|~\$.*|.*\.(?:crdownload|part|partial|tmp|lnk|url))$/i;
const PROJECT=/^(?:package\.json|\.git|node_modules|\.venv|pyproject\.toml|.*\.(?:sln|csproj|prproj|aep)|build\.gradle|AndroidManifest\.xml|index\.html)$/i;
const hashOf=file=>new Promise((ok,no)=>{const h=createHash('sha256');createReadStream(file).on('data',d=>h.update(d)).on('error',no).on('end',()=>ok(h.digest('hex')));});
async function freeName(dir,name){
  const {name:stem,ext}=path.parse(name);
  for(let n=0;n<1000;n++){
    const file=path.join(dir,n?stem+' ('+(n+1)+')'+ext:name);
    if(!await fs.lstat(file).catch(()=>null))return file;
  }
  throw Error('같은 이름이 너무 많아 옮기지 않았습니다: '+name);
}
// 원본으로 남길 것: "(1)", "복사본" 같은 표시가 없는 이름을 먼저, 그다음 오래된 파일.
const copyMark=name=>/\(\d+\)(?=\.[^.]*$|$)|복사본|사본|\bcopy\b/i.test(name)?1:0;
export async function organizeFolder(dir,{by='kind',duplicates=true,logDir='',checkPath=file=>file}={}){
  const stat=await fs.lstat(dir);
  if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('폴더가 아닙니다: '+dir);
  const entries=await fs.readdir(dir,{withFileTypes:true});
  const project=entries.find(e=>PROJECT.test(e.name));
  if(project)throw Error('프로그램 프로젝트 폴더로 보여 정리하지 않았습니다("'+project.name+'" 있음). 파일을 옮기면 프로그램이 깨질 수 있습니다.');
  const files=[],left=[];
  for(const e of entries){
    if(!e.isFile())continue;
    if(SKIP.test(e.name)){left.push(e.name);continue;}
    const full=checkPath(path.join(dir,e.name)),info=await fs.stat(full);
    files.push({name:e.name,full,size:info.size,time:info.mtimeMs});
  }
  if(!files.length)return {moves:[],duplicates:[],left,folders:entries.filter(e=>e.isDirectory()).map(e=>e.name),report:'옮길 파일이 없습니다. 이미 정리된 폴더입니다: '+dir};
  if(files.length>5000)throw Error('파일이 5,000개를 넘어 한 번에 정리하지 않았습니다.');
  const extra=new Map();
  if(duplicates){
    const sizes=new Map();for(const f of files)sizes.set(f.size,[...(sizes.get(f.size)||[]),f]);
    for(const group of sizes.values()){
      if(group.length<2||group[0].size===0)continue;
      const same=new Map();for(const f of group){const key=await hashOf(f.full);same.set(key,[...(same.get(key)||[]),f]);}
      for(const twins of same.values())if(twins.length>1){
        twins.sort((a,b)=>copyMark(a.name)-copyMark(b.name)||a.name.length-b.name.length||a.time-b.time);
        for(const f of twins.slice(1))extra.set(f,twins[0].name);
      }
    }
  }
  const moves=[],failed=[];
  for(const f of files){
    const folder=extra.has(f)?'중복파일':by==='extension'?(path.extname(f.name).slice(1).toLowerCase()||'확장자없음_파일'):kindOf(f.name);
    try{
      const parent=checkPath(path.join(dir,folder));await fs.mkdir(parent,{recursive:true});
      const to=checkPath(await freeName(parent,f.name));
      await fs.rename(checkPath(f.full),to);
      if((await fs.stat(to)).size!==f.size)throw Error('옮긴 뒤 크기가 다릅니다');
      moves.push({from:f.full,to,folder});
    }catch(error){failed.push(f.name+' ('+String(error?.code||error?.message||error).slice(0,60)+')');}
  }
  let record='';
  if(logDir&&moves.length){await fs.mkdir(logDir,{recursive:true});record=path.join(logDir,'폴더정리-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json');await fs.writeFile(record,JSON.stringify({dir,moves},null,1));}
  const by_=new Map();for(const m of moves)by_.set(m.folder,[...(by_.get(m.folder)||[]),path.basename(m.to)]);
  const others=by_.get('기타')?.filter(n=>!path.extname(n))||[];
  const report=['폴더 정리 결과: '+dir,'옮긴 파일 '+moves.length+'개 / 전체 '+files.length+'개 (지운 파일 없음)',
    ...[...by_].map(([folder,names])=>'- '+folder+' ('+names.length+'개): '+names.slice(0,30).join(', ')+(names.length>30?' 외 '+(names.length-30)+'개':'')),
    ...(extra.size?['내용이 완전히 같은 파일: '+[...extra].map(([f,original])=>f.name+' = '+original).join(', ')]:duplicates?['내용이 완전히 같은 파일은 없습니다.']:[]),
    ...(others.length?['확장자가 없어 종류를 알 수 없는 파일(기타): '+others.join(', ')]:[]),
    ...(left.length?['그대로 둔 파일(바로가기·받는 중·시스템 파일): '+left.join(', ')]:[]),
    ...(failed.length?['옮기지 못한 파일: '+failed.join(', ')]:[]),
    '되돌리려면 같은 폴더에 organize_folder undo=true'].join('\n');
  return {moves,duplicates:[...extra].map(([f,original])=>({name:f.name,original})),left,failed,record,report};
}
// 요청에 나온 폴더의 정확한 위치 (2026-12-23). 작은 모델은 작업 폴더에 있는 "받은파일 폴더"를 다운로드와 문서에서만 찾다가 포기했습니다.
// 작업 폴더(와 그 한 단계 아래)를 먼저 보고, 없으면 바탕화면·문서·다운로드에서 같은 이름을 찾습니다. "A 폴더 안의 B 폴더"의 B는 A 안에서만 찾습니다.
const COMMON=/^(?:이|그|저|새|빈|위|아래|하위|상위|작업|현재|해당|같은|다른|각|각각|모든|전체|임시|결과|종류별|확장자별|날짜별|월별|대상|원래|원본|여러|어느|어떤|무슨|특정|공유|내|제|개인|다운로드|바탕화면|화면|문서|사진|휴지통|홈|루트|프로젝트|중복|중복파일|이미지|표)$/;
export async function namedFolders(text,{root='',places=[]}={}){
  const found=[],seen=new Set();let last=null;
  const isDir=dir=>fs.stat(dir).then(info=>info.isDirectory(),()=>false);
  for(const match of String(text||'').matchAll(/(?:["'“‘「]([^"'”’」\n]{1,80})["'”’」]|([^\s"'“”‘’「」(),:]{1,60}?))\s*(?:폴더|디렉터리|디렉토리)/g)){
    const name=(match[1]||match[2]).trim().replace(/[\\/]+$/,''),end=match.index+match[0].length;
    if(!name||COMMON.test(name)||/[<>:"|?*]|^\.{1,2}$/.test(name)||path.isAbsolute(name))continue;
    const nested=last&&/^\s*(?:안의|안에\s*있는|안에서|안|속의|속|의|밑의|아래의|내의|내)?\s*$/.test(String(text).slice(last.end,match.index));
    let hits=[];
    if(nested){const dir=path.join(last.path,name);if(await isDir(dir))hits=[dir];}
    else{
      if(root){
        const direct=path.join(root,name);
        if(await isDir(direct))hits=[direct];
        else for(const entry of (await fs.readdir(root,{withFileTypes:true}).catch(()=>[])).filter(e=>e.isDirectory()&&!/^\.|^node_modules$/.test(e.name)).slice(0,200)){
          const deeper=path.join(root,entry.name,name);if(await isDir(deeper))hits.push(deeper);
        }
      }
      if(!hits.length)for(const place of places){const dir=path.join(place,name);if(await isDir(dir))hits.push(dir);}
    }
    if(!hits.length)continue;
    last={path:hits[0],end};
    const key=hits.join('|');if(seen.has(key))continue;seen.add(key);
    found.push({name,paths:hits.slice(0,3)});
    if(found.length>=4)break;
  }
  return found;
}
// 요청에 나온 파일의 정확한 위치 (2026-12-23, 초안: 제미나이). 작은 모델이 작업 폴더에 있는 "서버로그.txt"를 찾겠다고 C 드라이브 전체를 네 번 뒤지느라 7분을 썼습니다.
// 실제로 있는 파일만 돌려줍니다(앞으로 만들 "합계.txt"는 빠짐). 작업 폴더 → 그 한 단계 아래 → 바탕화면·문서·다운로드 순서로 보고, 더 깊이 훑지는 않습니다.
// "장보기.txt로 저장해줘"처럼 만들 파일의 이름이면, 작업 폴더 밖에 있는 같은 이름의 파일을 알려 주지 않습니다. 알려 주면 내 문서의 옛 파일에 덮어씁니다(2026-12-23 자가시험).
const OUTPUT=/^["'”’」`]?\s*(?:이?라는\s*(?:이름|파일)\S*\s*|(?:으로|로)\s*|에(?:다가|다)?\s*)(?:새로\s*|따로\s*|숫자만\s*|결과를?\s*)?(?:저장|만들|뽑|빼|내보|박|적|써|쓰|남겨|기록|떠|해\s*(?:줘|놔|둬|주)|바꿔|바꾸|변경|옮겨|복사|ㄱ)/;
const NAME_END=/\.(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{1,10}$/;
function nameCandidates(text){
  const blank=found=>' '.repeat(found.length),groups=[];
  // 주소·이메일·절대 경로는 파일 이름으로 보지 않습니다(절대 경로는 이미 정확함).
  let rest=text.replace(/\b(?:https?:\/\/|www\.)[^\s"'<>]+|[\w.%+-]+@[\w-]+(?:\.[\w-]+)+/gi,blank).replace(/(?:\b[A-Za-z]:[\\/]|\\\\)[^\s"'<>|*?]+/g,blank);
  rest=rest.replace(/"([^"\n]{1,160})"|'([^'\n]{1,160})'|“([^”\n]{1,160})”|‘([^’\n]{1,160})’|「([^」\n]{1,160})」|`([^`\n]{1,160})`/g,(whole,...parts)=>{
    const name=parts.slice(0,6).find(part=>part!==undefined).trim();
    if(!NAME_END.test(name))return whole;
    groups.push({at:parts[6],names:[name],output:OUTPUT.test(text.slice(parts[6]+whole.length,parts[6]+whole.length+30))});return blank(whole);
  });
  for(const match of rest.matchAll(/[^\s"'`“”‘’「」,;:!?<>|*]+\.(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{1,10}(?![\w.*])/g)){
    // "2025 매출 정리.xlsx"처럼 띄어 쓴 이름: 앞 낱말을 붙인 긴 이름부터 봅니다.
    const before=(rest.slice(Math.max(0,match.index-120),match.index).split(/["'`“”‘’「」,;:!?<>|*\n]/).pop()||'').split(/\s+/).filter(Boolean),names=[];
    if(/\s$/.test(rest.slice(0,match.index)))for(let count=Math.min(3,before.length);count>0;count--)names.push(before.slice(-count).join(' ')+' '+match[0]);
    names.push(match[0]);
    const bare=match[0].replace(/^[([{]+/,'');if(bare!==match[0]&&bare)names.push(bare);
    groups.push({at:match.index,names,output:OUTPUT.test(text.slice(match.index+match[0].length,match.index+match[0].length+30))});
  }
  return groups.sort((a,b)=>a.at-b.at).map(group=>({...group,names:group.names.filter(name=>!/[*?<>|"]|(?:^|[\\/])\.\.(?:[\\/]|$)|^[\\/]/.test(name))}));
}
export async function namedFiles(text,{root='',places=[]}={}){
  const found=[],seen=new Set();let below=null;
  const isFile=file=>fs.stat(file).then(info=>info.isFile(),()=>false);
  const locate=async (name,output)=>{
    const part=name.replace(/[\\/]+/g,path.sep),hits=[];
    if(root){
      const direct=path.join(root,part);if(await isFile(direct))return [direct];
      below??=(await fs.readdir(root,{withFileTypes:true}).catch(()=>[])).filter(entry=>entry.isDirectory()&&!/^\.|^node_modules$/i.test(entry.name)).slice(0,200).map(entry=>path.join(root,entry.name));
      for(const dir of below){const file=path.join(dir,part);if(await isFile(file)){hits.push(file);if(hits.length>=3)return hits;}}
    }
    if(!hits.length&&!output)for(const place of places){const file=path.join(place,part);if(await isFile(file)){hits.push(file);if(hits.length>=3)break;}}
    return hits;
  };
  for(const {names,output} of nameCandidates(String(text||'').slice(0,4000)).slice(0,40)){
    for(const name of names){
      const paths=await locate(name,output);if(!paths.length)continue;
      const key=paths.join('|').toLowerCase();if(!seen.has(key)){seen.add(key);found.push({name,paths});}
      break;
    }
    if(found.length>=6)break;
  }
  return found;
}
export async function undoOrganize(dir,logDir,checkPath=file=>file){
  const names=(await fs.readdir(logDir).catch(()=>[])).filter(n=>/^폴더정리-.*\.json$/.test(n)).sort().reverse();
  for(const name of names){
    const file=path.join(logDir,name),saved=JSON.parse(await fs.readFile(file,'utf8'));
    if(path.resolve(saved.dir)!==path.resolve(dir)||saved.undone)continue;
    const moves=saved.moves.map(({from,to})=>({from:checkPath(from),to:checkPath(to)}));
    let back=0;const kept=[];
    for(const m of moves){
      if(await fs.lstat(m.from).catch(()=>null)||!await fs.lstat(m.to).catch(()=>null)){kept.push(path.basename(m.to));continue;}
      await fs.rename(m.to,m.from);back++;
    }
    // 비어 있는 정리용 폴더만 치웁니다(rmdir은 안에 파일이 있으면 실패하므로 내용을 지우지 않음).
    for(const folder of new Set(moves.map(m=>path.dirname(m.to))))await fs.rmdir(checkPath(folder)).catch(()=>{});
    await fs.writeFile(file,JSON.stringify({...saved,undone:true},null,1));
    return '정리를 되돌렸습니다: '+back+'개를 원래 자리로 옮김'+(kept.length?' · 옮기지 못한 파일(이동했거나 같은 이름이 있음): '+kept.join(', '):'');
  }
  throw Error('이 폴더를 정리한 기록이 없습니다: '+dir);
}
