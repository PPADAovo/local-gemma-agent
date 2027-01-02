// 화면에 보이는 체스판을 읽고 끝날 때까지 두는 도구 (2027-01-02).
// 배경: 로컬 모델은 그림만 보고 칸 위치와 말을 맞히지 못해 엉뚱한 곳을 누르고 "두었다"고 하거나 사용자에게 첫 수를 부탁했습니다.
// 여기서는 모델이 추측하지 않습니다. 판의 격자와 말의 유무·색을 픽셀로 읽고, 규칙상 가능한 수와 맞춰 국면을 따라갑니다.
import {fromFen,toFen,START,legalMoves,applyMove,gameStatus,chooseMove,moveName,colorOf} from './chess-rules.mjs';

import fs from 'node:fs/promises';
import path from 'node:path';

// image: {width,height,data(RGBA)}
const near=(a,b,limit)=>Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1])+Math.abs(a[2]-b[2])<limit;
const middle=list=>{const s=list.slice().sort((a,b)=>a-b);return s[s.length>>1];};
const light=c=>c[0]*0.3+c[1]*0.59+c[2]*0.11;
const at=(img,x,y)=>{const i=(Math.max(0,Math.min(img.height-1,Math.round(y)))*img.width+Math.max(0,Math.min(img.width-1,Math.round(x))))*4;return [img.data[i],img.data[i+1],img.data[i+2]];};

