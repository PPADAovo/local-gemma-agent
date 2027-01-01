import test from 'node:test';
import assert from 'node:assert/strict';
import {askCard,browserGate,loginReturnWatch} from '../human-handoff.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const page=(url,body)=>'페이지: 작업\n주소: '+url+'\n본문 일부:\n'+body;
test('automatic return requires two observations of the signed-in service and never accepts an approval screen',async()=>{
 const origin='https://example.org/',login=page(origin+'login','[input:password]');
 let current=login;
 const read=async()=>current;
 const gate=loginReturnWatch(login,'',read);
 assert.equal(await gate(),false);
 for(const next of [page(origin,'접속 중'),page('https://other.example/','로그아웃'),page(origin,'세션 만료 · 로그아웃'),page(origin,'[input:password] Log out')]){
  current=next;assert.equal(await gate(),false);assert.equal(await gate(),false);
 }
 current=page(origin+'home','내 정보 로그아웃');
 assert.equal(await gate(),false);current=login;assert.equal(await gate(),false);
 current=page(origin+'home','내 정보 로그아웃');assert.equal(await gate(),false);assert.equal(await gate(),true);
 assert.equal(loginReturnWatch(page('https://accounts.google.com/signin/oauth/consent','동의'),origin,read),null);
 const google=loginReturnWatch(page('https://accounts.google.com/challenge/1','[input:password]'),origin,read);
 assert.equal(await google(),false);assert.equal(await google(),true);
});
test('a login card resolves without a message and cancellation wins during a check',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'room-wait-')),file=path.join(dir,'inbox');
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const emissions=[];
 const watch=loginReturnWatch(page('https://example.org/','[input:password]'),'',async()=>page('https://example.org/home','로그아웃'));
 assert.equal(await askCard({kind:'login',until:watch,untilEvery:1,untilAnswer:'ready'},file,s=>emissions.push(s)),'ready');
 assert.equal(emissions.length,2);assert.match(emissions[1],/^@askdone /);
 const cancel=new AbortController();
 assert.equal(await askCard({signal:cancel.signal,untilEvery:1,until:async()=>{cancel.abort();return true;}},file,()=>{}),null);
});
test('public pages and optional login buttons are distinct from account gates',()=>{
  assert.equal(browserGate(page('https://www.youtube.com/','로그인')),undefined);
  assert.equal(browserGate(page('https://accounts.google.com/signin/v2','Choose an account')),undefined);
  assert.equal(browserGate(page('https://accounts.google.com/signin/v2','[input:password]')).kind,'input');
  for(const [url,body,kind] of [
    ['https://accounts.google.com/challenge/x','휴대전화에서 확인','input'],
    ['https://accounts.google.com/signin/oauth/consent','액세스 요청','approval'],
    ['https://accounts.google.com/signin/rejected','이 브라우저 또는 앱이 안전하지 않을 수 있습니다.','blocked']
  ])assert.equal(browserGate(page(url,body)).kind,kind);
});
test('a request waits for its own answer without consuming a different user instruction',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'gemma-card-')),file=path.join(dir,'input');
 try{
  let id;const pending=askCard({kind:'approve',question:'승인할까요?'},file,line=>{
    if(line.startsWith('@ask '))id=JSON.parse(line.slice(5)).askId;
  });
  await fs.writeFile(file,JSON.stringify({askId:'other',answer:'승인'})+'\n');
  await fs.appendFile(file,JSON.stringify({askId:id,answer:'거부'})+'\n');
  assert.equal(await pending,'거부');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
