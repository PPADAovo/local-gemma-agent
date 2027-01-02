// 체스 규칙과 수 고르기 (2027-01-02). 외부 AI나 인터넷 없이 이 PC에서만 계산합니다.
// 칸 번호: 0=a8 … 7=h8 … 56=a1 … 63=h1. 백은 대문자, 흑은 소문자.
const KNIGHT=[[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
const KING=[[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]];
const ROOK=[[-1,0],[1,0],[0,-1],[0,1]],BISHOP=[[-1,-1],[-1,1],[1,-1],[1,1]];
export const colorOf=p=>p?(p===p.toUpperCase()?'w':'b'):'';
export const squareName=i=>'abcdefgh'[i%8]+(8-Math.floor(i/8));
export const moveName=m=>squareName(m.from)+squareName(m.to)+(m.promo||'');
export const START='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function fromFen(fen){
  const [rows,turn,castling,ep,half,full]=String(fen).trim().split(/\s+/);
  const board=[];
  for(const ch of rows.replace(/\//g,''))if(/\d/.test(ch))board.push(...Array(Number(ch)).fill(''));else board.push(ch);
  if(board.length!==64)throw Error('체스 국면을 읽지 못했습니다.');
  return {board,turn:turn==='b'?'b':'w',castling:!castling||castling==='-'?'':castling,ep:!ep||ep==='-'?-1:'abcdefgh'.indexOf(ep[0])+(8-Number(ep[1]))*8,half:Number(half)||0,full:Number(full)||1};
}
export function toFen(p){
  let rows='';
  for(let r=0;r<8;r++){let gap=0;for(let c=0;c<8;c++){const x=p.board[r*8+c];if(!x)gap++;else{if(gap)rows+=gap;gap=0;rows+=x;}}if(gap)rows+=gap;if(r<7)rows+='/';}
  return [rows,p.turn,p.castling||'-',p.ep<0?'-':squareName(p.ep),p.half,p.full].join(' ');
}
export function attacked(board,at,by){
  const r=at>>3,c=at&7,mine=x=>by==='w'?x:x.toLowerCase();
  const pr=by==='w'?r+1:r-1;
  for(const pc of [c-1,c+1])if(pr>=0&&pr<8&&pc>=0&&pc<8&&board[pr*8+pc]===mine('P'))return true;
  for(const [dr,dc] of KNIGHT){const y=r+dr,x=c+dc;if(y>=0&&y<8&&x>=0&&x<8&&board[y*8+x]===mine('N'))return true;}
  for(const [dr,dc] of KING){const y=r+dr,x=c+dc;if(y>=0&&y<8&&x>=0&&x<8&&board[y*8+x]===mine('K'))return true;}
  for(const [dirs,piece] of [[ROOK,'R'],[BISHOP,'B']])for(const [dr,dc] of dirs)
    for(let y=r+dr,x=c+dc;y>=0&&y<8&&x>=0&&x<8;y+=dr,x+=dc){const q=board[y*8+x];if(q){if(q===mine(piece)||q===mine('Q'))return true;break;}}
  return false;
}
export const inCheck=(p,color=p.turn)=>attacked(p.board,p.board.indexOf(color==='w'?'K':'k'),color==='w'?'b':'w');
export function applyMove(p,m){
  const board=p.board.slice(),piece=board[m.from],white=colorOf(piece)==='w',kind=piece.toUpperCase(),taken=board[m.to];
  board[m.to]=m.promo?(white?m.promo.toUpperCase():m.promo):piece;board[m.from]='';
  if(kind==='P'&&m.to===p.ep)board[m.to+(white?8:-8)]='';
  if(kind==='K'&&Math.abs(m.to-m.from)===2){const right=m.to>m.from,rook=right?m.to+1:m.to-2;board[right?m.to-1:m.to+1]=board[rook];board[rook]='';}
  let castling=p.castling;
  const drop=x=>{castling=castling.replace(x,'');};
  if(kind==='K')white?(drop('K'),drop('Q')):(drop('k'),drop('q'));
  for(const at of [m.from,m.to]){if(at===63)drop('K');if(at===56)drop('Q');if(at===7)drop('k');if(at===0)drop('q');}
  return {board,turn:p.turn==='w'?'b':'w',castling,ep:kind==='P'&&Math.abs(m.to-m.from)===16?(m.to+m.from)/2:-1,half:kind==='P'||taken?0:p.half+1,full:p.full+(p.turn==='b'?1:0)};
}
function roughMoves(p){
  const out=[],{board,turn}=p,white=turn==='w';
  for(let from=0;from<64;from++){
    const piece=board[from];if(!piece||colorOf(piece)!==turn)continue;
    const r=from>>3,c=from&7,kind=piece.toUpperCase();
    if(kind==='P'){
      const step=white?-8:8,last=white?0:7,add=to=>{if(to>>3===last)for(const promo of 'qrbn')out.push({from,to,promo});else out.push({from,to,promo:''});};
      if(!board[from+step]){add(from+step);if(r===(white?6:1)&&!board[from+2*step])out.push({from,to:from+2*step,promo:''});}
      for(const dc of [-1,1]){if(c+dc<0||c+dc>7)continue;const to=from+step+dc;if(board[to]?colorOf(board[to])!==turn:to===p.ep)add(to);}
      continue;
    }
    const go=(dirs,slide)=>{for(const [dr,dc] of dirs)for(let y=r+dr,x=c+dc;y>=0&&y<8&&x>=0&&x<8;y+=dr,x+=dc){const to=y*8+x;if(!board[to])out.push({from,to,promo:''});else{if(colorOf(board[to])!==turn)out.push({from,to,promo:''});break;}if(!slide)break;}};
    if(kind==='N')go(KNIGHT,false);
    if(kind==='R'||kind==='Q')go(ROOK,true);
    if(kind==='B'||kind==='Q')go(BISHOP,true);
    if(kind==='K'){
      go(KING,false);
      const enemy=white?'b':'w',home=white?60:4;
      if(from===home&&!attacked(board,home,enemy)){
        if(p.castling.includes(white?'K':'k')&&!board[home+1]&&!board[home+2]&&!attacked(board,home+1,enemy))out.push({from,to:home+2,promo:''});
        if(p.castling.includes(white?'Q':'q')&&!board[home-1]&&!board[home-2]&&!board[home-3]&&!attacked(board,home-1,enemy))out.push({from,to:home-2,promo:''});
      }
    }
  }
  return out;
}
export const legalMoves=p=>roughMoves(p).filter(m=>!inCheck({...applyMove(p,m)},p.turn));
export function gameStatus(p){
  if(!legalMoves(p).length)return inCheck(p)?'checkmate':'stalemate';
  const rest=p.board.filter(x=>x&&x.toUpperCase()!=='K');
  return p.half>=100||!rest.length||rest.length===1&&/[BN]/i.test(rest[0])?'draw':'playing';
}
const VALUE={P:100,N:310,B:325,R:500,Q:900,K:0};
function score(p){
  let total=0;
  for(let i=0;i<64;i++){
    const x=p.board[i];if(!x)continue;
    const kind=x.toUpperCase(),white=x===kind,r=white?i>>3:7-(i>>3),c=i&7,mid=3.5-Math.max(Math.abs(c-3.5),Math.abs(r-3.5));
    let v=VALUE[kind];
    if(kind==='P')v+=(6-r)*6+(c>1&&c<6?mid*6:0);else if(kind==='N'||kind==='B')v+=mid*10;else if(kind==='K')v-=mid*12;else v+=mid*3;
    total+=white?v:-v;
  }
  return p.turn==='w'?total:-total;
}
const gain=(p,m)=>(p.board[m.to]?VALUE[p.board[m.to].toUpperCase()]*10-VALUE[p.board[m.from].toUpperCase()]/10:0)+(m.promo?800:0);
function search(p,depth,low,high,ply){
  if(depth<=0){
    const still=score(p);if(still>=high||depth<=-4)return still;low=Math.max(low,still);
    for(const m of roughMoves(p).filter(m=>p.board[m.to]).sort((a,b)=>gain(p,b)-gain(p,a))){
      const next=applyMove(p,m);if(inCheck(next,p.turn))continue;
      const v=-search(next,depth-1,-high,-low,ply+1);if(v>=high)return v;if(v>low)low=v;
    }
    return low;
  }
  const moves=legalMoves(p).sort((a,b)=>gain(p,b)-gain(p,a));
  if(!moves.length)return inCheck(p)?-100000+ply:0;
  for(const m of moves){const v=-search(applyMove(p,m),depth-1,-high,-low,ply+1);if(v>=high)return v;if(v>low)low=v;}
  return low;
}
// level(대략의 레이팅)이 낮을수록 평가가 흐려지고 가끔 아무 수나 둡니다. 700이면 실수가 잦습니다.
export function chooseMove(p,{level=1000,random=Math.random}={}){
  const moves=legalMoves(p);if(!moves.length)return null;
  const weak=Math.min(1,Math.max(0,(1800-level)/1400));
  if(random()<weak*0.16)return moves[Math.floor(random()*moves.length)];
  const blur=weak*weak*260;
  let best=null,top=-Infinity;
  for(const m of moves){
    const next=applyMove(p,m);
    let v=-search(next,1,-Infinity,Infinity,1);
    if(Math.abs(v)<90000)v+=(random()+random()+random()-1.5)*blur;
    if(v>top){top=v;best=m;}
  }
  return best;
}
