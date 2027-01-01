import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {runFirstSetup,recommendModel,cleanNickname,FIRST_NOTICE} from '../first-setup.mjs';

// 카드 제목별로 답을 정해 두는 가짜 사용자
const user=(answers={})=>async card=>{
  for(const [key,value] of Object.entries(answers))if(card.title.includes(key))return typeof value==='function'?value(card):value;
  return card.options?.[0];
};

test('model recommendation: an installed model that fits the graphics card wins; otherwise pick by memory',()=>{
  const rank=['gemma4:12b','qwen3.5:35b','qwen3.5:9b'];
  assert.equal(recommendModel({vram:16,ram:64,installed:['qwen3.5:35b','gemma4:12b'],fitsGPU:n=>n==='gemma4:12b',rank}).name,'gemma4:12b');
  assert.equal(recommendModel({vram:16,ram:64,installed:[],rank}).name,'gemma4:12b');
  assert.equal(recommendModel({vram:8,ram:32,installed:[],rank}).name,'qwen3.5:9b');
  assert.equal(recommendModel({vram:null,ram:16,installed:[],rank}).name,'gemma4:e4b');
});

test('nickname check keeps names and refuses emails, numbers and password-like text',()=>{
  assert.equal(cleanNickname(' 길동님 ').nick,'길동님');
  assert.equal(cleanNickname('가온씨').ok,true);
  assert.equal(cleanNickname('ppada').ok,true);
  assert.equal(cleanNickname('건너뛰기').reason,'skip');
  assert.equal(cleanNickname('me@gmail.com').ok,false);
  assert.equal(cleanNickname('010-1234-5678').ok,false);
  assert.equal(cleanNickname('Abc123!@').ok,false);
  assert.equal(cleanNickname('가'.repeat(21)).ok,false);
});

test('the tutorial asks about the user first, then approval, PC, Ollama and connections, and marks itself done',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'setup-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const steps=[],emitted=[],asked=[],profile=[];let nick='';
  const out=await runFirstSetup({progress:s=>steps.push(s),emit:l=>emitted.push(l),dataDir:dir,
    fetchImpl:async()=>({ok:true}),probe:async()=>({ramTotal:63.7,vramTotal:16}),listInstalled:async()=>['gemma4:12b'],fitsGPU:n=>n==='gemma4:12b',rank:['gemma4:12b'],
    checks:{codex:async()=>true,gmail:async()=>false},saveNickname:async n=>{nick=n;},saveProfile:async l=>{profile.push(l);},
    ask:async card=>{asked.push(card.title);return user({'불러':'길동님','주로':c=>c.options.find(o=>o.startsWith('문서')),'답변은':c=>c.options.find(o=>o.startsWith('짧게')),'승인 방식':c=>c.options.find(o=>o.startsWith('나 대신'))})(card);}});
  assert.deepEqual(steps.filter(s=>/^\d\/5/.test(s)).map(s=>s.slice(0,3)),['1/5','2/5','3/5','4/5','5/5']);
  assert.deepEqual(asked.slice(0,5),['시작하기 전에 알아 두세요','어떻게 불러 드릴까요?','주로 어떤 일에 쓰실 건가요?','답변은 어떻게 드릴까요?','작업 승인 방식']);
  assert.equal(nick,'길동님');
  assert.deepEqual(profile,['주 용도: 문서','답변 선호: 짧게 핵심만']);
  assert.ok(emitted.includes('@prefs {"nickname":"길동님"}'));
  assert.ok(emitted.includes('@prefs {"approval":"auto"}'));
  assert.match(out.answer,/RAM \| 64GB/);
  assert.match(out.answer,/✅ gemma4:12b/);
  assert.match(out.answer,/Codex\(ChatGPT\) 계정 \| ✅/);
  assert.match(out.answer,/Gmail \| ⬜ 필요할 때 — 메일 작업을 처음 시킬 때 연결/);
  assert.match(out.answer,/길동님, 설정을 마쳤어요/);
  assert.match(out.answer,/첫 작업 추천\*\*: 회의 내용/);
  assert.ok(!asked.includes('모델 내려받기'),'an installed model must not trigger a download');
  for(const card of asked)assert.doesNotMatch(card,/비밀번호|아이디|이메일 주소/,'the tutorial never asks for account details');
  await fs.access(path.join(dir,'setup-done.json'));
  assert.equal(out.complete,true);
});