// 밝은 칸과 어두운 칸이 번갈아 나오는 8x8 격자를 찾습니다. 칸 모서리 안쪽만 보므로 말이 있어도 됩니다.
export function findBoard(img){
  const short=Math.min(img.width,img.height),hits=[];
  const corner=(x,y,s,r,c)=>{const e=Math.max(3,s*0.07);return at(img,x+c*s+e,y+r*s+e);};
  for(let s=Math.floor(short/8);s>=Math.max(18,short/22);s--){
    for(let y=0;y+8*s<=img.height+2;y+=3)for(let x=0;x+8*s<=img.width+2;x+=3){
      const a=corner(x,y,s,0,0),b=corner(x,y,s,0,1);
      if(near(a,b,24)||!near(a,corner(x,y,s,1,1),30)||!near(b,corner(x,y,s,1,0),30)||!near(a,corner(x,y,s,3,3),60)||!near(b,corner(x,y,s,4,3),60))continue;
      const even=[],odd=[];
      for(let r=0;r<8;r++)for(let c=0;c<8;c++)for(const [dx,dy] of [[0,0],[1,0],[0,1],[1,1]]){
        const e=Math.max(3,s*0.07);((r+c)%2?odd:even).push(at(img,x+(c+dx)*s+(dx?-e:e),y+(r+dy)*s+(dy?-e:e)));
      }
      const mid=l=>[0,1,2].map(k=>middle(l.map(p=>p[k]))),m0=mid(even),m1=mid(odd),gap=Math.abs(m0[0]-m1[0])+Math.abs(m0[1]-m1[1])+Math.abs(m0[2]-m1[2]);
      if(gap<24)continue;
      const good=even.filter(p=>near(p,m0,gap*0.45)).length+odd.filter(p=>near(p,m1,gap*0.45)).length;
      if(good>=112)hits.push({x,y,s,good});
    }
    if(hits.length&&s<Math.max(...hits.map(h=>h.s))-6)break;
  }
  if(!hits.length)return null;
  const top=Math.max(...hits.map(h=>h.good)),best=hits.filter(h=>h.good===top),size=middle(best.map(h=>h.s)),same=best.filter(h=>Math.abs(h.s-size)<=1);
  const avg=k=>same.reduce((n,h)=>n+h[k],0)/same.length;
  return {x:avg('x'),y:avg('y'),size:avg('s')};
}
// 그 자리에 밝고 어두운 칸이 아직 번갈아 있는지. 강조된 칸 몇 개는 달라도 됩니다.
export function boardStillThere(img,b){
  const e=Math.max(3,b.size*0.07),even=[],odd=[];
  for(let r=0;r<8;r++)for(let c=0;c<8;c++)((r+c)%2?odd:even).push(at(img,b.x+c*b.size+e,b.y+r*b.size+e),at(img,b.x+(c+1)*b.size-e,b.y+(r+1)*b.size-e));
  const mid=l=>[0,1,2].map(k=>middle(l.map(p=>p[k]))),m0=mid(even),m1=mid(odd),gap=Math.abs(m0[0]-m1[0])+Math.abs(m0[1]-m1[1])+Math.abs(m0[2]-m1[2]);
  return gap>=24&&even.filter(p=>near(p,m0,gap*0.45)).length+odd.filter(p=>near(p,m1,gap*0.45)).length>=104;
}
// 칸마다 말이 있는지(filled)와 말의 밝기(tone), 모양(shape)을 읽습니다.
export function readCells(img,board){
  const cells=[],N=14;
  for(let r=0;r<8;r++)for(let c=0;c<8;c++){
    const x=board.x+c*board.size,y=board.y+r*board.size,s=board.size,e=Math.max(3,s*0.07);
    const edge=[[e,e],[s-e,e],[e,s-e],[s-e,s-e]].map(([dx,dy])=>at(img,x+dx,y+dy)),back=[0,1,2].map(k=>middle(edge.map(p=>p[k])));
    let count=0,total=0;const shape=[];
    for(let i=0;i<N;i++)for(let j=0;j<N;j++){
      const p=at(img,x+s*(0.14+0.72*(j+0.5)/N),y+s*(0.1+0.8*(i+0.5)/N)),on=!near(p,back,48);
      if(on){count++;total+=light(p);}
      shape.push(on?light(p):0);
    }
    cells.push({filled:count/(N*N)>=0.16,cover:count/(N*N),tone:count?total/count:0,shape});
  }
  return cells;
}
const flip=list=>list.slice().reverse();
const mapOf=pos=>pos.board.map(x=>x?colorOf(x):'-').join('');
// 말의 밝기 경계: 채워진 칸을 밝은 무리와 어두운 무리로 나눕니다.
function toneLine(cells){
  const tones=cells.filter(c=>c.filled).map(c=>c.tone).sort((a,b)=>a-b);let cut=0,wide=0;
  for(let i=1;i<tones.length;i++)if(tones[i]-tones[i-1]>wide){wide=tones[i]-tones[i-1];cut=(tones[i]+tones[i-1])/2;}
  return wide>=12?cut:null;
}
const observe=(cells,line,bottom)=>{const list=cells.map(c=>c.filled?(c.tone>line?'w':'b'):'-');return (bottom==='w'?list:flip(list)).join('');};
// 처음 배치(또는 상대가 첫 수만 둔 상태)에서 우리 색과 국면을 정합니다.
export function startFrom(cells){
  const line=toneLine(cells);if(line===null)return null;
  const begin=fromFen(START),choices=[begin,...legalMoves(begin).map(m=>applyMove(begin,m))];
  for(const bottom of ['w','b']){const seen=observe(cells,line,bottom),pos=choices.find(p=>mapOf(p)===seen);if(pos)return {line,bottom,pos};}
  return null;
}
const SHAPE_ORDER='rnbqkbnr';
export function learnShapes({cells,bottom,pos}){
  const own=bottom==='w'?cells:flip(cells),shapes={};
  pos.board.forEach((x,i)=>{if(x)(shapes[x]??=[]).push(own[i].shape.map(Math.round));});
  return shapes;
}
const unlike=(a,b)=>{let n=0;for(let i=0;i<a.length;i++)n+=Math.abs(a[i]-b[i]);return n/a.length;};
// 게임 중간부터 볼 때는 전에 외운 말 모양과 비교해 국면을 만듭니다. 어느 쪽 차례인지는 화면만으로 모르므로 우리 차례로 둡니다.
export function readByShape(cells,memory){
  if(!memory?.shapes||memory.line==null)return null;
  for(const bottom of ['w','b']){
    const own=bottom==='w'?cells:flip(cells);let sum=0,count=0;
    const board=own.map(c=>{
      if(!c.filled)return '';
      const color=c.tone>memory.line?'w':'b';let best='',low=Infinity;
      for(const [piece,list] of Object.entries(memory.shapes))if(colorOf(piece)===color)for(const s of list){const d=unlike(s,c.shape);if(d<low){low=d;best=piece;}}
      sum+=low;count++;return best;
    });
    const one=k=>board.filter(x=>x===k).length===1;
    if(!one('K')||!one('k')||sum/Math.max(1,count)>22)continue;
    // 아래쪽이 우리 편입니다. 판 아래 절반에 우리 말이 더 많은 쪽을 고릅니다.
    const lower=board.slice(32).filter(x=>x&&colorOf(x)===bottom).length,upper=board.slice(0,32).filter(x=>x&&colorOf(x)===bottom).length;
    if(bottom==='w'?lower<upper:upper<lower)continue;
    const castling=(board[60]==='K'?(board[63]==='R'?'K':'')+(board[56]==='R'?'Q':''):'')+(board[4]==='k'?(board[7]==='r'?'k':'')+(board[0]==='r'?'q':''):'');
    return {line:memory.line,bottom,pos:{board,turn:bottom,castling,ep:-1,half:0,full:20}};
  }
  return null;
}

