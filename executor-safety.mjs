import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const within=(base,file)=>{const rel=path.relative(path.resolve(base),path.resolve(file));return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));};
export async function selectedProjectRoot(defaultRoot,selected){
  if(!selected)return defaultRoot;
  const full=await fsp.realpath(selected);
  if(!(await fsp.stat(full)).isDirectory())throw Error('선택한 프로젝트가 폴더가 아닙니다.');
  return full;
}
function assertUnprotectedPath(full,home,protectedRoots){
  if(protectedRoots.some(base=>within(base,full)))throw Error('앱 복구 기록은 일반 파일 도구로 다룰 수 없는 보호 경로입니다.');
  const rel=path.relative(home,full);
  if(/^(\.ssh|\.gnupg|\.aws|\.azure|\.kube|AppData[\\/](Roaming[\\/]Microsoft[\\/](Credentials|Protect|Crypto)|Local[\\/]Microsoft[\\/]Credentials)|AppData[\\/]Local[\\/](Google|Microsoft[\\/]Edge)[\\/].*User Data)([\\/]|$)/i.test(rel))throw Error('보안상 이 폴더는 다룰 수 없습니다.');
}
function assertUnlinkedPath(full){
  let current=path.parse(full).root;
  for(const part of full.slice(current.length).split(path.sep).filter(Boolean)){
    current=path.join(current,part);let stat;
    try{stat=fs.lstatSync(current);}catch(error){if(error.code==='ENOENT')break;throw error;}
    if(stat.isSymbolicLink()||(stat.isFile()&&stat.nlink>1))throw Error('연결 파일·폴더는 지원하지 않습니다. 실제 경로를 선택하세요.');
  }
}

const grantPolicies = new WeakMap();

function scopedPath(file) {
  const full = path.resolve(file);
  if (path.sep === '\\') {
    const root = path.parse(full).root;
    const parts = full.slice(root.length).split(path.sep);
    const deviceName = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:[. ]|$)/i;
    if (root.startsWith('\\\\?\\') || root.startsWith('\\\\.\\') ||
        parts.some(part => /[. ]$|:/.test(part) || deviceName.test(part))) {
      throw Error('일반 파일 또는 폴더 경로를 지정하세요.');
    }
  }
  return full;
}

function realPathForAccess(full) {
  const missingParts = [];
  let current = full;
  for (;;) {
    let actual;
    try {
      actual = fs.realpathSync.native(current);
    } catch (error) {
      const parent = path.dirname(current);
      if (error.code !== 'ENOENT' || parent === current) throw error;
      missingParts.push(path.basename(current));
      current = parent;
      continue;
    }
    if (missingParts.length && !fs.statSync(actual).isDirectory()) {
      throw Error('새 파일의 상위 경로는 폴더여야 합니다.');
    }
    return path.join(actual, ...missingParts.reverse());
  }
}

function assertUnprotectedPaths(full, actual, {home, protectedRoots}) {
  assertUnprotectedPath(full, home, protectedRoots);
  assertUnprotectedPath(actual, realPathForAccess(path.resolve(home)),
    protectedRoots.map(base => realPathForAccess(path.resolve(base))));
}

export function createFolderGrant({taskId, folders, home, protectedRoots = []}) {
  if (typeof taskId !== 'string' || !taskId.trim() || !Array.isArray(folders)) {
    throw Error('작업 ID와 승인할 폴더 목록이 필요합니다.');
  }
  const policy = {home: path.resolve(home), protectedRoots: protectedRoots.map(base => path.resolve(base))};
  const actualHome = realPathForAccess(policy.home);
  const approvedFolders = folders.map(({path: folder, permission, kind = 'folder', allowMissing = false, readable = true}) => {
    if (permission !== 'read' && permission !== 'write') throw Error('읽기 또는 쓰기 권한을 지정하세요.');
    const full = scopedPath(folder);
    assertUnlinkedPath(full);
    const actual = allowMissing && permission === 'write' ? realPathForAccess(full) : fs.realpathSync.native(full);
    if (actual === path.parse(actual).root || within(full, policy.home) || within(actual, actualHome)) {
      throw Error('홈 전체 또는 드라이브 루트는 승인할 수 없습니다.');
    }
    assertUnprotectedPaths(full, actual, policy);
    const stat = fs.statSync(actual,{throwIfNoEntry:false});
    if (stat && !(kind === 'file' ? stat.isFile() : stat.isDirectory())) throw Error('승인한 경로의 파일·폴더 종류가 바뀌었습니다.');
    return Object.freeze({path: actual, permission, kind, readable});
  });
  const folderGrant = Object.freeze({taskId, folders: Object.freeze(approvedFolders)});
  grantPolicies.set(folderGrant, policy);
  return folderGrant;
}

