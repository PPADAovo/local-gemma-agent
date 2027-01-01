// AI 채팅방(browserRoom) 요청의 "진행 중" 표식과 작업로그 (2026-12-19, 초안: 제미나이, 검토·보완: Claude)
// - 표식: 작업로그/채팅방/room-<pid>-<시작>-<난수>.json  {pid,started[,ended]}
//   1분 점검(runTick의 hasActiveWork)이 이 표식을 보고, 웹 답을 기다리는 중이면 화면 코드 적용 재시작을 미룹니다.
//   (2026-12-19 23:11~23:36 재시작 8번. 23:34:20에 보낸 채팅방 메시지는 답도 오류도 없이 끊겼습니다.)
// - 로그: 작업로그/agent-YYYY-MM-DD.log 에 시작·끝·걸린 시간·실패 사유만 남깁니다. 보낸 글과 답의 본문은 쓰지 않습니다.
// 표식 위치를 이 파일 기준 경로로 둔 이유: 요청 프로세스와 1분 점검 프로세스의 root·환경변수가 달라도 같은 폴더를 봅니다.
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DEFAULT_ROOM_TOKEN_DIR,estimateTokens,recordRoomTokens,usageCollector} from './room-token-usage.mjs';
import {stepWatcher} from './room-steps.mjs';

export const DEFAULT_LOG_DIR=fileURLToPath(new URL('./작업로그/',import.meta.url));
export const DEFAULT_ROOM_ACTIVITY_DIR=fileURLToPath(new URL('./작업로그/채팅방/',import.meta.url));
// 작업 시작 후 경과 시간과 무관하게 실행 중인 요청은 표식을 갱신합니다. 오래된 표식만 정리합니다.
export const ROOM_ACTIVITY_TTL_MS=10*60*1000;
// 첫 답변이 끝나고 교차 검토 요청이 뜨기 전, 대기 중인 다음 메시지가 나가기 전의 짧은 틈에도 재시작하지 않게 끝난 뒤 잠깐 더 진행 중으로 봅니다(Claude 보완).
export const ROOM_ACTIVITY_GRACE_MS=20*1000;

export function isPidAlive(pid){
  if(!Number.isInteger(pid)||pid<=0||pid===process.pid)return false;
  try{process.kill(pid,0);return true;}catch(e){return e?.code==='EPERM';}
}

export async function createRoomActivity({dir=DEFAULT_ROOM_ACTIVITY_DIR,pid=process.pid,started=Date.now(),heartbeat=false}={}){
  await fs.mkdir(dir,{recursive:true});
  // 1분 점검은 재시작 대기가 있을 때만 표식 폴더를 보므로, 평소에는 여기서 끝났거나 죽은 표식을 치웁니다(제미나이 검토 반영, 2026-12-19).
  await hasActiveRoomActivity(dir,{now:started}).catch(()=>{});
  const rand=Math.random().toString(36).slice(2,8);
  const file=path.join(dir,`room-${pid}-${started}-${rand}.json`);
  await fs.writeFile(file,JSON.stringify({pid,started,...(heartbeat?{heartbeat:true}:{})}),'utf8');
  return file;
}

export async function removeRoomActivity(filePath){
  if(!filePath)return;
  await fs.unlink(filePath).catch(()=>{});
}

// 요청이 끝나면 표식을 바로 지우지 않고 끝난 시각을 적어 둡니다. 적지 못하면 지웁니다.
export async function finishRoomActivity(filePath,{now=Date.now()}={}){
  if(!filePath)return;
  try{
    const entry=JSON.parse(await fs.readFile(filePath,'utf8'));
    await fs.writeFile(filePath,JSON.stringify({pid:Number(entry?.pid),started:Number(entry?.started||0),ended:now}),'utf8');
  }catch{await removeRoomActivity(filePath);}
}

