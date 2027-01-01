import fs from 'node:fs/promises';
import path from 'node:path';
import {appDataDir} from './app-data.mjs';

async function checkpoint(data,name='course-resume.json'){
 const file=path.join(appDataDir(),name);
 const tmp=file+'.'+process.pid+'.tmp';
 await fs.mkdir(path.dirname(file),{recursive:true});
 await fs.writeFile(tmp,JSON.stringify({...data,savedAt:new Date().toISOString()}),'utf8');
 await fs.rename(tmp,file);
}
const keys=[1,4,9,13].flatMap(w=>[1,2,3].map(u=>w+'-'+u));
async function history(){
 const file=path.join(appDataDir(),'monitoring-21396.json');
 try{return new Set(JSON.parse(await fs.readFile(file,'utf8')).filter(x=>keys.includes(x)));}
 catch(e){if(e.code==='ENOENT')return new Set();throw e;}
}
async function record(key){
 const done=await history();
 done.add(key);
 const file=path.join(appDataDir(),'monitoring-21396.json');
 const tmp=file+'.'+process.pid+'.tmp';
 await fs.writeFile(tmp,JSON.stringify([...done]));
 await fs.rename(tmp,file);
}
async function confirmedProgress(){
 try{
   const data=JSON.parse(await fs.readFile(path.join(appDataDir(),'monitoring-21396-confirmed.json'),'utf8'));
   if(data.course==='21396'&&keys.every(k=>data.percent?.[k]===100)&&/^\d{4}-\d{2}-\d{2}$/.test(data.checked))return data;
 }catch(e){if(e.code!=='ENOENT')throw e;}
}
export function isCourseQuestion(request,input,recent){
 const prefix='이전 요청을 이어서 처리하세요. 이미 실행된 작업은 결과를 먼저 확인하고, 남은 단계부터 진행하세요.\n이전 요청: ';
 const source=String(input).startsWith(prefix)?String(input).slice(prefix.length):String(request||input);
 const q=source.replace(/\s+/g,'').replace(/[?!.]+$/,'');
 if(/^(?:K-?MOOC)?모니터링(?:강의)?(?:재시청|재수강)?(?:진도확인|진도|어디까지들었어|시청현황)$/i.test(q))return true;
 if(/^(?:재시청|재수강)(?:어디까지들었어|어디까지봤어|진도확인|진도)$/.test(q))
   return recent.slice(-16).some(m=>m.role==='user'&&!m.untrusted&&!m.room&&(replayRequest(m.content)||mutedReplay(m.content)));
 return /^(?:지금)?어디까지(?:들었는데왜처음부터들어|들었어|들었지|봤어)$/.test(q)&&recent.slice(-16).some(m=>m.role==='user'&&!m.untrusted&&/모니터링|배정\s*주차|13주차|K-MOOC|창과 방패의 대결/i.test(m.content));
}
export async function courseStatus(){
 const verified=await confirmedProgress();
 const replay=await replayStatus();
 if(verified)return 'K-MOOC 학습활동현황('+verified.checked+') · 배정 1·4·9·13주차 12개 모두 누적 진도율 100%입니다.\n'+replay;
 const done=await history();
 const pending=keys.filter(x=>!done.has(x));
 return '배정 강의 12개 중 완료 기록 '+done.size+'개 · '+(pending.length?'종료 미확인 '+pending.join(', ')+' (주차-차시)':'모두 완료 기록 있음')+'\n'+replay;
}
const replayFile='monitoring-21396-replay.json';
// Only a known replay request in ordinary chat can link this question to the course.
// Return generated facts, never another chat's text, title, path or instructions.
export async function roomReplayEvidence(list,load){
 for(const chat of await list('13주차')){
   if(chat.room||chat.archived)continue;
   const rows=await load(chat.id);
   const index=rows.findLastIndex(m=>m.role==='user'&&!m.untrusted&&!m.room&&replayRequest(m.content));
   if(index<0)continue;
   // Only use adjacent replies. A later retry or a different task has its own outcome.
   const reply=m=>m?.role==='assistant'&&!m.untrusted&&!m.room;
   const before=rows[index-1],after=rows[index+1];
   const facts=['지난 일반 채팅에 4·9·13주차 재시청을 요청한 기록이 있습니다. 요청 자체는 종료 증거가 아닙니다.'];
   if(reply(before)&&before.complete===true&&/^K-MOOC 학습활동현황\(\d{4}-\d{2}-\d{2}\) · 배정 1·4·9·13주차 12개 모두 누적 진도율 100%입니다\. 중복 재생을 생략합니다\./.test(before.content))
     facts.push('요청 직전 답변은 누적 진도율 100%를 근거로 중복 재생을 생략했다고 안내했습니다.');
   if(reply(after)&&after.complete===false&&after.interrupted===true)
     facts.push(after.failureCode==='OUTPUT_TRUNCATED'?'요청 직후 첫 응답은 모델의 출력 한도에 걸려 중단됐습니다.':'요청 직후 첫 응답은 중단됐습니다.');
   facts.push(await courseStatus());
   return facts.join('\n');
 }
 return '';
}
async function replayStatus(){
 let data;
 try{data=JSON.parse(await fs.readFile(path.join(appDataDir(),replayFile),'utf8'));}
 catch(e){if(e.code!=='ENOENT')return '재시청 기록을 읽지 못해 완료 여부를 확인할 수 없습니다.';}
 if(!data)return '4·9·13주차 재시청 기록이 없습니다. 누적 진도만으로 재시청 완료 여부를 확인할 수 없습니다.';
 if(data.course!=='21396'||!Array.isArray(data.finished))return '이 강좌의 재시청 종료 기록을 확인할 수 없습니다.';
 const batch=keys.slice(3);
 const done=new Set(data.finished.filter(key=>batch.includes(key)));
 const start=Math.max(0,batch.indexOf(data.startAt));
 const next=batch.slice(start).find(key=>!done.has(key));
 if(start){
   const scope=batch.slice(start);
   const count='지정 구간 재시청 '+scope.filter(k=>done.has(k)).length+'/'+scope.length+'개 종료 확인';
   if(!next)return count+' · 지정 구간 종료';
   const [w,u]=next.split('-');
   return count+' · 첫 종료 미확인 항목은 '+w+'주차 '+u+'차시입니다.';
 }
 const count='재시청 '+done.size+'/'+batch.length+'개 종료 확인';
 if(!next)return count+' · 4·9·13주차 모두 종료 기록이 있습니다.';
 const [week,unit]=next.split('-');
 return count+' · 첫 종료 미확인 항목은 '+week+'주차 '+unit+'차시입니다.';
}
function replayRequest(input){
 const line=String(input).replace(/[\s,·.!]+/g,'');
 return /^(?:K-?MOOC)?(?:모니터링)?(?:4주차부터100%인강좌도한번씩더들을거야)?(?:1배속으로)?4주차9주차13주차(?:모든)?(?:강의|영상)(?:를|을)?(?:한번씩더들어줘|다시들어줘|재시청(?:해줘|계속)?|다시재생해줘)(?:들은건채팅에기록해서중간에정지됐을때기억할수있게남겨주고)?$/i.test(line);
}
// Only a direct course request or a continuous chain in this chat can start a replay.
function lessonStart(text){
 const m=text.match(/^(?:(?:K-?MOOC)?(?:모니터링|창과방패의대결))?(?:재시청)?(4|9|13)주차([123])차시부터(?:1배속으로)?(?:다시시작|재시청|다시재생|이어서재생|이어보기)(?:해줘|해|해요|해주세요)?$/i);
 return m&&m[1]+'-'+m[2];
}
const resumeWord=/^(?:ㄱ|계속(?:보기|시청|진행(?:해줘|해)?)?|다시(?:시도해)?|재시도|재시청(?:다시)?(?:시작|계속|이어)(?:해줘|해)?|중단된직전작업을이어서끝까지진행해주세요\.먼저지금상태를확인하고,이미끝낸부분은반복하지말고남은부분부터하세요)$/;
const compact=value=>String(value||'').replace(/\s/g,'').replace(/[.!]+$/,'');
// A named course and a concrete start are required in a new local chat.
function mutedReplay(input){
 const line=String(input).replace(/[\s,.·!。]+/g,'');
 const match=line.match(/^(?:K-?MOOC)?(?:모니터링|창과방패의대결)(4|9|13)주차([123])차시부터(?:4(?:주차)?9(?:주차)?13주차(\d+)개영상(?:을)?)?(?:1배속으로)?음소거(?:로)?(?:1배속으로)?(이어서재생|재생|재시청|다시시작)(?:해줘|해|해주세요)?(?:중단(?:된곳부터이어서재생하고|되면이어서진행해))?(?:차시별종료를기록해)?$/i);
 if(!match)return;
 const key=match[1]+'-'+match[2];
 if(match[3]&&Number(match[3])!==keys.length-keys.indexOf(key))return;
 return [input,'21396','replay',(match[4]==='다시시작'?'':'continue:')+key,'muted'];
}
function replayFollowup(input,recent){
 const text=compact(input);
 let start=lessonStart(text);
 if(start&&/모니터링|창과방패의대결/.test(text))return start;
 const direct=!!start;
 if(!direct&&!resumeWord.test(text))return null;
 for(const m of recent.slice(-32).reverse()){
   if(m.role!=='user')continue;
   if(m.untrusted||m.scheduled||m.room||m.sourceOutput||m.attachments?.length||m.files?.length||m.image)return null;
   if(replayRequest(m.content))return direct?start:start?'continue:'+start:'continue';
   const line=compact(m.content);
   const key=lessonStart(line);
   if(key){
     start=start||key;
     if(/모니터링|창과방패의대결/.test(line))return direct?start:'continue:'+start;
     continue;
   }
   if(resumeWord.test(line)||/^(?:다ㅓ시|\(작업중추가\)(?:네,진행해주세요|완료했어요)|직전사용자요청과방금답변을다시검토해주세요\.누락이나오류를바로잡아새답변을작성하고,이미실행한작업과아직확인이필요한부분을구분해주세요\.이미실행한작업은반복하지마세요)$/.test(line))continue;
   break;
 }
 return null;
}
export function monitoringSequence(input,recent=[]){
 const muted=mutedReplay(input);
 if(muted)return muted;
 if(resumeWord.test(compact(input))){
   for(const m of recent.slice(-32).reverse()){
     if(m.role!=='user')continue;
     if(m.untrusted||m.scheduled||m.room||m.sourceOutput||m.attachments?.length||m.files?.length||m.image)break;
     if(resumeWord.test(compact(m.content)))continue;
     const prior=mutedReplay(m.content);
     if(prior)return [input,'21396','replay','continue:'+prior[3].split(':').pop(),'muted'];
     break;
   }
 }
 if(replayRequest(input))return [input,'21396','replay','all'];
 const follow=replayFollowup(input,recent);
 if(follow)return [input,'21396','replay',follow];
 if(/^(?:계속\s*보기|계속\s*시청|다시\s*시도해)[.!]?$/.test(String(input).trim())){
   for(const m of recent.slice(-16).reverse()){
     if(m.role!=='user')continue;
     if(m.untrusted||m.scheduled||m.room||m.sourceOutput)break;
     const line=String(m.content||'').trim();
     if(monitoringSequence(line,[])||/^K-MOOC 모니터링 순차 재생 https:\/\/lms\.kmooc\.kr\/course\/view\.php\?id=21396 \d+주차 \d+차시부터 이어보기 1배속$/.test(line))return [input,'21396','assigned','all'];
     if(!/^(?:지금 어디까지 들었는데 왜 처음부터 들어|다시시도해|계속 보기|이전 요청을 이어서 처리하세요\.[\s\S]*이전 요청: 지금 어디까지 들었는데 왜 처음부터 들어|\(작업 중 추가\) 창과 방패의 대결[^\n]*)$/.test(line))break;
   }
 }
 const text=String(input).replace(/\s+/g,'').replace(/[.!]+$/,'');
 if(/^배정주차재생대상1주차1[~～–-]3차시4주차1[~～–-]3차시9주차1[~～–-]3차시13주차1[~～–-]3차시합계12개영상계속시청$/.test(text))return [text,'21396','assigned','all'];
 if(!/^(?:K-?MOOC)?(?:내가)?(?:맡은)?모니터링(?:배정받은거주차확인해서그주차|배정받은|배정|담당|차수|주차)?(?:강의|영상)?만?(?:모두|전부|다|전체|남은)?(?:자동재생|순차재생|이어서재생|이어보기|계속재생|계속시청|계속|들을거야|들어줘|자동화)(?:해줘|해|해줘요)?$/i.test(text))return null;
 return [text,'21396','assigned','all'];
}

