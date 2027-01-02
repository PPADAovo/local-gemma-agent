import test from 'node:test';
import assert from 'node:assert/strict';
import {oscarRequest,menu,finishGame,closeMark,reconcile,runOscar} from '../chess-oscar.mjs';
import * as C from '../chess-rules.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import png from '../라이브러리/pngjs/lib/png.js';
const image=new png.PNG({width:360,height:740});image.data.fill(0);
const rows=(...labels)=>labels.map(name=>({name,x:177,y:541}));
const start={phase:'ready',completed:0,history:[],continues:0};
test('오스카 대국 명령과 질문, 중지, 일반 체스 구별',()=>{
  assert.deepEqual(oscarRequest('오스카와 체스 300판 반복해 줘. 레이팅 700'),{goal:300,level:700,resume:false,reset:false});
  for(const t of ['체스 300판 반복해 줘','오스카 체스 300판 반복을 어떻게 해?','오스카 체스 300판 중지','오스카 체스 300판 반복하는 코드 만들어 줘','오스카 체스 1000판 진행'])assert.equal(oscarRequest(t),null);
  assert.ok(oscarRequest('오스카 체스 이어서 진행').resume);
});
test('저장한 이동의 성공, 상대 응수, 화면 변화 없음, 불가능한 배치 구별',()=>{
  const s={side:'w',fen:C.START,pending:'e2e4'},p=C.fromFen(C.START);
  const view=p=>p.board.map(x=>C.colorOf(x)||'-').join('');
  const one=C.applyMove(p,{from:52,to:36}),two=C.applyMove(one,{from:12,to:28});
  assert.deepEqual(reconcile(s,view(p)).steps,[]);
  assert.deepEqual(reconcile(s,view(one)).steps,['e2e4']);
  assert.deepEqual(reconcile(s,view(two)).steps,['e2e4','e7e5']);
  assert.equal(reconcile(s,'-'.repeat(64)),null);
});
test('광고 X는 종료 후 계속하기를 누른 다음에만 선택',()=>{
  const im=new png.PNG({width:360,height:740});im.data.fill(0);
  for(let i=-6;i<=6;i++)for(const d of [-1,1])im.data[((60+i)*360+331+d*i)*4+1]=255;
  assert.equal(closeMark(image),null);
  assert.equal(closeMark(im)?.x,331);
  for(const s of [start,{phase:'playing',moves:['e2e4']},{phase:'after',continues:0}])assert.equal(menu(s,rows('광고','설치하기'),im),null);
  assert.equal(menu({phase:'after',continues:1},rows('광고','설치하기'),im)?.kind,'ad');
  assert.equal(menu({phase:'after',continues:1},rows('광고','설치하기','계속하기'),image),null);
});
test('모의 300판에서 종료 중복 방지, 광고 유무, 301판 방지',()=>{
  const s=structuredClone(start);let starts=0;
  assert.equal(menu(s,rows('랜덤','친구','계속하기'),image),null);
  assert.equal(menu(s,rows('오스카와 대결하기 +30 XP'),image).kind,'start');starts++;
  for(let i=0;i<300;i++){
    Object.assign(s,{phase:'playing',side:'w',moves:['e2e4','e7e5']});
    assert.equal(menu(s,[],image),null);
    assert.equal(menu(s,rows('계속하기'),image),null);
    const end=rows(['체크메이트','무승부','패배했습니다'][i%3],'계속하기');
    assert.equal(menu(s,end,image).kind,'finish');
    assert.ok(finishGame(s));assert.ok(!finishGame(s));
    if(s.completed===300)break;
    assert.equal(menu(s,end,image).kind,'continue');s.continues++;
    if(i%2)assert.equal(menu(s,[{name:'광고 닫기',x:330,y:88}],image).kind,'ad');
    assert.equal(menu(s,rows('계속하기'),image).kind,'continue');s.continues++;
    assert.equal(menu(s,rows('게임 시작하기'),image).kind,'start');starts++;
  }
  assert.equal(s.completed,300);assert.equal(starts,300);assert.equal(s.history.length,300);
});
test('실행 루프가 마지막 결과를 저장한 뒤에는 재개해도 입력하지 않는다',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'chess-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,'oscar-chess.json');
  const s={...start,phase:'playing',moves:['e2e4'],completed:299,goal:300,history:[]};
  await fs.writeFile(file,JSON.stringify(s));
  const win={process:'YourPhoneAppProxyHost',handle:44,pid:123,title:'phone'};
  const cleanImage=png.PNG.sync.write(image).toString('base64');
  const opts={dir,request:{resume:true,goal:300},sleep:async()=>{},execute:async a=>{
    if(a.tool==='windows')return {windows:[win]};
    if(a.tool==='focus')return;
    assert.equal(a.tool,'look');
    return {window:win,left:0,top:0,cleanImage,elements:rows('무승부','계속하기').map(e=>({...e,type:'OcrText'}))};
  }};
  assert.equal((await runOscar(opts)).completed,300);
  assert.equal((await runOscar({...opts,execute:assert.fail})).completed,300);
  assert.equal(JSON.parse(await fs.readFile(file)).history.length,1);
});
test('대국 결과, 구독 제안, 퀘스트, 연속 학습에서 지정된 버튼만 누른다',()=>{
  const s={phase:'after',continues:1};
  const end=rows('총 XP','게임 수','매치 복습하기','계속하기');
  assert.equal(menu({phase:'playing',moves:['e2e4']},end,image)?.kind,'finish');
  const bottom=name=>({name,x:180,y:690});
  assert.equal(menu(s,[...rows('슈퍼 듀오링고 구독하기'),bottom('아니요, 괜찮아요')],image)?.kind,'decline');
  assert.equal(menu(s,rows('슈퍼 듀오링고 구독하기','계속하기'),image),null);
  assert.equal(menu(s,[...rows('퀘스트 점수'),bottom('상자 열기')],image)?.kind,'chest');
  assert.equal(menu(s,[...rows('퀘스트 점수','구매'),bottom('상자 열기')],image),null);
  assert.equal(menu(s,[...rows('연속 학습','훌륭해요!'),bottom('나이스, 친구')],image)?.y,690);
});
test('드래그 도중 다른 합법 수로 바뀌면 화면을 다시 맞춘다',()=>{
  const p=C.applyMove(C.fromFen(C.START),{from:51,to:35});
  const q=C.applyMove(p,{from:11,to:27});
  const seen=q.board.map(x=>C.colorOf(x)||'-').join('');
  assert.deepEqual(reconcile({fen:C.START,side:'w',pending:'e2e4'},seen).steps,['d2d4','d7d5']);
});