export function revokeFolderGrant(folderGrant) {
  grantPolicies.delete(folderGrant);
}

export function assertFolderAccess(file, {folderGrant, taskId, operation}) {
  const policy = grantPolicies.get(folderGrant);
  if (!policy || folderGrant.taskId !== taskId) throw Error('이 작업의 폴더 승인이 필요합니다.');
  if (operation !== 'read' && operation !== 'write') throw Error('읽기 또는 쓰기 동작을 지정하세요.');

  const full = scopedPath(file);
  const actual = realPathForAccess(full);
  assertUnprotectedPaths(full, actual, policy);
  // Canonical paths use the on-disk names, including case in case-sensitive directories.
  const allowed = folderGrant.folders.some(folder =>
    (folder.kind === 'folder' ? actual === folder.path || actual.startsWith(folder.path + path.sep) :
      actual === folder.path && (fs.statSync(actual,{throwIfNoEntry:false})?.isFile() ?? true)) &&
    (operation === 'read' ? folder.readable : folder.permission === 'write'));
  if (!allowed) throw Error('작업에서 승인한 폴더 범위 또는 권한을 벗어났습니다.');
  assertUnlinkedPath(full);
  return actual;
}

export function checkedExternalPath(full,{home,projectRoot,protectedRoots=[],folderGrant,taskId,operation}){
  full=path.resolve(full);
  if (folderGrant !== undefined || taskId !== undefined || operation !== undefined) {
    const actual = assertFolderAccess(full, {folderGrant, taskId, operation});
    assertUnprotectedPaths(full, actual, {home, protectedRoots});
    return actual;
  }
  if(!within(home,full)&&!(projectRoot&&within(projectRoot,full)))throw Error('사용자 또는 선택한 프로젝트 폴더 밖의 파일은 다룰 수 없습니다.');
  assertUnprotectedPath(full,home,protectedRoots);
  assertUnlinkedPath(full);
  return full;
}
// 파일 읽기 한 쪽의 글자 수(기본 6,000). 기억 한도가 큰 외부 AI가 직접 판단할 때는 agent.mjs가 크게 바꿉니다.
let readPage=6000;
export function setReadPage(size){readPage=Math.max(1000,Math.min(Math.floor(Number(size)||6000),60000));return readPage;}
export function pageText(text,offset=0){
  if(!/^\d+$/.test(String(offset??0))||!Number.isSafeInteger(Number(offset)))throw Error('읽기 위치는 0 이상의 정수여야 합니다.');
  text=String(text);offset=Number(offset);const content=text.slice(offset,offset+readPage);
  const next=offset+content.length<text.length?offset+content.length:null;
  // 2026-12-08: 큰 파일의 첫 쪽만 읽고 "다 읽었다"고 보고하던 문제 — 남은 분량과 다음 위치를 결과에 직접 적어 둡니다.
  return JSON.stringify(next===null?{offset,total:text.length,next,content}:{offset,total:text.length,next,remaining:text.length-next,
    notice:'아직 끝까지 읽지 않았습니다('+next+'/'+text.length+'자). 파일 전체를 근거로 말하려면 같은 path로 offset='+next+'부터 이어 읽으세요.',content});
}
export function canAutoNote(settings){return settings.memoryEnabled!==false&&settings.autoMemory!==false;}
export function assertWebControl(settings){if(settings.webEnabled===false||settings.webMode==='off'||settings.computerUse===false||settings.disabledApps?.some(a=>/^(?:chrome|google chrome|크롬)$/i.test(a)))throw Error('설정에서 Chrome 또는 인터넷 제어가 꺼져 있습니다.');}
export function turnOutcome(result){return {...(typeof result.complete==='boolean'?{complete:result.complete,needsInput:result.needsInput===true}:{}),events:Array.isArray(result.events)?result.events:[],...(result.undoManifest?{undoManifest:result.undoManifest}:{})};}
export function registerAttachment(map,file,root){
  file=path.resolve(file);map.set(file,file);
  if(within(root,file))map.set(path.relative(root,file),file);
  return file;
}
export async function readAttachmentPrefix(file,limit=48000){
  const handle=await fsp.open(file,'r');
  try{const buffer=Buffer.alloc(limit);const {bytesRead}=await handle.read(buffer,0,limit,0);return new TextDecoder('utf-8').decode(buffer.subarray(0,bytesRead),{stream:true});}
  finally{await handle.close();}
}
// 2026-12-08: -ErrorAction SilentlyContinue·Ignore·0 또는 2>$null로 "오류는 무시"라고 적은 줄은, 접근 못 하는 폴더 몇 개 때문에
// 결과가 다 나왔는데도 "실패(종료 코드 1)"로 보고되던 문제(파일 검색 실패)를 막으려고 PowerShell 오류($?)는 보지 않고
// 프로그램 종료 코드만 확인합니다. 그 밖의 줄은 예전처럼 첫 실패에서 멈춥니다.
// 2026-12-23: 옮기거나 복사할 폴더가 아직 없으면 먼저 만듭니다(지킴이/folder-target.ps1). 없으면 첫 파일이 그 이름의 파일로 바뀝니다.
const MOVES=/(?:^|[^\w-])(?:Move-Item|mv|move|mi|Copy-Item|cp|copy|cpi)(?![\w-])/i,FOLDER_TARGET=fileURLToPath(new URL('./지킴이/folder-target.ps1',import.meta.url)).replaceAll("'","''");
export function powerShellCommand(command){
  const body=Buffer.from(command,'utf8').toString('base64');
  const merged=command.includes('2>&1')?`. ([scriptblock]::Create([IO.File]::ReadAllText('${fileURLToPath(new URL('./지킴이/native-output.ps1',import.meta.url)).replaceAll("'","''")}',[Text.Encoding]::UTF8)));
$gemmaChecked=[Management.Automation.Language.Parser]::ParseInput($gemmaBody,[ref]$gemmaTokens,[ref]$gemmaErrors);
foreach($edit in (Get-GemmaNativeEdits $gemmaChecked | Sort-Object {$_.At},{$_.Kind},{$_.Far} -Descending)){$gemmaBody=$gemmaBody.Insert($edit.At,$edit.Text)};
`:'';
  const folders=MOVES.test(command)?`try{. ([scriptblock]::Create([IO.File]::ReadAllText('${FOLDER_TARGET}',[Text.Encoding]::UTF8)));$gemmaBody=gemma-folders $gemmaBody}catch{};\n`:'';
  return `[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $OutputEncoding=[Text.UTF8Encoding]::new($false); $PSDefaultParameterValues['*:Encoding']='utf8'; $ProgressPreference='SilentlyContinue'; $ErrorActionPreference='Stop'; $global:LASTEXITCODE=0;
$gemmaBody=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${body}'));
${folders}$gemmaTokens=$null;$gemmaErrors=$null;$gemmaAst=[Management.Automation.Language.Parser]::ParseInput($gemmaBody,[ref]$gemmaTokens,[ref]$gemmaErrors);
if($gemmaErrors.Count){throw $gemmaErrors[0].Message}
$gemmaGuard='; if(-not $?) { $gemmaFailureCode=$LASTEXITCODE; $global:LASTEXITCODE=0; $LASTEXITCODE=0; if($gemmaFailureCode){throw ("명령 실패: 종료 코드 "+$gemmaFailureCode)}; throw "PowerShell 명령 실패" }; if($LASTEXITCODE){$gemmaFailureCode=$LASTEXITCODE; $global:LASTEXITCODE=0; $LASTEXITCODE=0; throw ("프로그램 실패: 종료 코드 "+$gemmaFailureCode)};';
$gemmaSoftGuard='; if($LASTEXITCODE){$gemmaFailureCode=$LASTEXITCODE; $global:LASTEXITCODE=0; $LASTEXITCODE=0; throw ("프로그램 실패: 종료 코드 "+$gemmaFailureCode)};';
$gemmaQuiet='(?i)-(?:ErrorAction|ea)\\s*:?\\s*(?:SilentlyContinue|Ignore|0)\\b|2>\\s*\\$null';
$gemmaEnds=@($gemmaAst.FindAll({param($node) (($node -is [Management.Automation.Language.PipelineAst]) -or ($node -is [Management.Automation.Language.AssignmentStatementAst])) -and (($node.Parent -is [Management.Automation.Language.NamedBlockAst]) -or ($node.Parent -is [Management.Automation.Language.StatementBlockAst]))},$true) | ForEach-Object {[pscustomobject]@{End=$_.Extent.EndOffset;Soft=($_.Extent.Text -match $gemmaQuiet)}} | Sort-Object End -Unique -Descending);
foreach($gemmaEnd in $gemmaEnds){$gemmaBody=$gemmaBody.Insert($gemmaEnd.End,$(if($gemmaEnd.Soft){$gemmaSoftGuard}else{$gemmaGuard}))};
${merged}$global:LASTEXITCODE=0;
& ([scriptblock]::Create($gemmaBody)); if($LASTEXITCODE){exit $LASTEXITCODE}`;
}