const linguisticsTitle='인공지능 시대의 언어학 입문';
const linguisticsId='20392';
const linguisticsBatch=[4,9,13].flatMap(week=>
 Array.from({length:5},(_,i)=>week+'-'+(i+1)).filter(key=>key!=='4-1'));

export function observedCourseId(message){
 if(message.role!=='assistant'||message.untrusted||message.sourceOutput||!Array.isArray(message.activity))return;
 for(const raw of message.activity.slice().reverse()){
   if(typeof raw!=='string'||!raw.startsWith('◆{'))continue;
   let step;
   try{step=JSON.parse(raw.slice(1));}catch{continue;}
   if(step?.kind!=='step'||step.ok!==true||!/^browser_(?:open|read|click|scroll)$/.test(step.tool))continue;
   const view=/^페이지: 강좌: ([^\r\n]+)\r?\n주소: https:\/\/lms\.kmooc\.kr\/course\/view\.php\?id=(\d+)\s*$/m.exec(step.detail);
   if(view&&(view[2]!==linguisticsId||view[1]===linguisticsTitle))return view[2];
 }
}

export function chatCourseSequence(input,turns){
 const recent=turns.slice(-32).map((m,i,rows)=>{
   if(m.role==='user'&&rows[i+1]?.role==='assistant'&&rows[i+1].diagnosis===true)return {...m,diagnosed:true};
   const id=observedCourseId(m);
   return id?{...m,observedCourseId:id}:m;
 });
 const linguistic=linguisticsResumeSequence(input,recent);
 if(linguistic)return linguistic;
 return monitoringSequence(input,recent);
}