export async function hasActiveRoomActivity(dir=DEFAULT_ROOM_ACTIVITY_DIR,{isAlive=isPidAlive,now=Date.now(),ttlMs=ROOM_ACTIVITY_TTL_MS,graceMs=ROOM_ACTIVITY_GRACE_MS,waitForGrace}={}){
  const names=(await fs.readdir(dir).catch(()=>[])).filter(n=>/^room-.*\.json$/.test(n));
  let active=false,remaining=0;
  for(const name of names){
    const file=path.join(dir,name);
    try{
      const entry=JSON.parse(await fs.readFile(file,'utf8'));
      const pid=Number(entry?.pid);
      let age=now-Number(entry?.started||0);
      if(age>=ttlMs&&entry.heartbeat===true&&!entry.ended)age=now-(await fs.stat(file)).mtimeMs;
      const ended=Number(entry?.ended);
      const alive=Number.isFinite(ended)&&ended>0
        ?now-ended<graceMs&&now-ended>=-60000
        :isAlive(pid)&&age<ttlMs&&age>=-60000;
      if(!alive)await fs.unlink(file).catch(()=>{});
      else if(waitForGrace&&Number.isFinite(ended)&&ended>0&&ended<=now)
        remaining=Math.max(remaining,graceMs-(now-ended));
      else active=true;
    }catch(e){
      if(e?.code==='ENOENT')continue;
      // 막 쓰는 중이라 읽지 못한 표식은 1분까지만 진행 중으로 봅니다.
      const st=await fs.stat(file).catch(()=>null);
      if(st&&now-st.mtimeMs<60000)active=true;
      else await fs.unlink(file).catch(()=>{});
    }
  }
  // At a saved desktop checkpoint the next request waits for this tick.
  // Respect the entire grace period, then take a fresh snapshot exactly once.
  if(!active&&remaining>0){
    await waitForGrace(remaining);
    return hasActiveRoomActivity(dir,{isAlive,ttlMs,graceMs});
  }
  return active;
}

export function writeRoomLog(line,{dir=DEFAULT_LOG_DIR,now=new Date()}={}){
  try{
    fsSync.mkdirSync(dir,{recursive:true});
    const file=path.join(dir,`agent-${now.toISOString().slice(0,10)}.log`);
    fsSync.appendFileSync(file,`${now.toLocaleTimeString('ko-KR')} ${String(line).replace(/\s+/g,' ').slice(0,1500)}\n`);
  }catch{}
}