// 판이 끝날 때까지 둡니다. 화면 읽기(capture)와 조작(drag·tap)은 부르는 쪽이 넘깁니다.
export async function playChess({capture,drag,tap,words=async()=>'',level=1000,random=Math.random,sleep=ms=>new Promise(ok=>setTimeout(ok,ms)),stopped=()=>false,report=()=>{},log=()=>{},memory=null,remember=()=>{},limitMs=45*60000,poll=900,now=Date.now}){
  const until=now()+limitMs,moves=[];
  let board=null,state=null,misses=0,rereads=0;
  const done=(ok,text,extra={})=>({ok,text,moves:moves.slice(),fen:state?toFen(state.pos):'',...extra});
  const see=async()=>{
    const img=await capture(),same=board&&board.w===img.width&&board.h===img.height;
    // 한 번 찾은 판은 창 크기가 그대로면 그 자리에 있습니다. 다시 찾으면 한 줄 밀린 격자를 고를 수 있어, 그 자리에 판이 아직 있는지만 봅니다.
    if(same&&boardStillThere(img,board)){board.frame=img.frame;return readCells(img,board);}
    const found=findBoard(img);if(!found)return null;
    board={...found,w:img.width,h:img.height,frame:img.frame};return readCells(img,board);
  };
  // 움직이는 중간 장면을 읽지 않게 두 번 연속 같은 모습일 때만 받아들입니다.
  const settled=async()=>{
    let last=null;
    for(let i=0;i<8;i++){
      const cells=await see(),line=state?.line??(cells&&toneLine(cells));
      const key=cells?cells.map(c=>c.filled?(c.tone>(line??0)?'w':'b'):'-').join(''):'';
      if(key===last)return cells;
      last=key;await sleep(350);
    }
    return null;
  };
  const point=i=>{const k=state.bottom==='w'?i:63-i;return {x:board.x+((k%8)+0.5)*board.size,y:board.y+((k>>3)+0.55)*board.size,frame:board.frame};};
  const note=m=>{moves.push(moveName(m));};
  while(now()<until){
    if(await stopped())return done(false,'중지했습니다.',{stopped:true});
    const cells=await settled();
    if(!cells){
      if(++misses<5){await sleep(poll*1.5);continue;}
      const text=await words().catch(()=>'');
      return state?done(true,'체스판이 화면에서 사라졌습니다. 게임이 끝난 화면으로 보입니다.',{screen:text,ended:true}):done(false,'화면에서 체스판을 찾지 못했습니다.',{screen:text});
    }
    if(!state){
      state=startFrom(cells);
      if(state){const shapes=learnShapes({cells,...state});remember({line:state.line,shapes});}
      else state=readByShape(cells,memory);
      if(!state){if(++misses<4){await sleep(poll);continue;}return done(false,'체스판은 보이지만 말의 배치를 알아보지 못했습니다. 새 게임의 처음 배치에서 시작하면 둘 수 있습니다.');}
      log('체스판 읽음 · 우리 편 '+(state.bottom==='w'?'밝은 말(백)':'어두운 말(흑)')+' · '+toFen(state.pos));
    }
    const mine=state.bottom,seen=observe(cells,state.line,mine);
    // 상대 차례였다면, 규칙상 가능한 수 가운데 지금 모습과 맞는 것을 찾습니다.
    if(state.pos.turn!==mine){
      if(seen===mapOf(state.pos)&&gameStatus(state.pos)==='playing'){misses=0;await sleep(poll);continue;}
      const m=legalMoves(state.pos).find(x=>mapOf(applyMove(state.pos,x))===seen);
      if(m){state.pos=applyMove(state.pos,m);note(m);misses=0;log('상대 '+moveName(m));}
    }else if(seen!==mapOf(state.pos)){
      // 사용자가 대신 둔 경우: 우리 수 하나, 또는 우리 수와 상대 응수까지 맞춰 봅니다.
      let hit=null;
      for(const a of legalMoves(state.pos)){const p=applyMove(state.pos,a);if(mapOf(p)===seen){hit=[a];break;}const b=legalMoves(p).find(x=>mapOf(applyMove(p,x))===seen);if(b){hit=[a,b];break;}}
      if(hit){for(const m of hit){state.pos=applyMove(state.pos,m);note(m);}misses=0;}
    }
    if(seen!==mapOf(state.pos)){
      if(++misses<8){await sleep(poll);continue;}
      const again=rereads++<3&&(readByShape(cells,memory)||startFrom(cells));
      if(again){log('국면을 다시 읽음');state=again;misses=0;continue;}
      return done(false,'판의 모습이 규칙상 가능한 수와 맞지 않아 멈췄습니다.',{screen:await words().catch(()=>'')});
    }
    misses=0;
    const status=gameStatus(state.pos);
    if(status!=='playing'){
      const won=status==='checkmate'&&state.pos.turn!==mine;
      return done(true,status==='checkmate'?(won?'체크메이트로 이겼습니다.':'체크메이트로 졌습니다.'):'무승부로 끝났습니다.',{ended:true,result:status==='checkmate'?(won?'win':'loss'):'draw'});
    }
    if(state.pos.turn!==mine){await sleep(poll);continue;}
    const m=chooseMove(state.pos,{level,random}),next=applyMove(state.pos,m);
    let moved=false;
    for(let attempt=0;attempt<8&&!moved;attempt++){
      if(await stopped())return done(false,'중지했습니다.',{stopped:true});
      const from=point(m.from),to=point(m.to);
      if(attempt%2===0)await drag(from,to);else{await tap(from);await sleep(250);await tap(to);}
      if(m.promo){await sleep(700);await tap(to);} // 승격할 말 고르기: 도착 칸에 퀸이 먼저 놓이는 화면이 많습니다.
      for(let look=0;look<5&&!moved;look++){
        await sleep(500);
        const after=await settled();if(!after){if(gameStatus(next)!=='playing'){moved=true;}continue;}
        const view=observe(after,state.line,mine);
        if(view===mapOf(state.pos))break; // 아직 그대로면 다른 방법으로 다시 둡니다.
        if(view===mapOf(next)||legalMoves(next).some(x=>mapOf(applyMove(next,x))===view))moved=true;
      }
    }
    if(!moved)return done(false,moveName(m)+' 수를 여덟 번 눌렀지만 판이 바뀌지 않았습니다.',{screen:await words().catch(()=>'')});
    state.pos=next;note(m);
    report('체스 '+Math.ceil(moves.length/2)+'수째 · 우리 '+moveName(m));log('우리 '+moveName(m));
  }
  return done(false,'정한 시간 안에 게임이 끝나지 않았습니다.');
}