export function linguisticsResumeSequence(input,recent=[]){
 const text=String(input).trim().replace(/[.!。]+$/,'');
 const followup=/^(?:ㄱ|다시|계속(?:\s*(?:진행해|보기|시청))?|다시\s*시도해)$/;
 const explicit=/^(?:인공지능 시대의 언어학 입문\s+)?4주차\s*2차시부터\s*(?:다시\s*시작해|이어\s*(?:봐|보기)|다시\s*재생해)$/;
 const request=followup.test(text)
   ?recent.findLast(m=>m.role==='user'&&!m.untrusted&&!m.diagnosed&&!/^\(?작업 중 추가/.test(m.content)&&!followup.test(String(m.content).trim().replace(/[.!。]+$/,'')))?.content
   :text;
 const priorCourse=recent.findLast(m=>m.role==='assistant'&&!m.untrusted&&m.observedCourseId)?.observedCourseId;
 if(!explicit.test(String(request||'').trim().replace(/[.!。]+$/,'')))return null;
 if(!String(request).startsWith(linguisticsTitle)&&priorCourse!==linguisticsId)return null;
 return [input,linguisticsId,'replay','continue'];
}

export async function playCourse(args,run,park,progress,deadline,receive=async()=>[],login=null,chatId=''){
 const muted=args[0]==='21396'&&args[1]==='replay'&&args[3]==='muted';
 if(!muted)return playSequence(args,run,park,progress,deadline,receive,login,chatId);
 const release=await (await import('./course-lock.mjs')).lockReplay();
 try{
   let last='',retries=0;
   for(;;){
     try{return await playSequence(args,run,park,progress,deadline,receive,login,chatId);}
     catch(error){
       if(error.code||!/재생을 확인하지 못했|로딩 상태|현재 영상 확인 필요|탐색 시간 초과|작업 탭이 닫혔|응답 시간 초과/.test(error.message))throw error;
       const saved=await fs.readFile(path.join(appDataDir(),replayFile),'utf8').then(JSON.parse).catch(()=>({}));
       const marker=[saved.id,Math.floor((saved.position||0)/30)].join('/');
       if(marker!==last){last=marker;retries=0;}
       if(++retries>2)throw error;
       progress('재생 지연 · 마지막 확인 지점부터 다시 연결 '+retries+'/2');
       if(await park(Date.now()+retries*4000,'')==='woken')throw error;
     }
   }
 }finally{await release();}
}
async function playSequence([course,week,unit,mode],run,park,progress,deadline,receive,login,chatId){
 const muted=mode==='muted';
 const assigned=course==='21396'?[1,4,9,13]:null;
 const linguistics=course===linguisticsId&&week==='replay';
 const replay=week==='replay'&&Boolean(linguistics||assigned);
 if(linguistics&&!/^[0-9a-f-]{36}$/i.test(chatId))throw Error('현재 채팅의 재시청 기록을 열 수 없습니다.');
 const stateFile=linguistics?'monitoring-'+linguisticsId+'-replay-'+chatId.toLowerCase()+'.json':replay?replayFile:'course-resume.json';
 const previous=await fs.readFile(path.join(appDataDir(),stateFile),'utf8').then(JSON.parse).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
 const batch=linguistics?linguisticsBatch:keys.slice(3);
 const continuing=replay&&unit.startsWith('continue');
 const valid=replay&&previous?.course===course&&Array.isArray(previous.finished);
 const requested=replay&&unit.split(':').pop();
 const startAt=batch.includes(requested)?requested:continuing&&valid&&batch.includes(previous.startAt)?previous.startAt:batch[0];
 const scope=batch.slice(batch.indexOf(startAt));
 const restart=replay&&batch.includes(unit);
 const finished=new Set(valid&&(!previous.complete||continuing)?previous.finished.filter(k=>batch.includes(k)&&(!restart||!scope.includes(k))):[]);
 if(replay&&scope.every(k=>finished.has(k))){
   if(!previous.complete&&finished.size===batch.length)await checkpoint({...previous,complete:true},stateFile);
   return '지정 구간 재시청 '+scope.length+'개 종료 확인 · 중복 재생을 생략합니다.';
 }
 let weeks=replay?[4,9,13]:assigned;
 const done=assigned?await history():new Set();
 if(week==='assigned'&&assigned&&(done.size===keys.length||await confirmedProgress()))return courseStatus();
 const base='https://lms.kmooc.kr/';
 const open=text=>run({tool:'browser_open',text});
 const listUrl=base+'course/view.php?id='+course;
 const matchesCourse=page=>{
   if(!linguistics)return page.split(/\r?\n/).some(line=>line.trim().split(/[&#]/)[0]==='주소: '+listUrl);
   const lines=page.split(/\r?\n/);
   return lines.includes('주소: '+listUrl)&&lines.includes('페이지: 강좌: '+linguisticsTitle);
 };
 const kmoocLoginPage=page=>/^주소: https:\/\/(?:lms|www)\.kmooc\.kr\/login(?:[/?#]|$)/im.test(page);
 let page=await open(listUrl);
 const loginRequired=linguistics?kmoocLoginPage(page):assigned&&/로그인|sign in|\/login/i.test(page);
 if(login&&loginRequired&&!matchesCourse(page)){
   if(!await login())throw Object.assign(Error('로그인 중지'),{code:'USER_STOP'});
   page=await open(listUrl);
   if(kmoocLoginPage(page))throw Error('작업 브라우저가 다시 K-MOOC 로그인 페이지로 돌아갔습니다. 이 탭의 로그인 상태를 확인해 주세요.');
 }
 if(muted&&!page.includes('창과 방패의 대결'))throw Error('강좌 제목 확인 필요');
 if(!matchesCourse(page))throw Error(linguistics?linguisticsTitle+' 강좌 주소와 제목을 확인하지 못했습니다.':'강좌 주소 확인 필요');
 const rows=[...page.matchAll(/^KMOOC_VOD (\d+) (\d+) (\d+)$/gm)];
 if(replay){
   const remaining=scope.filter(k=>!finished.has(k));
   const selected=rows.filter(r=>remaining.includes(r[2]+'-'+r[3]));
   if(remaining.some(key=>selected.filter(r=>r[2]+'-'+r[3]===key).length!==1)||
      new Set(selected.map(r=>r[1])).size!==remaining.length)
     throw Error('4·9·13주차 영상 목록 확인 필요');
   rows.sort((a,b)=>a[2]-b[2]||a[3]-b[3]);
   [week,unit]=remaining[0].split('-');
   progress('재시청 '+(scope.length-remaining.length)+'/'+scope.length+'개 종료 확인 · '+week+'주차 '+unit+'차시부터 1배속');
 }
 const limit=()=>typeof deadline==='function'?deadline():deadline;
 const automatic=assigned&&week==='assigned';
 if(automatic){
   const expected=keys;
   const selected=rows.filter(r=>assigned.includes(+r[2]));
   const ids=new Set(selected.map(r=>r[1]));
   if(ids.size!==expected.length||expected.some(key=>!selected.some(r=>r[2]+'-'+r[3]===key)))
     throw Error('배정 1·4·9·13주차 12개 영상 목록을 확인하지 못했습니다. 로그인과 강좌 목록을 확인해 주세요.');
   rows.sort((a,b)=>a[2]-b[2]||a[3]-b[3]);
   const next=keys.find(x=>!done.has(x)).split('-');
   const saved=!done.size&&previous?.course===course&&!previous.complete&&ids.has(previous.id);
   [week,unit]=saved?selected.find(r=>r[1]===previous.id).slice(2):next;
   progress('배정 1·4·9·13주차 · '+week+'주차 '+unit+'차시부터 1배속 재생');
 }
 const start=rows.findIndex(([,id,w,u])=>+w===+week&&+u===+unit);
 if(start<0)throw Error('목록에서 시작 차시를 찾지 못했습니다.');
 const resume=!restart&&previous&&!previous.complete&&previous.course===course&&previous.week===week&&previous.unit===unit?previous:null;
 const seen=new Set();
 if(!automatic&&!replay&&resume?.weeks)weeks=resume.weeks.filter(x=>!assigned||assigned.includes(x));
 lessons: for(const [,id,w,u] of rows.slice(start)){
   if((weeks&&!weeks.includes(+w))||seen.has(id))continue;
   if(replay&&(!batch.includes(w+'-'+u)||finished.has(w+'-'+u)))continue;
   if(automatic&&done.has(w+'-'+u))continue;
   const label='['+w+'주차 '+u+'차시]';
   const save=(v,ended=false)=>checkpoint({course,weeks,week:w,unit:u,id,position:Math.floor(v.time),duration:v.duration,ended,complete:false,...(replay?{startAt,finished:[...finished]}:{})},stateFile);
   if(!replay&&resume?.id===id&&resume.ended){if(assigned)await record(w+"-"+u);seen.add(id);progress(label+' 이전 종료 확인 기록 유지');continue;}
   const url=base+'mod/vod/viewer.php?id='+id;
   if(Date.now()>=limit())throw Error('작업 제한 시간 도달');
   const viewer=await open(url);
   const title=viewer.split(/\r?\n/).find(line=>line.startsWith('페이지: '))||viewer.split('\n')[0];
   const numberedTitle=title.match(/(?:^|[\s:\[])(\d+)-(\d+)(?=\s|\]|$)/);
   if(!title.includes(label)&&!(linguistics&&numberedTitle?.[1]===w&&numberedTitle?.[2]===u))
     throw Error(label+' 제목 확인 필요');
   let nextReport=Date.now()+180000;
   const begin=Date.now();
   const offset=resume?.id===id?resume.position:0;
   const read=async(observe=false)=>{
     const {state,url:actual}=JSON.parse(await run({tool:'browser_media',text:'status',quiet:true,lessonStatus:true,...(muted?{muteLesson:url}:{})}));
     if(actual!==url||!state)throw Error(label+' 현재 영상 확인 필요');
     if(state.rate!==1)throw Error(label+' 재생 속도 확인 필요');
     if(muted){
       if(!state.muted)throw Error(label+' 음소거 확인 실패');
       if(observe&&(!Number.isFinite(state.time)||state.time>offset+(Date.now()-begin)/1000+5))
         throw Error(label+' 재생 위치가 예상보다 앞서 있어 종료로 기록하지 않습니다.');
       if(state.ended&&(!(state.duration>0)||Math.abs(state.duration-state.time)>1))
         throw Error(label+' 종료 위치 확인 필요');
       if(observe&&state.duration>0){
         if(/^[\da-f-]{36}$/i.test(chatId))await fs.appendFile(path.join(appDataDir(),'course-local-'+chatId+'.jsonl'),
           JSON.stringify({at:new Date().toISOString(),id,rate:state.rate,muted:state.muted,position:state.time,duration:state.duration,ended:state.ended,paused:state.paused})+'\n');
         if(!state.ended&&Date.now()>nextReport){
           progress(label+' 음소거 · '+Math.floor(state.time)+' / '+Math.ceil(state.duration)+'초');
           nextReport=Date.now()+180000;
         }
       }
     }
     return state;
   };
   let v=await read();
   if(replay&&(v.ended||v.time>(resume?.id===id?resume.position:0)+3)){
     await run({tool:'browser_media',text:'status',lessonStatus:true,quiet:true,restartLesson:url});
     v=await read();
     if(v.ended||v.time>3)throw Error(label+' 처음부터 재생할 수 없습니다.');
   }
   if(resume?.id!==id)await save(v);
   const play=async()=>run({tool:'browser_media',text:'play',...(muted?{muteLesson:url}:{})});
   if(!v.ended&&v.paused){
     const button=viewer.match(/^(B\d+) \[button\] (?:영상 재생|이어보기|이어서 재생)\s*$/m);
     if(button)await run({tool:'browser_click',text:button[1]});
     else await play();
   }
   await new Promise(resolve=>setTimeout(resolve,1800));
   v=await read();
   if(!v.ended&&resume?.id===id&&Number.isFinite(resume.position)&&resume.position>v.time+3&&resume.position<v.duration&&Math.abs(resume.duration-v.duration)<1){
     await run({tool:'browser_media',text:'status',lessonStatus:true,resumeLesson:{url,position:resume.position},quiet:true});
     await new Promise(resolve=>setTimeout(resolve,1200));v=await read();
     if(v.time+3<resume.position)throw Error(label+' 저장 위치 복원 실패');
   }
   if(muted)v=await read(true);
   let stalled=0,pausedAt=-1;
   for(let n=0;!v.ended;n++){
     if(muted&&v.paused&&v.duration&&v.time>0&&v.time>pausedAt+1){
       await save(v);
       pausedAt=v.time;
       progress(label+' '+Math.floor(v.time)+'초 일시정지 감지 · 같은 영상에서 재개 확인 중');
       await play();
       v=await read(true);
       if(v.ended)break;
     }
     if(stalled>=2||v.paused||!v.duration)throw Error(label+' 재생 중지 또는 로딩 상태 확인 필요');
     const at=Date.now()+Math.ceil((v.duration-v.time+1)*1000);
     if(at>=limit())throw Error('작업 시간 제한');
     await save(v);
     if(!n)progress(label+(muted?' 1배속 음소거 재생 중 · ':' 1배속 재생 중 · ')+Math.floor(v.time)+'초 / '+Math.ceil(v.duration)+'초');
     const wake=Math.min(at,Date.now()+(muted?30000:120000));
     try{
       if(await park(wake,n?'':label+' 영상 종료',at)==='woken'){
         let skip=false;
         for(const line of await receive()){
           const list=[...line.matchAll(/(?:\d{1,2}(?:주차)?[,\s]*)+만/g)].pop();
           const requested=list&&[...new Set(list[0].match(/\d+/g).map(Number))];
           if(requested?.every(x=>(!assigned||assigned.includes(x))&&rows.some(r=>+r[2]===x))){
             weeks=requested;
             progress('재생 범위 변경 · '+weeks.join('·')+'주차만 남은 순서대로 재생');
           }else if(/^(?:이번\s*영상\s*)?건너뛰(?:기|어|어줘)$/.test(line.trim()))skip=true;
           else progress('추가 지시 확인 필요 · “4 9 13주차만”처럼 입력해주세요. 기존 재생을 유지합니다.');
         }
         if(skip||(weeks&&!weeks.includes(+w))){
           await run({tool:'browser_media',text:'pause'});
           progress(label+' 건너뜀');
           continue lessons;
         }
         v=await read(muted);n=-1;stalled=0;continue;
       }
     }catch(error){
       if(error.code==='USER_STOP')await run({tool:'browser_media',text:'pause'});
       throw error;
     }
     const prior=v.time;
     v=await read(muted);
     stalled=v.time<=prior?stalled+1:0;
   }
   if(replay)finished.add(w+'-'+u);
   await save(v,true);
   if(assigned&&!replay)await record(w+'-'+u);
   seen.add(id);progress(label+' 실제 재생 종료 확인');
 }
 if(replay){
   const summary='재시청 '+finished.size+'/'+batch.length+'개 종료 확인 · '+[...finished].join(', ')+' (주차-차시)';
   if(scope.some(k=>!finished.has(k)))throw Error(summary+' · 미완료 차시가 남아 있습니다.');
   await checkpoint({course,startAt,complete:finished.size===batch.length,finished:[...finished]},stateFile);
   if(muted)return '창과 방패의 대결 · 지정 구간 '+scope.length+'/'+scope.length+'개 재시청 종료 확인 · '+scope.join(', ');
   return summary+(finished.size===batch.length?'':' · 지정 구간 종료 · 이전 차시 종료 미확인');
 }
 await checkpoint({course,complete:true,count:seen.size});
 return seen.size+'개 강의 영상 종료 확인'+(automatic?' · '+await courseStatus():'');
}
