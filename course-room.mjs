import {playCourse} from './course-playback.mjs';
import {appDataDir} from './app-data.mjs';
import {browser,closeBrowser,setBrowserTask,hasWorkTab,waitForCourseSignIn} from './browser.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

const scope=['4-2','4-3','9-1','9-2','9-3','13-1','13-2','13-3'];
const stateFile=()=>path.join(appDataDir(),'monitoring-21396-replay.json');
async function readState(){
  try{return JSON.parse(await fs.readFile(stateFile(),'utf8'));}
  catch(e){if(e.code==='ENOENT')return {};throw e;}
}
export async function roomCourseReplay(key,announce){
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(key))throw Error('회의실 확인 필요');
  const release=await (await import('./course-lock.mjs')).lockReplay();
  const report=line=>announce('로컬 에이전트 · '+line);
  const deadline=Date.now()+8*3600000;
  const existing=process.env.GEMMA_INBOX;
  process.env.GEMMA_INBOX=path.resolve('대화기록','inbox',key+'.jsonl');
  setBrowserTask('K-MOOC 창과 방패의 대결 1배속 재시청');
  let last='',lastPrint=0,lesson='',lastLesson='',lastTime=0,lastWall=0;
  const receipt=async(v,id)=>{
    if(v.rate!==1||!v.muted)throw Error('1배속 음소거 검증 실패');
    if(id===lastLesson&&!v.ended&&v.time>lastTime+(Date.now()-lastWall)/1000+5)
      throw Error('재생 위치가 예정보다 앞서 있어 확인이 필요합니다.');
    lastLesson=id;lastTime=v.time;lastWall=Date.now();
    await fs.appendFile(path.join(appDataDir(),'course-room-'+key+'.jsonl'),
      JSON.stringify({at:new Date().toISOString(),id,rate:v.rate,muted:v.muted,position:v.time,duration:v.duration,ended:v.ended,paused:v.paused})+'\n');
  };
  const run=async action=>{
    if(action.tool==='browser_open'&&!/^https:\/\/lms\.kmooc\.kr\/(?:course\/view\.php\?id=21396|mod\/vod\/viewer\.php\?id=\d+)$/.test(action.text))throw Error('강좌 주소 범위 확인 필요');
    if(action.tool==='browser_open'){
      lesson=action.text.includes('/mod/vod/viewer.php')?action.text:'';
      lastLesson='';last='';lastPrint=0;
    }
    if(lesson&&action.lessonStatus)action={...action,muteLesson:lesson};
    let value=await browser(action);
    if(action.tool==='browser_open'){
      if(/^주소: https:\/\/(?:lms\.|www\.)?kmooc\.kr\/.*(?:login|signin)/im.test(value)){
        report('K-MOOC 로그인 필요 · 열린 Chrome 창에서 로그인하면 자동으로 강좌를 다시 확인합니다.');
        await waitForCourseSignIn();
        report('로그인 화면 전환 확인 · 강좌 다시 확인 중');
        value=await browser(action);
      }
      if(action.text.includes('/course/')){
        if(!value.includes('창과 방패의 대결'))throw Error('강좌 제목 또는 로그인 확인 필요 · '+(value.match(/^페이지: .{1,88}/m)?.[0]||'제목 없음'));
        report('강좌 제목 확인 · 영상 목록 대조 중');
      }
    }
    if(action.lessonStatus&&action.text==='status'){
      const {state:v}=JSON.parse(value);
      if(v&&v.duration>0&&lesson){
        if(action.resumeLesson||action.restartLesson)lastLesson='';
        else await receipt(v,new URL(lesson).searchParams.get('id'));
      }
      if(v&&v.rate===1&&v.duration>0&&Date.now()-lastPrint>180000){
        lastPrint=Date.now();
        if(last&&!v.ended)report(last+' · '+Math.floor(v.time)+' / '+Math.ceil(v.duration)+'초');
      }
    }
    return value;
  };
  try{
    const prior=await readState();
    if(prior.course==='21396'&&!prior.ended&&prior.position>0&&scope.includes(prior.week+'-'+prior.unit))
      report(prior.week+'주차 '+prior.unit+'차시 · 마지막 확인 '+prior.position+'초부터 재개 중');
    if(!await hasWorkTab({guide:false}))throw Error('로그인된 Chrome 작업 탭 연결 필요');
    let previousProgress='';
    for(let attempt=0;;attempt++){
      try{
        await playCourse(['21396','replay','continue:4-2'],run,async at=>sleep(Math.max(0,Math.min(at-Date.now(),30000))),line=>{
          const label=line.match(/^\[\d+주차 \d+차시\]/)?.[0];
          if(label)last=label;
          if(line.startsWith('재시청 '))return;
          report(line.replace('1배속 재생 중','1배속 · 음소거 재생 중'));
        },deadline);
        const s=await readState();
        if(s.course!=='21396'||!scope.every(k=>s.finished?.includes(k)))throw Error('미완료 차시 존재');
        return {verified:'8',answer:'창과 방패의 대결 · 8/8개 재시청 종료 확인 · '+scope.join(', ')};
      }catch(e){
        const saved=await readState();
        const marker=[saved.id,saved.finished?.length,Math.floor((saved.position||0)/30)].join('/');
        if(previousProgress!==marker){previousProgress=marker;attempt=0;}
        if(attempt>=2||Date.now()>=deadline||!/로딩|재생 중지|현재 영상 확인|연결이 종료|응답 시간 초과|작업 탭이 닫혔|탐색 시간/.test(e.message))throw e;
        report(e.message+' · 저장 지점부터 복구 '+(attempt+1)+'/2');
        await closeBrowser().catch(()=>{});await sleep(2500*(attempt+1));
      }
    }
  }finally{
    await closeBrowser().catch(()=>{});
    if(existing===undefined)delete process.env.GEMMA_INBOX;else process.env.GEMMA_INBOX=existing;
    await release();
  }
}
