import fs from 'node:fs/promises';
import path from 'node:path';

const key = value => value.normalize('NFKC').toLowerCase().replace(/[\s_.-]/g,'');
const projectName = value => key(value).replace(/학사(?:일정)?/g,'academic').replace(/달력|캘린더/g,'calendar');
const entryFiles = ['src/App.tsx','src/App.vue','src/main.tsx','src/main.ts','lib/main.dart','capacitor.config.ts','package.json'];
const skip = /^(?:\.|node_modules$|build$|dist$|bin$|obj$|venv$|__pycache__$|복구기록$|이전버전$|대화기록$|작업로그$)/i;
const source = /\.(?:cs|xaml|tsx?|jsx?|mjs|py|kt|java|html|css|json|xml|dart|swift|cpp|md)$/i;

async function walk(roots, depth, visit){
  const queue=roots.map(dir=>[path.resolve(dir),0]), seen=new Set();
  for(const [dir,level] of queue){
    if(seen.has(dir.toLowerCase()))continue;
    seen.add(dir.toLowerCase());
    const stat=await fs.lstat(dir).catch(e=>{if(e.code!=='ENOENT'&&e.code!=='ENOTDIR')throw e;});
    if(!stat?.isDirectory() || stat.isSymbolicLink())continue;
    const entries=await fs.readdir(dir,{withFileTypes:true});
    await visit(dir,entries);
    if(level<depth)for(const e of entries)if(e.isDirectory()&&!skip.test(e.name))queue.push([path.join(dir,e.name),level+1]);
  }
}