test('a bad nickname is refused once with a reason, and skipping everything still finishes',async()=>{
  const cards=[];let tries=0;const emitted=[];
  const out=await runFirstSetup({emit:l=>emitted.push(l),fetchImpl:async()=>({ok:true}),probe:async()=>({ramTotal:32,vramTotal:16}),listInstalled:async()=>['gemma4:12b'],fitsGPU:()=>true,rank:['gemma4:12b'],checks:{},
    ask:async card=>{cards.push(card);if(card.title.includes('불러'))return ++tries===1?'me@gmail.com':'건너뛰기';if(card.options?.includes('건너뛰기'))return '건너뛰기';return card.options?.[0];}});
  const nickCards=cards.filter(c=>c.title.includes('불러'));
  assert.equal(nickCards.length,2);
  assert.match(nickCards[1].question,/이메일이나 주소는 호칭으로 저장하지 않아요/);
  assert.ok(!emitted.some(l=>l.includes('nickname')));
  assert.match(out.answer,/호칭 \| ⬜ 정하지 않음/);
  assert.doesNotMatch(out.answer,/주 용도/);
  assert.match(out.answer,/^## 첫 설정[\s\S]*설정을 마쳤어요/);
  assert.equal(out.complete,true);
});

test('without Ollama the card waits and moves on by itself once Ollama starts; user info is kept if it never starts',async()=>{
  let up=false;
  const out=await runFirstSetup({fetchImpl:async()=>({ok:up}),probe:async()=>({ramTotal:16,vramTotal:null}),listInstalled:async()=>['gemma4:e4b'],rank:[],checks:{},
    ask:async card=>{if(card.title.startsWith('Ollama')){up=true;assert.equal(await card.until(),true);return card.untilAnswer;}return card.options?.[0]==='건너뛰기'?'건너뛰기':card.options[0];}});
  assert.match(out.answer,/Ollama \| ✅/);
  assert.match(out.answer,/gemma4:e4b/);
  const emitted=[];
  const stopped=await runFirstSetup({emit:l=>emitted.push(l),fetchImpl:async()=>({ok:false}),probe:async()=>({ramTotal:16}),listInstalled:async()=>[],checks:{},
    ask:async card=>card.title.includes('불러')?'길동님':card.title.startsWith('Ollama')?'나중에 할게요':card.options[0]});
  assert.equal(stopped.complete,false);
  assert.ok(emitted.includes('@prefs {"nickname":"길동님"}'),'nickname is saved before the Ollama check');
  assert.match(stopped.answer,/호칭·승인 방식은 저장됐어요/);
});

test('a first-time user sees the cautions before anything else, and again under the result',async()=>{
  const cards=[];
  const out=await runFirstSetup({fetchImpl:async()=>({ok:true}),probe:async()=>({ramTotal:32,vramTotal:16}),listInstalled:async()=>['gemma4:12b'],fitsGPU:()=>true,rank:['gemma4:12b'],checks:{},
    ask:async card=>{cards.push(card);return card.options?.[0];}});
  assert.equal(cards[0].title,'시작하기 전에 알아 두세요');
  assert.deepEqual(cards[0].options,['확인했어요']);
  assert.equal(FIRST_NOTICE.length,6);
  for(const word of ['느릴 수 있어요','부정확할 수 있어요','틀리게 할 수 있어요','삭제·수정 권한','채팅에 적지 마세요','클라우드 모델'])assert.ok(cards[0].question.includes(word)&&out.answer.includes(word),word);
  assert.match(cards.find(c=>c.title==='작업 승인 방식').question,/권한은 신중하게/);
});