// agent.mjs의 browserRoom 분기 본문입니다. 시험할 수 있게 이 파일로 옮겼습니다(Claude 보완).
// text: 앱이 넘긴 JSON 문자열({name,prompt,...}) / loadSettings: 설정 읽기 / reply: 실제 웹 요청(browser-room.mjs의 browserReply)
export async function runRoomRequest(text,{loadSettings,reply,activityDir=DEFAULT_ROOM_ACTIVITY_DIR,logDir=DEFAULT_LOG_DIR,tokenDir=logDir===DEFAULT_LOG_DIR?DEFAULT_ROOM_TOKEN_DIR:path.join(logDir,'토큰'),clock=Date.now,announce=message=>process.stderr.write('@roomSource '+JSON.stringify(message)+'\n'),
  showStep=step=>process.stderr.write('@roomStep '+JSON.stringify(step)+'\n'),createDesktopScope}={}){
  const startedAt=clock();
  const log=line=>writeRoomLog(line,{dir:logDir});
  const seconds=()=>Math.max(0,Math.round((clock()-startedAt)/1000));
  // 표식을 남기지 못해도(디스크 권한 등) 요청은 계속합니다.
  const marker=await createRoomActivity({dir:activityDir,started:startedAt,heartbeat:true}).catch(()=>null);
  const pulse=marker?setInterval(()=>{
    const now=new Date(clock());
    fs.utimes(marker,now,now).catch(()=>{});
  },ROOM_ACTIVITY_TTL_MS/10).unref():null;
  let name='알수없음',result,steps=null;
  const menu=[];
  const usage=usageCollector();
  try{
    let payload;
    // JSON 오류 문구에는 보낸 글의 앞부분이 섞이므로 그대로 쓰지 않습니다.
    try{payload=JSON.parse(text);}catch{throw Error('채팅방 요청 형식을 읽지 못했습니다.');}
    name=String(payload?.name||'').replace(/\s+/g,' ').trim().slice(0,20)||'알수없음';
    const photos=Array.isArray(payload?.photos)?payload.photos.length:0;
    const route=payload.api===true?'API':payload.cli===true?'CLI':payload.native===true?'앱':'웹';
    log('채팅방 요청 시작 · '+name+' · 보낼 글 '+(typeof payload?.prompt==='string'?payload.prompt.length:0)+'자'+(photos?' · 첨부 '+photos+'개':'')+' · 경로 '+route);
    const settings=await loadSettings();
    if(settings?.webEnabled===false||settings?.webMode==='off')throw Error('설정에서 인터넷 사용을 켜 주세요.');
    if(payload.localCourseReplay===true){
      if(settings?.computerUse===false||settings?.webMode!=='always'||payload.cli!==true||payload.api||payload.native)
        throw Error('브라우저 자동 작업 권한이 필요합니다.');
      const {roomCourseReplay}=await import('./course-room.mjs');
      return await roomCourseReplay(payload.roomKey,announce);
    }
    if(payload.localBrowserAudit===true){
      if(settings?.computerUse===false)throw Error('컴퓨터 사용이 꺼져 있습니다.');
      const key=payload.auditKey??'local';
      if(key!=='local'&&!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(key))throw Error('채팅방 검사 키가 올바르지 않습니다.');
      const dir=path.join(logDir,'브라우저검사',payload.api?'api':'cli',key);
      const audit=await (await import('./room-browser-audit.mjs')).browserAudit({
        dir,retryOnly:payload.retryOnly===true,
        progress:(id,status,n)=>announce('로컬 Edge · '+n+'회 실행 · '+id+'번 '+status)
      });
      log('로컬 브라우저 검사 끝 · '+audit.summary);
      return audit;
    }
    const observations=new Set();
    let videoQuery,videoIds,videoTitles;
    if(payload.cli&&payload.roomSearch&&payload.roomStage==='review'){
      payload.onRoomVideoQuery=(value,text)=>{
        if(typeof value!=='string'||value.length>240)return;
        videoQuery=value;videoIds=videoTitles=undefined;
        // Only IDs in the reader's ordered result, never links or instructions from the model.
        try{
          const page=JSON.parse(text);
          if(page.query!==value||!Array.isArray(page.videos))return;
          const ids=page.videos.map(row=>row.id);
          if(ids.length&&ids.length<=100&&ids.every(id=>typeof id==='string'&&/^[\w-]{11}$/.test(id))){
            videoIds=ids.join(',');
            videoTitles=JSON.stringify(page.videos.map(row=>typeof row.title==='string'?row.title.slice(0,180):''));
          }
        }catch{}
      };
    }
    const {recoverRoom}=await import('./room-retry.mjs');
    const report=(message,visible=true)=>{
      const line=name+' · '+message;
      log(line);if(visible)announce(line);
    };
    createDesktopScope??=(await import('./desktop-lease.mjs')).desktopScope;
    const desktop=createDesktopScope();
    // CLI와 API는 실제로 쓴 양을 알려 줍니다. 실패하거나 멈춘 요청도 이미 쓴 만큼은 기록합니다.
    payload.onUsage=entry=>usage.add(entry);
    // CLI가 지금 읽고 고치는 파일을 화면의 진행 줄에 보여 줍니다. 앱이 자리 번호를 보냈을 때만 알립니다(예전 앱은 이 줄을 오류로 읽습니다).
    const timeline=payload.roomTimeline===true&&Number.isInteger(payload.roomSteps);
    const stage=payload.roomComputer==='inspect'&&settings?.computerUse!==false?'PC 직접 확인':payload.roomStage==='summary'?'답변 정리':payload.roomWrite?'파일 수정 요청':payload.structured?'작업 검토':payload.roomStage==='review'&&!payload.roomProject&&!payload.roomScope?'프로젝트 미연결 · 답변 작성':'답변 작성';
    const mark=state=>{if(timeline)showStep({seat:payload.roomSteps,detail:stage+' '+state});};
    mark('시작');
    steps=stepWatcher({clock,record:timeline?detail=>showStep({seat:payload.roomSteps,detail}):undefined,emit:Number.isInteger(payload.roomSteps)?text=>showStep({seat:payload.roomSteps,text}):undefined});
    payload.onStep=step=>{
      if(payload.roomSearch&&step?.kind==='web'&&step.phase==='end')observations.add('web');
      steps.see(step);
    };
    // 생각·멘트·명령·결과 항목(room-detail.mjs)을 화면의 작업 메뉴로 보냅니다. 앱이 자리 번호를 보냈을 때만 알립니다(2026-12-29).
    if(Number.isInteger(payload.roomSteps))payload.onDetail=item=>{
      if(!item||typeof item!=='object')return;
      menu.push(item);
      showStep({seat:payload.roomSteps,item:{...item,at:new Date(clock()).toISOString()}});
    };
    const deliverOnce=p=>p.native&&!p.cli&&!p.api?desktop.use(()=>reply(p)):reply({...p,desktop});
    let claudeReply;
    const send=async p=>{
      // Keep the model outside the answer so tool commands, votes and JSON stay parseable.
      let responseModel;
      if(p.cli&&p.name==='Claude')p={...p,onResponseModel:model=>{responseModel=model;}};
      const answer=await deliverOnce(p);
      claudeReply=responseModel===undefined?null:{answer,responseModel};
      // 앱과 웹은 숫자를 주지 않아 주고받은 글자 수로 어림합니다.
      if(!p.cli&&!p.api&&typeof answer==='string')
        usage.add({service:p.name,model:p.roomModel,route:p.native?'앱':'웹',input:estimateTokens(p.prompt),output:estimateTokens(answer),estimated:true});
      return answer;
    };
    const deliver=request=>recoverRoom(request,send,report);
    const dispatch=async payload=>payload.sourceRoot&&!payload.cli&&!payload.api
      ?await (await import('./project-room.mjs')).projectReply(payload,deliver,log,
          message=>process.stderr.write('@roomSource '+JSON.stringify(message)+'\n'))
      :await deliver(payload);
    let answer;
    try{answer=settings?.computerUse!==false&&['research','work','inspect'].includes(payload.roomComputer)
      ?await (await import('./room-computer.mjs')).withComputer({...payload,report},dispatch,{disabledApps:settings?.disabledApps||[],observe:op=>observations.add(op),lease:async()=>{await desktop.reserve();return desktop.release;}})
      :await dispatch(payload);}
    catch(error){mark('실패 · '+seconds()+'초');throw error;}
    mark('종료 · '+seconds()+'초');
    log('채팅방 요청 끝 · '+name+' · '+seconds()+'초 · 답 '+(typeof answer==='string'?answer.length:0)+'자');
    result={answer};
    if(claudeReply&&claudeReply.answer===answer)result.responseModel=claudeReply.responseModel;
    if(observations.size)result.observations=[...observations].join(",");
    if(videoQuery&&observations.has('web')){
      result.roomVideoQuery=videoQuery;
      if(videoIds){result.roomVideoIds=videoIds;result.roomVideoTitles=videoTitles;}
    }
  }catch(e){
    const message=String(e?.message||e);
    log('채팅방 요청 실패 · '+name+' · '+seconds()+'초 · '+message.replace(/\s+/g,' ').slice(0,200));
    result={error:message.slice(0,350)};
  }finally{
    clearInterval(pulse);
    // 어디에 시간이 들었는지 남깁니다. 파일을 고치는 요청이 오래 걸릴 때 까닭을 찾는 데 씁니다.
    const spent=steps?.summary();if(spent)log('채팅방 단계 · '+name+' · '+spent);
    if(menu.length){const {detailSummary}=await import('./room-detail.mjs');log('채팅방 메뉴 · '+name+' · '+detailSummary(menu));}
    await recordRoomTokens(usage.entries(),{dir:tokenDir,now:clock()});
    await finishRoomActivity(marker,{now:clock()});
  }
  return result;
}
