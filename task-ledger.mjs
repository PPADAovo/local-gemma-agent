// 작업 장부 (2026-12-02)
// 여러 단계가 필요한 요청을 단계로 나눠 적어 두고, 단계마다 끝났는지 표시합니다.
// - 걸음 한도를 작업 전체가 아니라 단계마다 줍니다(긴 작업이 40걸음에서 끊기던 문제).
// - 대화가 길어져 압축돼도 "어디까지 했는지"가 남습니다.
// - 파일로 저장해 두어, 중간에 멈춘 작업을 "계속"으로 이어서 할 수 있습니다.
import {wantsResume} from './request-meaning.mjs';
import {existsSync,mkdirSync,readFileSync,writeFileSync,readdirSync,statSync,unlinkSync} from 'node:fs';
import path from 'node:path';

export const STEP_BUDGET=12;   // 한 단계에 주는 기본 걸음 수
export const STEP_EXTRA=8;     // 한 단계가 한도를 넘겼을 때 한 번 더 주는 걸음 수
export const HARD_STEP_CAP=240; // 작업 전체의 절대 상한(무한 반복 방지)
const MAX_STEPS=12,KEEP_FILES=30;
const clean=(text,max)=>String(text??'').replace(/\s+/g,' ').trim().slice(0,max);

// "계속", "이어서 해줘", "마저 해"처럼 멈춘 작업을 이어 달라는 말인지.
const RESUME_REWRITE='이전 요청을 이어서 처리하세요';
export const isResumeRequest=text=>{const t=String(text||'').trim();return t.startsWith(RESUME_REWRITE)||(t.length<=40&&(wantsResume(t)||/^(?:계속|이어서|이어\s*(?:해|서|가)|마저|하던\s*(?:거|것|일|작업))/.test(t)));};
// 앱이 "계속"을 "이전 요청: …"으로 바꿔 보낸 경우, 저장된 장부가 그 요청의 것인지 확인합니다(다른 작업의 장부를 이어 하지 않게).
export function sameRequest(input,saved){
  const m=String(input||'').match(/이전 요청:\s*([\s\S]+)$/);
  if(!m)return true;
  const a=clean(m[1],60),b=clean(saved?.request,600);
  return Boolean(a)&&Boolean(b)&&(b.includes(a)||a.includes(b.slice(0,60)));
}

// 모델이 보낸 단계 목록을 정리합니다. 글자열 배열과 {title, done_when} 배열을 모두 받습니다.
export function normalizeSteps(raw){
  if(typeof raw==='string'){try{raw=JSON.parse(raw);}catch{raw=raw.split(/\r?\n/);}}
  if(!Array.isArray(raw))return [];
  const seen=new Set(),out=[];
  for(const item of raw){
    const title=clean(typeof item==='string'?item.replace(/^\s*(?:\d+[.)]|[-*])\s*/,''):item?.title??item?.step??item?.name,160);
    if(!title||seen.has(title))continue;
    seen.add(title);
    out.push({title,doneWhen:clean(typeof item==='object'&&item?(item.done_when??item.doneWhen??item.check):'',200)});
    if(out.length>=MAX_STEPS)break;
  }
  return out;
}

