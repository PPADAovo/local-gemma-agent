// 오스카 전용 연속 대국. 입력은 에이전트의 창 권한과 중지 확인을 그대로 거친다.
import fs from 'node:fs/promises';
import path from 'node:path';
import {appDataDir} from './app-data.mjs';
import {findBoard,boardStillThere,readCells,startFrom,readByShape,askedLevel} from './chess-board.mjs';
import * as C from './chess-rules.mjs';
import png from './라이브러리/pngjs/lib/png.js';

export function oscarRequest(text){
  const t=String(text).trim();
  if(!/오스카|oscar/i.test(t)||!/체스|chess|대결/i.test(t)||
     /하지\s*마|말아|금지|설명|방법|코드|만들|수정|취소|멈|중단|중지|그만|어떻게|가능|말고|알려|[?？]/.test(t))return null;
  const n=t.match(/(?<![\d.,])(\d{1,3}|한|두|세)\s*판/);
  const resume=/이어|재개|이어서/.test(t);
  if(!n&&!resume)return null;
  const goal=n?Number(({한:1,두:2,세:3})[n[1]]||n[1]):0;
  if((n&&!goal)||!/(?:둬|두자|두어|두고|두기|두세요|진행|시작|해\s*줘|해라|반복|돌려|재개|끝내|이어)/.test(t))return null;
  return {goal,level:askedLevel(t)||700,resume,reset:/처음부터|새로\s*시작/.test(t)};
}
const map=p=>p.board.map(x=>C.colorOf(x)||'-').join('');
const observe=(cells,line,side)=>{
  const s=cells.map(c=>!c.filled?'-':c.tone>line?'w':'b');
  return (side==='b'?s.reverse():s).join('');
};
export function reconcile(s,seen){
  let p=C.fromFen(s.fen);const steps=[];
  if(map(p)!==seen&&p.turn===s.side&&s.pending){
    const m=C.legalMoves(p).find(m=>C.moveName(m)===s.pending);
    if(!m)return null;
    p=C.applyMove(p,m);steps.push(s.pending);
  }
  if(map(p)!==seen&&p.turn!==s.side){
    const m=C.legalMoves(p).find(m=>map(C.applyMove(p,m))===seen);
    if(m){p=C.applyMove(p,m);steps.push(C.moveName(m));}
  }
  if(map(p)===seen)return {p,steps};
  // 드래그가 중간에 끊겨 다른 합법 수가 놓였을 때, 유일하게 맞는 수순만 복구한다.
  const before=C.fromFen(s.fen);
  if(before.turn!==s.side)return null;
  let found=null;
  for(const a of C.legalMoves(before)){
    const next=C.applyMove(before,a);
    if(map(next)===seen)return {p:next,steps:[C.moveName(a)]};
    for(const b of C.legalMoves(next)){
      const last=C.applyMove(next,b);
      if(map(last)!==seen)continue;
      if(found)return null;
      found={p:last,steps:[C.moveName(a),C.moveName(b)]};
    }
  }
  return found;
}
export function oscarFace(im,b){
  const s=b.size;let skin=0,shirt=0;
  for(let y=1;y<48;y++)for(let x=3;x<36;x++){
    const i=4*(Math.round(b.y-y*s/18)*im.width+Math.round(b.x+x*s/18));
    const [r,g,blue]=im.data.subarray(i,i+3);
    if(r>160&&r-g>33&&blue<170)skin++;
    if(r>186&&blue>155&&r-g>35)shirt++;
  }
  return skin>30&&shirt>20;
}
// 모서리의 두 대각선과 상하좌우 여백을 모두 확인한다. 광고 본문과 설치 버튼은 대상이 아니다.
export function closeMark(im){
  const {width:w,height:h,data}=im;
  const lum=(x,y)=>data[4*(Math.round(y)*w+Math.round(x))+1];
  let best=null;
  for(const dir of [-1,1])for(let y=Math.round(h*.052);y<h*.168;y++)for(let off=Math.round(w*.045);off<w*.165;off++){
    const x=dir===1?off:w-off,center=lum(x,y);
    if(center>85&&center<174)continue;
    for(let r=Math.max(4,Math.round(w*.01));r<=w*.025;r++){
      let score=0,ok=true;
      for(const [a,b] of [[1,1],[1,-1],[-1,1],[-1,-1]]){
        for(let j=Math.max(3,Math.round(r*.62));j<=r;j++){
          const d=lum(x+a*j,y+b*j),e=lum(x+a*j,y),f=lum(x,y+b*j);
          if(Math.abs(center-d)>85||Math.min(Math.abs(d-e),Math.abs(d-f))<54){ok=false;break;}
          score+=Math.abs(d-e)+Math.abs(d-f);
        }
        if(!ok)break;
      }
      if(ok&&score>1700&&score>(best?.score||0))best={x,y,score};
    }
  }
  return best;
}
const norm=x=>String(x||'').replace(/\s/g,'');
export function menu(s,rows,im){
  const text=rows.map(r=>norm(r.name)).join('|');
  const pick=re=>rows.find(r=>re.test(norm(r.name))&&r.y>im.height*.08&&r.x>0&&r.x<im.width);
  const oscar=pick(/^오스카와?대결하기(?:\+?\d+XP)?$/i);
  const go=pick(/^(?:다시)?게임시작하기$|^다시대결하기$|^다시하기$/);
  const next=pick(/^(?:계속하기|계속)$/);
  const result=(/매치복습하기|게임수/.test(text)&&/총XP|엘로|일로|Elo/i.test(text))||/^승리$|^패배$|(?:^|\|)(?:승리|패배|시간종료|게임오버)(?:!|\||$)|체크메이트|체크메잇|스테일메이트|무승부|비겼|승리했|패배했|이겼|졌습니다|졌어요|시간초과|게임종료|대결종료|게임완료|게임끝|시간이다|기물부족|반복수|동점/.test(text);
  if(s.phase==='playing'){
    if(oscar&&!result)return {kind:'restart',...oscar};
    if(s.moves?.length&&((result&&(next||go||/승리|패배|체크메이트|무승부/.test(text)))||(s.terminal&&next)))return {kind:'finish'};
    return null;
  }
  if(oscar)return {kind:'start',...oscar};
  if(s.phase==='ready')return null;
  const streak=rows.find(r=>r.y>im.height*.85&&/^(?:나이스|좋아요|멋져요|훌륭해요)[,!]?.{0,15}$/.test(norm(r.name)));
  if(s.phase==='after'&&/연속학습/.test(text)&&streak&&streak.y>im.height*.85&&streak.x>im.width*.32)return {kind:'continue',...streak};
  const chest=pick(/^상자열기$/);
  if(s.phase==='after'&&chest&&chest.y>im.height*.78&&/퀘스트/.test(text)&&!/구입|구매|결제|광고|구독/.test(text))return {kind:'chest',...chest};
  const decline=pick(/^(?:아니요|아니오)[,.]?[괜랜왠]찮아요[.!]?$/);
  if(s.phase==='after'&&s.continues>0&&((/듀오링고/.test(text)&&/구독|무료체험|슈퍼/.test(text))||(/보석|XP|경험치/.test(text)&&/더받기|추가로받기|두배/.test(text)))){
    return decline&&decline.y>im.height*.72?{kind:'decline',...decline}:null;
  }
  const ads=/광고|광고주|설치하기|[Ss]ponsored|[Aa]dvertisement|[Gg]oogle[Pp]lay|[Aa]d[Cc]hoices|지금설치|다운로드|더알아보기/.test(text);
  if(s.phase==='after'&&s.continues>0&&!oscar&&!result){
    const close=pick(/^(?:광고닫기|광고건너뛰기|CloseAd)$/i);
    if(close&&close.y<im.height*.2)return {kind:'ad',...close};
    if(ads||(!next&&!go&&!/체스|오스카|듀오링고|로그인|구독|결제|구매|시스템|설정|허용/.test(text))){
      const x=closeMark(im);
      if(x)return {kind:'ad',...x};
    }
  }
  if(ads||/무료체험|구독하기|결제하기|구매하기|친구와대결|랜덤대결/.test(text))return null;
  if(next&&s.continues<6)return {kind:'continue',...next};
  if(go&&(/오스카|체스|대결|게임시작하기/.test(text)||result))return {kind:'start',...go};
  return null;
}
export function finishGame(s){
  if(s.phase!=='playing'||!s.moves?.length)return false;
  s.completed++;s.phase='after';s.continues=0;
  s.history.push({side:s.side,moves:s.moves,final:s.fen,result:s.terminal||'screen',at:new Date().toISOString()});
  for(const k of ['side','moves','fen','pending','line','terminal'])delete s[k];
  return true;
}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const phone=w=>/^(?:YourPhoneAppProxyHost|PhoneExperienceHost)(?:\.exe)?$/i.test(w.process||'')&&!/^휴대폰과 연결$/.test(w.title);
export async function runOscar({execute,request,report=()=>{},log=()=>{},stopped=()=>false,dir=appDataDir(),sleep=pause,now=Date.now}){
  await fs.mkdir(dir,{recursive:true});
  const file=path.join(dir,'oscar-chess.json'),lock=file+'.lock',flag=path.join(dir,'oscar-stop');
  let lease;
  try{lease=await fs.open(lock,'wx');}catch(err){
    if(err.code!=='EEXIST')throw err;
    const pid=Number(await fs.readFile(lock,'utf8'));
    if(!pid)throw Error('다른 오스카 작업이 시작 중입니다.');
    try{process.kill(pid,0);throw Error('이미 오스카 대국을 진행하고 있습니다.');}catch(other){if(other.code!=='ESRCH')throw other;}
    await fs.unlink(lock);lease=await fs.open(lock,'wx');
  }
  try{
    await lease.writeFile(String(process.pid));await fs.rm(flag,{force:true});
    let s;
    try{s=JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,''));}catch(err){if(err.code!=='ENOENT')throw err;}
    if(request.resume&&!s)throw Error('이어서 진행할 대국이 없습니다.');
    if(!s||request.reset||(s.completed>=s.goal&&!request.resume)){
      if(!request.goal)throw Error('목표 판 수가 필요합니다.');
      s={goal:request.goal,completed:0,level:request.level,phase:'ready',history:[],continues:0};
    }else if(request.goal&&s.goal!==request.goal)throw Error('기존 '+s.goal+'판 작업이 남아 있습니다. 오스카 체스 이어서 진행 또는 처음부터 새로 시작을 지정하세요.');
    const summary=()=> '오스카 체스 '+s.completed+'/'+s.goal+'판 완료';
    const done=reason=>({ok:s.completed>=s.goal,text:summary()+' · '+reason,completed:s.completed});
    if(s.completed>=s.goal)return done('목표에 도달했습니다.');
    const save=async()=>{
      s.updated=new Date().toISOString();
      await fs.writeFile(file+'.tmp',JSON.stringify(s));await fs.rename(file+'.tmp',file);
    };
    const check=async()=>{
      if(await stopped()||await fs.stat(flag).catch(()=>null))throw Object.assign(Error(summary()+' · 중지했습니다.'),{code:'USER_STOP'});
    };
    await check();
    const list=await execute({tool:'windows',quiet:true,thought:'휴대폰 화면 확인'});
    const choices=list.windows.filter(phone);
    if(choices.length!==1)return done('휴대폰 화면 창 하나를 확인할 수 없어 입력을 멈췄습니다.');
    const win=choices[0];
    const act=async a=>{await check();return execute({quiet:true,path:'',text:'',...a});};
    await act({tool:'focus',text:'HWND:'+win.handle,thought:'오스카 체스 창 선택'});
    const look=async(ocr=false)=>{
      const f=await act({tool:'look',boardImage:true,boardText:ocr,focusedWindow:win,thought:'오스카 체스 화면 확인'});
      if(String(f.window?.handle)!==String(win.handle)||Number(f.window.pid)!==Number(win.pid))throw Error('휴대폰 창이 바뀌었습니다.');
      const im=png.PNG.sync.read(Buffer.from(f.cleanImage,'base64'));
      im.f=f;
      im.rows=(f.elements||[]).filter(e=>e.type==='OcrText').map(e=>({name:e.name,x:e.ix??(e.x-f.left)*(f.scale||1),y:e.iy??(e.y-f.top)*(f.scale||1)}));
      return im;
    };
    const xy=(im,x,y)=>({x:Math.round(im.f.left+x/(im.f.scale||1)),y:Math.round(im.f.top+y/(im.f.scale||1))});
    const tap=async(im,x,y,why)=>{
      const p=xy(im,x,y);
      await act({tool:'click',absX:p.x,absY:p.y,observedHandle:win.handle,observedRect:im.f.window.rect,thought:why});
    };
    let board=null,previous='',idle=now(),attempts=0,lastMove=-Infinity,menuKey='',lastButton='',lastTime=-Infinity,closes=0;
    const memory=async()=>JSON.parse(await fs.readFile(path.join(dir,'chess-shapes.json'),'utf8').catch(()=>'null'));
    await save();report(summary()+' · 실력 '+s.level);
    let interruptions=0;
    while(s.completed<s.goal){
      try{
      await check();
      if(now()-idle>110000)return done('화면을 확인하지 못해 멈췄습니다. 오스카 체스 이어서 진행으로 재개할 수 있습니다.');
      await sleep(105);
      let im=await look();
      if(!board||!boardStillThere(im,board))board=findBoard(im);
      if(!board||!oscarFace(im,board)||s.terminal||now()-idle>18000){
        previous='';im=await look(true);
        const action=menu(s,im.rows,im);
        if(!action&&board&&oscarFace(im,board)&&!s.terminal&&boardStillThere(im,board)){
          // 장시간 응답이 없을 때만 종료 팝업도 찾아본 뒤 다시 같은 판을 관찰한다.
          previous=readCells(im,board).map(c=>c.filled?(c.tone>145?'w':'b'):'-').join('');
        }else{
        if(!action){menuKey='';await sleep(700);continue;}
        const key=action.kind+':'+Math.round(action.x||0)+':'+Math.round(action.y||0);
        if(menuKey!==key){menuKey=key;continue;}
        if(action.kind==='finish'){
          if(finishGame(s)){await save();report(summary());log(summary());idle=now();closes=0;menuKey='';}
          continue;
        }
        if(key===lastButton&&now()-lastTime<4200)continue;
        if(action.kind==='ad'&&++closes>5)return done('광고 닫기 확인이 필요합니다.');
        const why={chest:'퀘스트 완료 보상 화면 넘기기',decline:'구독 또는 추가 광고 제안 거절',restart:'중단된 판은 집계하지 않고 오스카와 다시 대결',start:'오스카와 대결 시작',ad:'광고 닫기',continue:'계속하기'}[action.kind];
        log(why);await tap(im,action.x,action.y,why);
        if(action.kind==='continue')s.continues++;
        if(action.kind==='start'||action.kind==='restart'){
          s.phase='starting';
          for(const k of ['side','moves','fen','pending','line','terminal'])delete s[k];
        }
        await save();menuKey='';lastButton=key;lastTime=now();await sleep(660);continue;
        }
      }
      menuKey='';
      const cells=readCells(im,board);
      const key=cells.map(c=>c.filled?(c.tone>145?'w':'b'):'-').join('');
      if(previous!==key){previous=key;continue;}
      if(s.phase!=='playing'){
        let start=startFrom(cells);
        if(!start&&s.phase==='ready'&&s.completed===0)start=readByShape(cells,await memory());
        if(!start)continue;
        s.phase='playing';s.side=start.bottom;s.line=start.line;s.fen=C.toFen(start.pos);s.moves=[];s.pending=null;
        await save();idle=now();attempts=0;lastMove=-Infinity;
        log('오스카 '+(s.completed+1)+'판 시작 · '+s.side);report('오스카 '+(s.completed+1)+'/'+s.goal+'판 진행 중');
      }
      const seen=observe(cells,s.line,s.side),match=reconcile(s,seen);
      if(!match){
        // 이전 판의 결과를 놓친 채 새 판이 이미 열렸다면, 이전 판은 완료로 세지 않는다.
        if(now()-idle>14000&&s.moves.length>=4&&startFrom(cells)){
          s.phase='starting';s.pending=null;await save();idle=now();previous='';
        }
        continue;
      }
      const {p,steps}=match,status=C.gameStatus(p);
      if(steps.length){
        interruptions=0;s.moves.push(...steps);s.pending=null;s.fen=C.toFen(p);attempts=0;idle=now();
        log('오스카 '+(s.completed+1)+'판 '+Math.ceil(s.moves.length/2)+'수 · '+steps.join(' '));
        if(s.moves.length%10<steps.length)report('오스카 '+(s.completed+1)+'/'+s.goal+'판 · '+Math.ceil(s.moves.length/2)+'수');
        await save();
      }
      if(status!=='playing'){
        if(!s.terminal){s.terminal=status;await save();}
        await sleep(650);continue;
      }
      if(p.turn!==s.side||now()-lastMove<1250)continue;
      if(++attempts>4)return done('수 이동을 확인하지 못했습니다.');
      const m=s.pending?C.legalMoves(p).find(m=>C.moveName(m)===s.pending):C.chooseMove(p,{level:s.level});
      if(!m)return done('기보를 확인해야 합니다.');
      if(m.promo)m.promo='q';
      s.pending=C.moveName(m);await save();
      const point=i=>{const k=s.side==='w'?i:63-i;return xy(im,board.x+((k%8)+.5)*board.size,board.y+((k>>3)+.52)*board.size);};
      const from=point(m.from),to=point(m.to);
      if(attempts%2===1){
        await act({tool:'drag',points:[from,to],frameWindow:im.f.window,thought:'오스카 체스 '+s.pending});
      }else{
        const press=(a,frame)=>act({tool:'click',absX:a.x,absY:a.y,observedHandle:win.handle,observedRect:frame.f.window.rect,thought:'오스카 체스 '+s.pending});
        await press(from,im);await sleep(300);
        const selected=await look();
        if(!boardStillThere(selected,board)||!oscarFace(selected,board)||selected.f.left!==im.f.left||selected.f.top!==im.f.top)continue;
        await press(to,selected);
      }
      lastMove=now();previous='';await sleep(275);
      }catch(error){
        if(error.code||!/양보|포인터가 이동|사용자 입력이|드래그 중|최소화|조작할 창이 바뀌|대상 창이 바뀌|다른 창에 가려|활성 창|캡처 뒤|화면을 읽는 동안/.test(error.message)||++interruptions>8)throw error;
        report('마우스를 양보하고 휴대폰 화면을 다시 확인합니다.');
        previous='';menuKey='';board=null;
        for(let i=0;i<8;i++){await check();await sleep(1000);}
        await act({tool:'focus',text:'HWND:'+win.handle,thought:'대국 화면 다시 확인'});
      }
    }
    return done('목표에 도달해 다음 대국을 시작하지 않았습니다.');
  }finally{await lease.close();await fs.rm(lock,{force:true});}
}
