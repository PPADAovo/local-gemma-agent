// 채팅 작업을 시작할 때 "파일과 폴더 접근을 승인할까요?" 카드가 꼭 필요한지 정합니다. (초안: 제미나이, 검토·수정: Claude)
// 위치를 못 찾았다고 사용자에게 폴더를 골라 달라고 하지 않습니다. 앱이 먼저 찾아 보고, 못 찾으면 묻지 않고 시작합니다.
// 묻지 않고 시작한 작업은 예전부터 있던 규칙(삭제, 폴더 밖 수정, 위험한 명령은 그때 한 번 확인)을 그대로 따릅니다.
import path from 'node:path';

const KNOWN_FOLDERS=[
  {re:/바탕\s*화면|데스크\s*톱/,names:['desktop','바탕화면','바탕 화면'],sub:'Desktop',label:'바탕화면'},
  {re:/다운로드|다운\s*받은\s*(?:폴더|파일)|내려\s*받은\s*(?:폴더|파일)/,names:['downloads','다운로드'],sub:'Downloads',label:'다운로드 폴더'},
  {re:/(?:내\s*)?문서\s*(?:폴더|함)/,names:['documents','my documents','문서'],sub:'Documents',label:'문서 폴더'},
  {re:/(?:내\s*)?사진\s*(?:폴더|함)/,names:['pictures','my pictures','사진'],sub:'Pictures',label:'사진 폴더'}
];
// "지우지 말고", "건드리지 마"는 바꾸라는 말이 아닙니다.
const NEGATED=/(?:지우|삭제하?|바꾸|변경하?|수정하?|고치|옮기|이동하?|정리하?|덮어\s*쓰|건드리|손대)지?\s*(?:는\s*|도\s*)?(?:말|마(?![가-힣])|마라|마세요|않|금지)/g;
// 폴더는 정리도 바꾸는 일이고, 파일은 그 파일 자체를 고치는 말만 바꾸는 일로 봅니다. "매출.xlsx를 표로 정리해줘"는 읽고 새로 만드는 일입니다.
const FILE_CHANGE=/고쳐|고치|수정|편집|변경|바꿔|바꾸|옮겨|옮기|이동|리네임|삭제|지워|지우|제거|추가|덮어\s*쓰|채워|채우|넣어/;
const FOLDER_CHANGE=/고쳐|고치|수정|편집|변경|바꿔|바꾸|정리|분류|나눠|옮겨|옮기|이동|리네임|삭제|지워|지우|비워|치워|제거|추가|저장|변환|합쳐|병합|정렬/;

function norm(p){
  if(!p||typeof p!=='string')return '';
  const full=path.win32.resolve(p.trim()),root=path.win32.parse(full).root;
  return full.toLowerCase()===root.toLowerCase()?root:full.replace(/\\+$/,'');
}
const key=p=>norm(p).toLowerCase();
export function isUnder(child,parent){
  const c=key(child),p=key(parent);
  if(!c||!p)return false;
  return c===p||c.startsWith(p.endsWith('\\')?p:p+'\\');
}
// 드라이브 전체나 사용자 폴더 전체를 한 번에 열어 주는 승인은 만들지 않습니다.
function tooWide(target,home){
  const full=norm(target);
  return !full||full.toLowerCase()===path.win32.parse(full).root.toLowerCase()||!!home&&isUnder(home,full);
}
export function changes(request,kind='file'){
  const text=String(request||'').replace(NEGATED,' ');
  return (kind==='folder'?FOLDER_CHANGE:FILE_CHANGE).test(text);
}
const permissionsFor=(request,kind)=>changes(request,kind)?['read','write']:['read'];

function knownFolders(request,{places,home,exists}){
  const found=[];
  for(const spec of KNOWN_FOLDERS){
    if(!spec.re.test(request))continue;
    const seen=new Map();
    const look=dir=>{const full=norm(dir);if(full&&exists(full)==='folder')seen.set(full.toLowerCase(),full);};
    for(const place of places)if(spec.names.includes(path.win32.basename(norm(place)).toLowerCase()))look(place);
    if(!seen.size&&home)look(path.win32.join(home,spec.sub));
    if(seen.size!==1)return null; // 하나로 정할 수 없으면 묻지 않고 시작합니다.
    found.push({path:[...seen.values()][0],kind:'folder',reasons:['요청에 나온 '+spec.label]});
  }
  return found;
}

