// 클라우드 두뇌의 python 도구가 코드를 실행하는 부분 (2026-12-23, 초안: 제미나이, 검토·수정: Claude).
// 코드를 파일로 넘겨 PowerShell을 거치지 않습니다. 예전에는 python -c "…"를 PowerShell에 실어 따옴표가 깨지거나, 긴 코드가 "spawn ENAMETOOLONG"으로 실패했습니다.
// 이 PC의 파이썬에 필요한 부품(openpyxl 등)이 없으면 uv로 그 부품만 갖춘 임시 환경에서 실행합니다. PC에 설치하거나 설정을 바꾸지 않습니다.
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execModelProcess} from './model-process-lifecycle.mjs';

// import 이름 → 부품 이름. 이 목록에 있는 널리 쓰는 것만 자동으로 갖춥니다.
const PARTS={openpyxl:'openpyxl',pandas:'pandas',PIL:'pillow',numpy:'numpy',matplotlib:'matplotlib',xlsxwriter:'xlsxwriter',docx:'python-docx',pptx:'python-pptx',pypdf:'pypdf',pdfplumber:'pdfplumber',
  reportlab:'reportlab',lxml:'lxml',bs4:'beautifulsoup4',requests:'requests',fitz:'pymupdf',pymupdf:'pymupdf',pypdfium2:'pypdfium2',yaml:'pyyaml',tabulate:'tabulate',seaborn:'seaborn',scipy:'scipy',chardet:'chardet',olefile:'olefile'};
// pandas로 엑셀을 읽고 쓰려면 openpyxl이 따로 있어야 합니다(코드에는 이름이 안 나옴).
export function neededParts(code){
  const need=new Set();
  for(const line of String(code||'').split(/\r?\n/)){
    const m=/^\s*(?:from\s+([\w.]+)\s+import\b|import\s+(.+))/.exec(line);
    if(!m)continue;
    for(const name of (m[1]?[m[1]]:m[2].split('#')[0].split(',')))
      {const top=name.trim().split(/[\s.]/)[0];if(Object.hasOwn(PARTS,top))need.add(top);}
  }
  if(need.has('pandas')&&/read_excel|to_excel|ExcelWriter|\.xlsx/i.test(code))need.add('openpyxl');
  return [...need];
}

const windows=process.platform==='win32';
const isFile=file=>{try{return fsSync.statSync(file).isFile();}catch{return false;}};
function onPath(names,env){
  const out=[];
  for(const name of names)for(const dir of String(env.PATH||env.Path||'').split(path.delimiter))
    if(dir&&!/[\\/]WindowsApps[\\/]?$/i.test(dir)){const file=path.join(dir.replace(/^"|"$/g,''),name);if(isFile(file)&&!out.includes(file))out.push(file);}
  return out;
}
// 이 PC에 있는 파이썬. WindowsApps의 python.exe는 스토어 창을 여는 껍데기라, 진짜로 설치된 흔적이 있을 때만 씁니다.
export function findPythons(env=process.env){
  if(!windows)return onPath(['python3','python'],env).map(command=>({command,args:[]}));
  const found=onPath(['python.exe','python3.exe'],env).map(command=>({command,args:[]}));
  for(const command of onPath(['py.exe'],env))found.push({command,args:['-3']});
  const store=env.LOCALAPPDATA&&path.join(env.LOCALAPPDATA,'Microsoft','WindowsApps');
  try{if(store&&fsSync.readdirSync(store).some(name=>/^PythonSoftwareFoundation\.Python\.3/i.test(name)))found.push({command:path.join(store,'python.exe'),args:[]});}catch{}
  return found;
}
export function findUv(env=process.env){
  const name=windows?'uv.exe':'uv',home=env.USERPROFILE||env.HOME||os.homedir();
  return [path.join(home,'.local','bin',name),path.join(home,'.cargo','bin',name)].find(isFile)||onPath([name],env)[0]||null;
}

const CHECK='import sys,json,importlib.util as u\nprint(json.dumps({"version":sys.version.split()[0],"parts":{n:bool(u.find_spec(n)) for n in sys.argv[1].split(",")}}))';
// 파이썬마다 어떤 부품이 있는지 하루 동안 적어 둡니다(매번 물어보지 않게).
async function inspect(python,{cache,env}){
  let saved={};if(cache)try{saved=JSON.parse(await fs.readFile(cache,'utf8'));}catch{}
  const key=[python.command,...python.args].join(' '),old=saved[key];
  if(old&&Date.now()-old.at<24*3600*1000)return old;
  let row={at:Date.now(),version:'',parts:{}};
  try{const {stdout}=await execModelProcess(python.command,[...python.args,'-c',CHECK,Object.keys(PARTS).join(',')],{env,timeout:15000});row={...row,...JSON.parse(stdout.trim().split('\n').at(-1))};}catch{}
  if(cache)try{await fs.mkdir(path.dirname(cache),{recursive:true});await fs.writeFile(cache,JSON.stringify({...saved,[key]:row}));}catch{}
  return row;
}
export const inspectPython=async python=>{const row=await inspect(python,{cache:null,env:process.env});return {version:row.version,parts:Object.keys(row.parts).filter(name=>row.parts[name])};};
// 필요한 부품이 다 있는 파이썬 → uv(없는 부품만 더함) → 부품이 가장 많은 파이썬 순서로 고릅니다.
export async function choosePython(code,{cache=null,env=process.env,pythons=findPythons(env),uv=findUv(env)}={}){
  const need=neededParts(code);let best=null;
  for(const python of pythons){
    const row=await inspect(python,{cache,env});
    if(!row.version)continue;
    const missing=need.filter(name=>!row.parts[name]);
    if(!missing.length)return {...python,version:row.version,missing,via:'python'};
    if(!best||missing.length<best.missing.length)best={...python,version:row.version,missing,via:'python'};
  }
  if(uv)return {command:uv,args:['run','--quiet','--no-project',...need.flatMap(name=>['--with',PARTS[name]]),'python'],missing:[],via:'uv'};
  if(best)return best;
  throw Object.assign(Error('이 PC에서 파이썬을 찾지 못했습니다. PowerShell(run)이나 analyze_table·make_xlsx·read 도구로 하세요.'),{code:'NO_PYTHON'});
}

export async function runPython({code,root=process.cwd(),env={},cache=null,timeout=30*60*1000,signal,deadline,python=null}){
  const chosen=python||await choosePython(code,{cache});
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ppada-py-')),file=path.join(dir,'코드.py');
  try{
    await fs.writeFile(file,String(code),'utf8');
    // 작업 폴더의 .py도 불러올 수 있게 그 폴더를 찾는 길에 넣습니다.
    const all={...process.env,...env,PYTHONPATH:[env.PYTHONPATH??process.env.PYTHONPATH,root].filter(Boolean).join(path.delimiter),PYTHONIOENCODING:'utf-8',PYTHONUTF8:'1'};
    const out=await execModelProcess(chosen.command,[...chosen.args,file],{cwd:root,env:all,timeout,maxBuffer:16*1024*1024,signal,deadline});
    return {code:0,stdout:out.stdout,stderr:out.stderr,chosen};
  }catch(error){
    if(typeof error?.code!=='number')throw error;
    // 어느 임시 폴더였는지는 뜻이 없으므로 오류 글에서는 파일 이름만 남깁니다.
    return {code:error.code,stdout:String(error.stdout||''),stderr:String(error.stderr||'').replaceAll(file,'코드.py'),chosen};
  }finally{await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});}
}