// 한 단계에 여러 일을 묶었거나, 끝났는지 확인할 수 없는 단계의 번호(1부터)를 돌려줍니다.
// 작은 모델은 "자료를 찾아 정리하고 저장한 뒤 열어 보기"를 한 단계로 적고는 중간을 빠뜨립니다.
const STEP_VERBS=/(?:찾|열|읽|고르|골라|모으|모아|정리|비교|만들|쓰|적|작성|저장|옮기|옮겨|바꾸|바꿔|고치|고쳐|지우|지워|입력|누르|눌러|클릭|담|보내|올리|내려받|다운로드|설치|실행|켜|끄|선택|설정|추가|삭제|검색|계산|확인|복사|붙여\s*넣|합치|나누|분류|요약|번역|검토)[가-힣]*(?:고|며|서|여|어|아|후|뒤|다음|한|은|를|을)?(?=\s|,|·|$)/g;
const VAGUE_STEP=/^(?:(?:요청|부탁)(?:한|하신)?\s*)?(?:(?:나머지|남은|전체|모든|전부|모두|필요한|관련)\s*)*(?:작업|일|내용|과정|단계|요청|것|업무)?(?:을|를)?\s*(?:전부|모두|다)?\s*(?:처리|수행|진행|완료|실행|마무리|해결)(?:하기|한다|함|합니다)?$/;
export function coarseSteps(steps){
  const out=[];
  (Array.isArray(steps)?steps:[]).forEach((step,i)=>{
    const title=String(step?.title||'').replace(/["'“‘「][^"'”’」]*["'”’」]/g,'이름').trim();
    // 마지막의 "…고 확인"은 같은 단계의 마무리이므로 세지 않습니다.
    const verbs=(title.replace(/[,·]?\s*(?:결과\s*)?확인(?:하기|한다|함)?$/,'').match(STEP_VERBS)||[]).length;
    if(!title||VAGUE_STEP.test(title)||verbs>=3)out.push(i+1);
  });
  return out;
}