function merge(list){
  const byKey=new Map();
  for(const item of list){
    if(!item?.path)continue;
    const full=norm(item.path),k=full.toLowerCase(),old=byKey.get(k)??{path:full,kind:'file',permissions:new Set(),reasons:new Set()};
    if(item.kind==='folder')old.kind='folder';
    for(const p of item.permissions?.length?item.permissions:['read'])old.permissions.add(p);
    for(const r of item.reasons??[])if(r)old.reasons.add(r);
    byKey.set(k,old);
  }
  const all=[...byKey.values()],folders=all.filter(c=>c.kind==='folder');
  return all.filter(c=>{
    const parent=c.kind==='file'&&folders.find(f=>isUnder(c.path,f.path));
    if(!parent)return true;
    // 파일을 품은 폴더가 이미 있으면 그 폴더 하나로 보여 줍니다. 권한은 넓히지 않게 파일이 쓰기이고 폴더가 읽기면 따로 둡니다.
    if([...c.permissions].some(p=>!parent.permissions.has(p)))return true;
    for(const r of c.reasons)parent.reasons.add(r);
    return false;
  }).map(c=>({path:c.path,kind:c.kind,permissions:[...c.permissions].sort(),reasons:[...c.reasons]}));
}

export async function decideStart({request='',permission='auto',workspace='',project='',home='',attachments=[],places=[],plan,namedFiles,namedFolders,exists=()=>''}={}){
  const go=why=>({ask:false,why});
  if(permission==='full')return go('모두 승인 모드여서 묻지 않고 시작합니다.');
  const first=await plan?.({request,projectRoot:project||undefined,defaultWorkspace:workspace,attachments})??{};
  let list=Array.isArray(first.candidates)?[...first.candidates]:[];
  if(!list.length&&!first.needsLocation)return go('승인할 위치가 없습니다.');
  if(first.needsLocation){
    const known=knownFolders(String(request),{places,home,exists});
    if(!known)return go('말한 폴더를 하나로 정할 수 없어 바로 시작합니다.');
    const options={root:project||workspace,places};
    const [folders,files]=await Promise.all([namedFolders?.(request,options)??[],namedFiles?.(request,options)??[]]);
    const extra=known.map(item=>({...item,permissions:permissionsFor(request,'folder')}));
    for(const [kind,items] of [['folder',folders],['file',files]])for(const item of items??[]){
      const paths=(item?.paths??[]).filter(p=>exists(p)===kind);
      if(paths.length!==1)return go((kind==='folder'?'폴더':'파일')+' "'+(item?.name??'')+'"의 위치를 하나로 정할 수 없어 바로 시작합니다.');
      extra.push({path:paths[0],kind,permissions:permissionsFor(request,kind),reasons:['앱이 찾은 '+(kind==='folder'?'폴더':'파일')+': '+item.name]});
    }
    if(!extra.length)return go('요청한 파일과 폴더의 위치를 아직 몰라 바로 시작합니다.');
    list.push(...extra);
  }
  if(list.some(c=>tooWide(c.path,home)))return go('드라이브 전체나 사용자 폴더 전체는 한 번에 승인받지 않습니다.');
  const candidates=merge(list);
  if(!candidates.length)return go('승인할 위치가 없습니다.');
  if(permission==='confirm')return {ask:true,candidates,why:'승인 요청 모드여서 쓸 파일과 폴더를 한 번에 확인합니다.'};
  // 나 대신 승인: 작업 폴더 밖에 원래 있던 것을 바꿀 때만 한 번 묻습니다. 읽기와 새 파일 만들기는 묻지 않습니다.
  const outside=c=>c.permissions.includes('write')&&exists(c.path)&&!(workspace&&isUnder(c.path,workspace))&&!(project&&isUnder(c.path,project));
  // 폴더 안에 새 파일만 만드는 일은 원래 있던 것을 바꾸는 일이 아닙니다.
  const altering=c=>outside(c)&&(c.kind==='file'||changes(String(request).replace(/저장|추가|변환/g,' '),'folder'));
  return candidates.some(altering)?{ask:true,candidates,why:'작업 폴더 밖에 있는 것을 바꾸는 일이라 한 번 확인합니다.'}:go('작업 폴더 안이거나 읽기, 새 파일 만들기라 묻지 않고 시작합니다.');
}