// ── 에이전트 연결 ──
const shapesFile=async()=>{const {appDataDir}=await import('./app-data.mjs');return path.join(appDataDir(),'chess-shapes.json');};
export const asksChess=text=>/체스|제스\s*(?:게임|판|를|을)|\bchess\b/i.test(String(text||''));
// 요청에 적힌 실력("레이팅 700 정도"). 없으면 1000으로 둡니다.
export const askedLevel=text=>{const m=/(?:레이팅|엘로|elo|rating)[^\d\n]{0,8}(\d{3,4})|(\d{3,4})\s*(?:점|정도)?\s*(?:레이팅|엘로|elo)/i.exec(String(text||''));return m?Math.min(2000,Math.max(300,Number(m[1]||m[2]))):0;};
const YIELD=/마우스를 양보|포인터가 이동|사용자 입력이|드래그 중|드래그 시작 전/,LOST=/대상 창이 바뀌|창이 바뀌|조작할 창이|앞에 없|활성 창|캡처 뒤|화면을 읽는 동안/;
// execute: 에이전트의 도구 실행기, handle: 체스판이 있는 창 번호
export async function playOnScreen({execute,handle='',level=1000,stopped,report,log=()=>{},fatal=()=>false,sleep=ms=>new Promise(ok=>setTimeout(ok,ms))}){
  const png=(await import('./라이브러리/pngjs/lib/png.js')).default;
  let passive=true,checked=false;
  const look=quiet=>execute({tool:'look',text:'',path:'',boardImage:true,quiet:true,thought:'체스판 확인',...(quiet?{passive:true}:{})});
  const focus=()=>handle?execute({tool:'focus',text:'HWND:'+handle,path:'',quiet:true,thought:'체스판이 있는 창 고르기'}):null;
  const decode=f=>{const img=png.PNG.sync.read(Buffer.from(f.cleanImage,'base64'));return {width:img.width,height:img.height,data:img.data,frame:{left:f.left,top:f.top,scale:f.scale||1,window:f.window}};};
  const capture=async()=>{
    for(let i=0;;i++)try{
      const img=decode(await look(passive));
      // 뒤에 둔 채로는 그림이 비어 나오는 창이 있습니다. 그때만 창을 앞에 두고 읽습니다.
      if(passive&&!checked&&!findBoard(img)){const front=decode(await look(false));if(findBoard(front)){passive=false;checked=true;log('체스판 창을 앞에 두고 읽음');}return front;}
      checked=true;return img;
    }catch(error){if(fatal(error)||i>=4)throw error;await sleep(700);}
  };
  const abs=p=>({x:Math.round(p.frame.left+p.x/p.frame.scale),y:Math.round(p.frame.top+p.y/p.frame.scale)});
  // 사용자가 마우스를 쓰는 동안은 기다렸다가 이어서 합니다. 포기하거나 부탁하지 않습니다.
  const act=async make=>{
    for(let i=0;i<40;i++)try{return await make();}
    catch(error){
      const text=String(error?.message||error);
      if(fatal(error))throw error;
      if(await stopped())return;
      if(YIELD.test(text)){if(!i)report('마우스를 쓰고 계셔서 기다렸다가 이어 갑니다.');await sleep(1200);continue;}
      if(LOST.test(text)||i<3){await focus()?.catch?.(()=>{});await sleep(500);continue;}
      throw error;
    }
  };
  const drag=(a,b)=>act(async()=>{await focus();await look(false);return execute({tool:'drag',points:[abs(a),abs(b)],frameWindow:a.frame.window,quiet:true,thought:'체스 말 옮기기'});});
  const tap=p=>act(()=>{const q=abs(p);return execute({tool:'click',text:'체스 칸',path:'',absX:q.x,absY:q.y,observedHandle:p.frame.window?.handle,quiet:true,thought:'체스 칸 누르기'});});
  const words=async()=>{const f=await execute({tool:'look',text:'',path:'',quiet:true,thought:'게임 뒤 화면 확인'});return (f?.elements||[]).filter(e=>e.type==='OcrText').map(e=>e.name).join(' | ').slice(0,600);};
  let memory=null;try{memory=JSON.parse(await fs.readFile(await shapesFile(),'utf8'));}catch{}
  return playChess({capture,drag,tap,words,level,sleep,stopped,report,log,memory,
    remember:m=>{memory=m;shapesFile().then(f=>fs.writeFile(f,JSON.stringify(m))).catch(()=>{});}});
}