// 같은 이름·같은 파일을 가진 폴더가 여럿일 때 좁히는 순서 (2026-12-03).
// 예전에는 후보가 둘 이상이면 무조건 멈췄습니다. 그래서 파일 전체 경로를 적어 줘도, 앱 폴더 안의 tests·보관 사본이나 다른 곳의 옛 사본 때문에 작업이 시작도 못 했습니다.
// ① 요청에 적힌 전체 경로가 가리키는 후보 ② 이 대화에서 쓰던 폴더 ③ 다른 후보 안에 들어 있는 폴더(tests·보관 사본)는 빼기 ④ 지금 앱의 작업공간이 들어 있는 폴더
// 경로 모양(C:\\…)에 맞는 규칙으로 비교합니다(테스트를 다른 운영체제에서 돌려도 같은 결과).
const flavor=dir=>/^[A-Za-z]:[\\/]/.test(String(dir))?path.win32:path;
const under=(child,parent)=>{const P=flavor(parent),rel=P.relative(parent,child);return rel===''||(!rel.startsWith('..')&&!P.isAbsolute(rel));};
const same=(a,b)=>flavor(a).resolve(a).toLowerCase()===flavor(b).resolve(b).toLowerCase();
export function narrowHits(hits,{input='',previous=null,workspace=''}={}){
  if(hits.length<2)return hits;
  const low=dir=>flavor(dir).resolve(dir).toLowerCase();
  const named=[...String(input).matchAll(/[A-Za-z]:[\\/][^\s"'<>|?*]+/g)].map(m=>m[0].replace(/[.,)\]]+$/,''));
  if(named.length){
    const pointed=hits.filter(dir=>named.some(file=>under(low(file),low(dir))));
    if(pointed.length)return [pointed.sort((a,b)=>b.length-a.length)[0]];
  }
  if(previous){const kept=hits.find(dir=>same(dir,previous));if(kept)return [kept];}
  let left=hits.filter(dir=>!hits.some(other=>!same(other,dir)&&under(low(dir),low(other))));
  if(left.length>1&&workspace){const home=left.filter(dir=>under(low(workspace),low(dir)));if(home.length===1)left=home;}
  return left;
}

// GitHub Pages 주소(https://아이디.github.io/…)를 받으면, git 원격 주소가 그 저장소인 내 컴퓨터 폴더를 찾습니다(2026-12-08:
// "https://ppadaovo.github.io/ 이 사이트 보고 그래픽 시계 코드 고쳐"에서 사이트 코드가 어디 있는지 몰라 사용자에게 되물음).
export async function findPagesRepo(input,roots){
  const pages=String(input||'').match(/https?:\/\/([a-z0-9-]+)\.github\.io(?:\/([A-Za-z0-9._-]+))?/i);
  if(!pages)return null;
  const owner=pages[1].toLowerCase(),repos=[pages[2],pages[1]+'.github.io'].filter(Boolean).map(x=>x.toLowerCase());
  const hits=[];
  await walk(roots,4,async(folder,entries)=>{
    if(!entries.some(e=>e.isDirectory()&&e.name==='.git'))return;
    let config='';try{config=await fs.readFile(path.join(folder,'.git','config'),'utf8');}catch{return;}
    for(const m of config.matchAll(/github\.com[:/]([^/\s]+)\/([^\s/]+?)(?:\.git)?\s*$/gim))
      if(m[1].toLowerCase()===owner&&repos.includes(m[2].toLowerCase())){hits.push({folder,exact:m[2].toLowerCase()===repos[0]});break;}
  });
  hits.sort((a,b)=>Number(b.exact)-Number(a.exact));
  return hits[0]?.folder||null;
}
// 문서·표·메일·검색 같은 생활 요청은 코드 프로젝트가 아닙니다. 모델에게 물어볼 것도 없이 일반 작업으로 넘깁니다
// (2026-12-22: "6_매출.csv 분석해줘"를 코드 작업으로 보고, 같은 이름의 파일이 있는 폴더가 둘이라며 시작도 못 하고 끝남. 판별에만 7초).
const EVERYDAY=/\.(?:csv|tsv|xlsx?|pdf|docx?|hwpx?|pptx?|txt|md|png|jpe?g|webp|zip|mp3|mp4)\b|엑셀|한셀|보고서|견적서?|영수증|계획표|회의록?|메모장|장보기|장볼|지메일|메일|캘린더|일정|날씨|추천|조사|요약|시험\s*문제|다운로드\s*폴더|폴더(?:를|에|의|\s*안)/i;
const DEVELOP=/코드|소스|앱|어플|프로젝트|사이트|홈페이지|웹\s*페이지|프로그램|에이전트|버그|기능|버튼|개발|빌드|배포|디자인|컴포넌트|스크립트|깃|github|repo|\.(?:[cm]?js|[jt]sx?|py|cs|java|kt|html?|css|vue|svelte|json|ps1|xaml|gradle)\b/i;
export const everydayRequest=input=>{const text=String(input||'').replace(/https?:\/\/\S+/g,' ');return EVERYDAY.test(text)&&!DEVELOP.test(text);};
export async function matchWork({input,previousInput="",previous,generate,roots,workspace,timeoutMs=0,log=()=>{}}){
  const followSite=!/https?:\/\//i.test(input) && /(?:이|그|내)\s*사이트|컴퓨터|로컬|^\s*(?:다시\s*)?(?:코드|소스)\s*(?:분석|검토)/.test(input) && /코드|소스/.test(input);
  const hosts=[...String(followSite?previousInput:input).matchAll(/https?:\/\/([a-z0-9-]+)\.(?:vercel\.app|netlify\.app|pages\.dev)(?=[/?#\s]|$)/gi)];
  const request=String(input).replace(/https?:\/\/\S+/gi,'');
  if(hosts.length===1 && /코드|소스|\b(?:source|code)\b/i.test(request) && /찾|분석|검토|내\s*사이트|로컬|local|review|analy/i.test(request)){
    const slug=hosts[0][1].toLowerCase(), candidates=new Map();
    const entries=['package.json','src/App.js','src/App.jsx','src/index.js','src/main.jsx',...entryFiles.slice(0,4),'app/page.tsx','src/app/page.tsx','pages/index.tsx','index.html'];
    await walk(roots,4,async(folder,items)=>{
      if(path.basename(folder).toLowerCase()!==slug)return;
      const files=[];
      for(const rel of entries){
        const [parent]=rel.split('/');
        if(!items.some(e=>e.name===parent && !e.isSymbolicLink()))continue;
        if((await fs.lstat(path.join(folder,rel)).catch(()=>null))?.isFile())files.push(rel);
      }
      if(files.some(f=>f!=='package.json'))candidates.set(folder,files);
    });
    const hits=narrowHits([...candidates.keys()],{input,previous,workspace});
    if(hits.length>1)throw Error('같은 이름의 사이트가 여러 곳에 있습니다. 프로젝트 메뉴에서 선택해 주세요.\n'+hits.join('\n'));
    if(hits.length){
      const dir=hits[0],files=candidates.get(dir);
      return {dir,files,bare:false,sourceFiles:files.slice(0,5)};
    }
  }
  const pagesRepo=await findPagesRepo(input,roots).catch(()=>null);
  if(pagesRepo){
    const files=[];
    await walk([pagesRepo],3,async(folder,entries)=>{for(const e of entries)if(e.isFile()&&/\.(?:html|css|js|mjs|ts|json|md)$/i.test(e.name))files.push(path.relative(pagesRepo,path.join(folder,e.name)));});
    return {dir:pagesRepo,bare:false,files:files.slice(0,12)};
  }
  if(everydayRequest(input)){log('프로젝트 분류 건너뜀 · 문서·생활 요청');return null;}
  const keys=['app','file','topic','continuation','projectTask'];
  const format={type:'object',properties:Object.fromEntries(keys.map((k,i)=>[k,{type:i<3?'string':'boolean'}])),required:keys};
  const payload={format,maxTokens:220,messages:[
    {role:'system',content:'Classify local development work. projectTask=true for working on a named app/project or a source file, including a bare app name and follow-up edits. False for general conversation or operating installed apps. app = exact project name copied from user without particles or generic word 앱, empty if unnamed. file = exact filename mentioned, else empty. topic = one likely English source filename stem for the requested feature, else empty. continuation=true if referring to previous project without naming a new one. Return JSON.'},
    {role:'user',content:JSON.stringify({request:input,previousProject:previous?path.basename(previous):null})}
  ]};
  const started=Date.now();
  log('프로젝트 분류 시작 · 요청: '+String(input||'').slice(0,200));
  let raw;
  if(Number.isFinite(timeoutMs)&&timeoutMs>0){
    const ac=new AbortController();
    const timeoutErr=Object.assign(Error('프로젝트 분류 시간 초과'),{code:'MATCH_WORK_TIMEOUT'});
    const timer=setTimeout(()=>ac.abort(timeoutErr),timeoutMs);
    try{
      raw=await Promise.race([
        generate(payload,{deadline:started+timeoutMs,signal:ac.signal}),
        new Promise((_,reject)=>{ac.signal.addEventListener('abort',()=>reject(timeoutErr),{once:true});})
      ]);
    }catch(error){
      if(ac.signal.aborted||error?.code==='MATCH_WORK_TIMEOUT'||error?.code==='LOCAL_INFERENCE_TIMEOUT'||error?.code==='TASK_DEADLINE'||error?.name==='TimeoutError'){
        log('프로젝트 분류 시간 초과('+(Date.now()-started)+'ms, 한도 '+timeoutMs+'ms) · 프로젝트 작업 아님으로 보고 일반 처리로 진행합니다.');
        return null;
      }
      log('프로젝트 분류 실패('+(Date.now()-started)+'ms): '+String(error?.message||error).slice(0,200));
      throw error;
    }finally{clearTimeout(timer);}
  }else{
    try{raw=await generate(payload);}
    catch(error){log('프로젝트 분류 실패('+(Date.now()-started)+'ms): '+String(error?.message||error).slice(0,200));throw error;}
  }
  let intent;
  try{intent=JSON.parse(raw);}
  catch(error){log('프로젝트 분류 응답 해석 실패('+(Date.now()-started)+'ms): '+String(error?.message||error).slice(0,200));return null;}
  log('프로젝트 분류 끝 · '+(Date.now()-started)+'ms · projectTask='+Boolean(intent.projectTask)+(intent.app?' · app='+intent.app:''));
  if(!intent.projectTask)return null;
  const app=String(intent.app||'').trim(), file=String(intent.file||'').trim();
  // 모델이 요청에 없는 이름을 프로젝트로 짐작하면(예: "다시하라고") 프로젝트 작업이 아닌 것으로 보고 일반 처리로 넘깁니다.
  // 예전에는 여기서 오류를 던져서 요청 전체가 "프로젝트 이름을 확인해 주세요"로 바로 끝났습니다.
  if(app && (!key(input).includes(key(app)) || !key(app) || /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(app) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(app) || app.length>100))return null;
  let dir=(!app && intent.continuation)?previous:null;
  if(app || (!dir && file)){
    const hits=new Set(), emptyHits=new Set();
    await walk(roots,4,async(folder,entries)=>{
            if(app && projectName(path.basename(folder))===projectName(app)){
        (entries.length?hits:emptyHits).add(folder);
      }
      if(!app && file && entries.some(e=>e.isFile()&&key(e.name)===key(file)))hits.add(folder);
      if(app && entries.some(e=>e.isFile()&&e.name==='package.json')){
        let pkg;try{pkg=JSON.parse(await fs.readFile(path.join(folder,'package.json'),'utf8'));}catch{return;}
        if([pkg.name,pkg.productName,pkg.build?.productName].some(x=>typeof x==='string'&&key(x)===key(app)))hits.add(folder);
      }
    });
    if(!hits.size)for(const folder of emptyHits)hits.add(folder);
    // 후보가 여럿이면 바로 멈추지 않고 먼저 좁혀 봅니다(narrowHits). 그래도 여럿일 때만 사용자에게 고르게 합니다.
    const narrowed=narrowHits([...hits],{input,previous,workspace});
    // 요청에 폴더 이름이 있으면 그 폴더를 고릅니다. 그래도 여럿이면 멈추지 않고 일반 작업으로 넘겨 에이전트가 직접 찾아 비교하게 합니다.
    const named=narrowed.length>1?narrowed.filter(folder=>key(path.basename(folder)).length>=3&&key(input).includes(key(path.basename(folder)))):narrowed;
    if(named.length!==1&&narrowed.length>1){log('프로젝트 후보 '+narrowed.length+'곳 → 일반 작업으로 진행: '+narrowed.slice(0,4).join(' / '));return null;}
    dir=(named.length===1?named:narrowed)[0];
    // 없는 프로젝트 폴더는 "만들어 줘"처럼 새로 만들라는 요청일 때만 만듭니다(예전에는 "ektl" 같은 오타로도 빈 폴더가 생겼음).
    if(!dir && app && !/만들|생성|새\s*(?:로|프로젝트|앱|폴더)|시작하|create|new\s+(?:project|app)|init/i.test(input))return null;
    if(!dir && app){
      dir=path.join(workspace,app);
      await fs.mkdir(dir,{recursive:true});
    }
  }
  if(!dir)return null;
  const stat=await fs.lstat(dir);
  if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('프로젝트 폴더 위치를 확인해 주세요.');
  const files=[];
  await walk([dir],6,async(folder,entries)=>{
    for(const e of entries){
      if(!e.isFile())continue;
      const exact=file && key(file)===key(e.name);
      const stem=key(path.parse(e.name).name);
      if(exact || (source.test(e.name)&&stem.length>=3&&(key(input).includes(stem)||(intent.topic&&stem.includes(key(intent.topic)))))){
        files.push({exact,relative:path.relative(dir,path.join(folder,e.name))});
      }
    }
  });
  const bare=Boolean(app) && [key(app),key(app)+'앱',key(app)+'프로젝트'].includes(key(input.trim()));
  if(bare){
    const overview=[];
    for(const rel of ['README.md',...entryFiles,...entryFiles.map(f=>'mobile-app/'+f)]){
      if((await fs.lstat(path.join(dir,rel)).catch(()=>null))?.isFile())overview.push(rel);
    }
    for(const rel of overview.reverse()){
      if(!files.some(x=>key(x.relative.replaceAll('\\','/'))===key(rel)))files.unshift({exact:false,relative:rel});
    }
  }
  return {dir,bare,files:files.sort((a,b)=>Number(b.exact)-Number(a.exact)).slice(0,12).map(x=>x.relative)};
}