export function createLedger({onSteps,request='',dir='',id='',now=()=>Date.now()}={}){
  const state={id:id||new Date(now()).toISOString().replace(/[-:.TZ]/g,'').slice(0,14)+'-'+Math.random().toString(36).slice(2,6),
    request:clean(request,600),steps:[],replans:0,status:'open',created:now(),updated:now(),version:0};
  const file=()=>dir?path.join(dir,state.id+'.json'):'';
  const save=()=>{
    state.updated=now();state.version++;
    if(state.status==='open' && state.steps.length)onSteps?.(state.steps.map(({title,done})=>({title,done:!!done})));
    if(!dir||!state.steps.length)return;
    try{
      mkdirSync(dir,{recursive:true});
      writeFileSync(file(),JSON.stringify(state,null,1),'utf8');
      // 오래된 장부는 지웁니다(최근 것만 보관).
      const old=readdirSync(dir).filter(n=>n.endsWith('.json')).map(n=>({n,t:statSync(path.join(dir,n)).mtimeMs})).sort((a,b)=>b.t-a.t).slice(KEEP_FILES);
      for(const {n} of old)try{unlinkSync(path.join(dir,n));}catch{}
    }catch{}
  };
  const pending=()=>state.steps.filter(s=>!s.done);
  const current=()=>pending()[0]||null;
  const mark=s=>s.done?'✅':s===current()?'▶':'☐';
  const api={
    get id(){return state.id;},get steps(){return state.steps;},get replans(){return state.replans;},get version(){return state.version;},
    get request(){return state.request;},
    active:()=>state.steps.length>0,
    pending,current,
    doneCount:()=>state.steps.filter(s=>s.done).length,
    // 계획을 세우거나 다시 세웁니다. 이미 끝낸 단계는 그대로 두고, 남은 단계만 새 계획으로 바꿉니다.
    plan(raw){
      const next=normalizeSteps(raw);
      if(!next.length)return {ok:false,message:'단계가 없습니다. steps에 {"title":"할 일","done_when":"끝났다고 볼 조건"}을 1개 이상 넣으세요.'};
      const done=state.steps.filter(s=>s.done);
      const doneTitles=new Set(done.map(s=>s.title));
      if(state.steps.length)state.replans++;
      state.steps=[...done,...next.filter(s=>!doneTitles.has(s.title)).map(s=>({...s,done:false,evidence:'',used:0,extended:false}))].slice(0,MAX_STEPS+done.length);
      state.steps.forEach((s,i)=>{s.id=i+1;});
      if(!pending().length)return {ok:false,message:'새 계획의 단계가 모두 이미 끝낸 단계입니다. 남은 일이 없으면 결과를 보고하세요.'};
      save();
      return {ok:true,message:api.lines()};
    },
    // 단계를 끝냈다고 표시합니다. id가 없으면 지금 단계.
    done(id,evidence){
      const step=id?state.steps.find(s=>s.id===Number(id)):current();
      if(!step)return {ok:false,message:'그런 단계가 없습니다. 단계 번호는 1~'+state.steps.length+'입니다.'};
      if(step.done)return {ok:false,message:step.id+'단계는 이미 끝났습니다. 지금 단계: '+(current()?current().id+'. '+current().title:'없음(모두 끝남)')};
      step.done=true;step.evidence=clean(evidence,300);
      save();
      return {ok:true,step,message:api.lines()};
    },
    // 지금 단계에서 쓴 걸음 수를 올리고, 한도를 넘겼는지 알려 줍니다: 'ok' | 'extend'(한 번 더 줌) | 'out'(이 단계 포기).
    tick(){
      const step=current();
      if(!step)return 'ok';
      step.used=(step.used||0)+1;
      if(step.used<=STEP_BUDGET+(step.extended?STEP_EXTRA:0))return 'ok';
      if(!step.extended){step.extended=true;return 'extend';}
      // 한도를 다 써도 작업을 멈추지 않습니다. 걸음 수를 처음부터 다시 세고, 방법을 바꾸라는 알림만 다시 보냅니다.
      step.used=0;step.extended=false;
      return 'out';
    },
    // 작업 전체에 허용되는 걸음 수: 계획이 있으면 단계 수만큼 늘어납니다.
    limit:base=>state.steps.length?Math.min(HARD_STEP_CAP,Math.max(base,state.steps.length*(STEP_BUDGET+STEP_EXTRA)+4)):base,
    statusLine:()=>'진행 '+api.doneCount()+'/'+state.steps.length+(current()?' · 지금: '+current().id+'. '+current().title:' · 모든 단계 끝'),
    lines:()=>'[작업 장부 v'+state.version+'] '+api.statusLine()+'\n'+state.steps.map(s=>mark(s)+' '+s.id+'. '+s.title+(s.doneWhen?' (완료 조건: '+s.doneWhen+')':'')+(s.done&&s.evidence?' — 확인: '+s.evidence:'')).join('\n'),
    marker:()=>'[작업 장부 v'+state.version+']',
    close(complete){state.status=complete?'done':'stopped';save();},
    adopt(saved){
      state.request=saved.request||state.request;state.replans=Number(saved.replans)||0;
      state.steps=(saved.steps||[]).map((s,i)=>({id:i+1,title:clean(s.title,160),doneWhen:clean(s.doneWhen,200),done:Boolean(s.done),evidence:clean(s.evidence,300),used:0,extended:false}));
      state.id=saved.id||state.id;state.status='open';save();
    },
    file
  };
  return api;
}

// 가장 최근에 멈춘(끝나지 않은) 장부를 찾습니다. 하루가 지난 것은 이어 하지 않습니다.
export function loadUnfinished(dir,{maxAgeMs=24*60*60*1000,now=Date.now()}={}){
  if(!dir||!existsSync(dir))return null;
  try{
    const files=readdirSync(dir).filter(n=>n.endsWith('.json')).map(n=>({n,t:statSync(path.join(dir,n)).mtimeMs})).sort((a,b)=>b.t-a.t);
    for(const {n,t} of files.slice(0,5)){
      if(now-t>maxAgeMs)break;
      const saved=JSON.parse(readFileSync(path.join(dir,n),'utf8'));
      if(saved?.status!=='done'&&Array.isArray(saved?.steps)&&saved.steps.some(s=>!s.done))return saved;
      // 가장 최근 작업이 이미 끝났으면 그보다 오래된 작업을 이어 하지 않습니다.
      return null;
    }
  }catch{}
  return null;
}
