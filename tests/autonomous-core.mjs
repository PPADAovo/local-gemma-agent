import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {runAutonomousAgent,autoGroups,toExecutorAction} from '../autonomous-core.mjs';

test('room corrections reach the worker beside the current request without becoming instructions',async()=>{
  const input='내가 말한 대상의 이름을 확인해줘';
  const prior='중지됨 · "이전 문서를 보내줘"\n"그 자료 이름은 바람개비야"';
  for(const roomPrior of [prior,'']){
    let first;
    await runAutonomousAgent({input,context:{lead:true,roomPrior},maxSteps:1,
      execute:()=>assert.fail('unexpected action'),
      chatMessage:async({messages})=>{
        first??=messages.map(({role,content})=>({role,content}));
        return {content:'요청을 확인했습니다.'};
      }});
    const replies=first.filter(m=>m.role==='user');
    assert.equal(replies.at(-1).content,input);
    assert.equal(first.filter(m=>m.content.includes(prior)).length,roomPrior?1:0);
    if(roomPrior){
      assert.match(replies.at(-2).content,/참고 자료/);
      assert.ok(replies.at(-2).content.includes(prior));
      assert.ok(!first[0].content.includes('바람개비'));
    }
  }
});

test('K-MOOC resume uses the same chat course receipt and keeps ended replay lessons',async t=>{
  const {observedCourseId,linguisticsResumeSequence}=await import('../course-playback.mjs');
  const listUrl='https://lms.kmooc.kr/course/view.php?id=20392';
  const receipt={role:'assistant',activity:['◆'+JSON.stringify({
    kind:'step',tool:'browser_click',ok:true,
    detail:'클릭: 내 강의실\n\n페이지: 강좌: 인공지능 시대의 언어학 입문\n주소: '+listUrl
  })]};
  assert.equal(observedCourseId(receipt),'20392');
  assert.equal(observedCourseId({...receipt,untrusted:true}),undefined);
  const recent=[{role:'assistant',observedCourseId:observedCourseId(receipt)},
    {role:'user',content:'4주차 2차시부터 다시 시작해'},
    {role:'assistant',content:'작업이 중단되었습니다.'},
    {role:'user',content:'ㄱ'},{role:'user',content:'코드 고치기',diagnosed:true}];
  const request='계속 진행해.';
  assert.equal(linguisticsResumeSequence(request,[...recent,{role:'user',content:'다른 영상'}]),null);
  assert.equal(linguisticsResumeSequence(request,recent.slice(1)),null);
  assert.equal(linguisticsResumeSequence(request,[...recent,{role:'assistant',observedCourseId:'21396'}]),null);

  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'linguistics-resume-'));
  const old=process.env.GEMMA_DATA_DIR;process.env.GEMMA_DATA_DIR=dir;
  t.after(async()=>{if(old===undefined)delete process.env.GEMMA_DATA_DIR;else process.env.GEMMA_DATA_DIR=old;await fs.rm(dir,{recursive:true,force:true});});
  const chatId='00000000-0000-4000-8000-000000000001';
  const file=path.join(dir,'monitoring-20392-replay-'+chatId+'.json');
  const keys=[4,9,13].flatMap(w=>[1,2,3,4,5].map(u=>w+'-'+u)).slice(1);
  const rows=keys.map((key,i)=>'KMOOC_VOD '+(100+i)+' '+key.replace('-',' '));
  const viewer=id=>'https://lms.kmooc.kr/mod/vod/viewer.php?id='+id;
  const run=(execute,{input=request,askUser=()=>assert.fail('no login form')}={})=>runAutonomousAgent({
    input,recent,context:{chatId,requestText:input,askUser},execute,
    chatMessage:()=>assert.fail('must not ask a model to guess the course address')
  });
  const wrong=await run(async action=>{
    assert.equal(action.text,listUrl);
    return '페이지: K-MOOC\n주소: https://www.kmooc.kr/';
  });
  assert.equal(wrong.complete,false);
  assert.match(wrong.answer,/강좌 주소와 제목/);
  const loginPage='페이지: K-MOOC 로그인\n주소: https://www.kmooc.kr/login';
  const loginAttempts=[];
  const stillLogin=await run(async action=>{
    assert.equal(action.tool,'browser_open');
    loginAttempts.push(action.text);
    return loginPage;
  },{askUser:({kind})=>{
    assert.equal(kind,'login');
    loginAttempts.push('로그인 완료');
    return '완료했어요';
  }});
  assert.equal(stillLogin.complete,false);
  assert.match(stillLogin.answer,/작업 브라우저가 다시 K-MOOC 로그인 페이지/);
  assert.deepEqual(loginAttempts,[listUrl,'로그인 완료',listUrl]);
  const incomplete=await run(async action=>{
    assert.equal(action.text,listUrl);
    return '페이지: 강좌: 인공지능 시대의 언어학 입문\n주소: '+listUrl+'\n'+rows.filter((_,i)=>i!==3).join('\n');
  });
  assert.match(incomplete.answer,/영상 목록 확인 필요/);
  await assert.rejects(fs.access(file),{code:'ENOENT'});

  const opened=[];
  let reads=0,loggedIn=false;
  const result=await run(async action=>{
    if(action.tool==='browser_open'){
      opened.push(action.text);
      if(action.text===listUrl)return loggedIn?'페이지: 강좌: 인공지능 시대의 언어학 입문\n주소: '+listUrl+'\n'+rows.join('\n'):loginPage;
      if(action.text===viewer(100))return '페이지: 언어학 입문 : 4-2 통번역';
      throw Error('simulated interruption');
    }
    assert.equal(action.tool,'browser_media');
    assert.equal(action.text,'status');
    const ended=reads++>0;
    return JSON.stringify({url:viewer(100),state:{rate:1,duration:12,time:ended?12:0,paused:false,ended}});
  },{input:'ㄱ',askUser:({kind,options})=>{
    assert.equal(kind,'login');
    assert.deepEqual(options,['완료했어요','작업 중지']);
    assert.equal(loggedIn,false);
    loggedIn=true;
    return '완료했어요';
  }});
  assert.equal(result.complete,false);
  assert.deepEqual(opened,[listUrl,listUrl,viewer(100),viewer(101)]);
  assert.deepEqual(JSON.parse(await fs.readFile(file,'utf8')).finished,['4-2']);

  opened.length=0;
  const resumed=await run(async action=>{
    assert.equal(action.tool,'browser_open');
    opened.push(action.text);
    if(action.text===listUrl)return '페이지: 강좌: 인공지능 시대의 언어학 입문\n주소: '+listUrl+'\n'+rows.join('\n');
    throw Error('simulated interruption');
  });
  assert.equal(resumed.complete,false);
  assert.deepEqual(opened,[listUrl,viewer(101)]);
});

test('K-MOOC list includes hyphen-labelled videos and preserves bracket-labelled videos',async()=>{
  const {kmoocLessonRows}=await import('../browser.mjs');
  const item=(id,label)=>({id:'module-'+id,textContent:label,querySelector:()=>({innerText:label})});
  const document={querySelectorAll:()=>[
    item(444,'4-4 기계번역 일반 동영상'),item(445,'4-5 언어 간 번역의 원리와 기술 동영상'),
    item(446,'4-5 강의교안 파일'),item(491,'[9주차 1차시] 동영상')
  ]};
  assert.deepEqual(kmoocLessonRows(document,new URL('https://lms.kmooc.kr/course/view.php?id=20392')),
    ['KMOOC_VOD 444 4 4','KMOOC_VOD 445 4 5','KMOOC_VOD 491 9 1']);
  assert.deepEqual(kmoocLessonRows(document,new URL('https://lms.kmooc.kr/course/view.php?id=21396')),
    ['KMOOC_VOD 491 9 1']);
});

const toolCall=(name,args)=>({content:'',tool_calls:[{function:{name,arguments:args}}]});
const answer=content=>({content,tool_calls:[]});
function scripted(steps){let i=0;const seen=[];return {seen,chatMessage:async({tools})=>{seen.push((tools||[]).map(t=>t.function.name));return steps[Math.min(i++,steps.length-1)];}};}

test('a greeting is answered directly, complete, and never marked as needing input',async()=>{
 const {chatMessage}=scripted([answer('안녕하세요! 무엇을 도와드릴까요?')]);
 const result=await runAutonomousAgent({input:'안녕',chatMessage,execute:async()=>{throw Error('no tools');}});
 assert.equal(result.complete,true);assert.equal(result.needsInput,false);
 assert.equal(result.answer,'안녕하세요! 무엇을 도와드릴까요?');
});

test('only core tools are offered for a plain file task; mail requests also get service tools',async()=>{
 assert.deepEqual([...autoGroups('test.txt 읽고 오타 고쳐')],['core']);
 assert.ok(autoGroups('이메일 온거 전체 요약해줘').has('service'));
 assert.ok(autoGroups('메모장 열어서 입력해').has('desktop'));
 const {chatMessage,seen}=scripted([answer('네')]);
 await runAutonomousAgent({input:'test.txt 읽어줘',chatMessage,execute:async()=>''});
 assert.ok(seen[0].includes('read')&&seen[0].includes('enable_tools'));
 assert.ok(!seen[0].includes('click')&&!seen[0].includes('make_xlsx'),seen[0].join(','));
});

test('read → edit → read runs through the executor with the existing action shapes',async()=>{
 const actions=[];
 const {chatMessage}=scripted([
  toolCall('read',{path:'a.txt'}),
  toolCall('edit',{path:'a.txt',before:'helo',after:'hello'}),
  toolCall('read',{path:'a.txt',offset:0}),
  answer('a.txt의 오타 helo를 hello로 고치고 다시 읽어 확인했습니다.')
 ]);
 let content='helo world';
 const result=await runAutonomousAgent({input:'a.txt 오타 고쳐',chatMessage,execute:async a=>{actions.push(a);if(a.tool==='edit'){content=content.replace(a.old,a.new);return '수정함';}return content;}});
 assert.deepEqual(actions.map(a=>a.tool),['read','edit','read']);
 assert.equal(actions[1].old,'helo');assert.equal(actions[1].new,'hello');
 assert.equal(content,'hello world');assert.equal(result.complete,true);
});

test('calling a tool from a closed group opens that group instead of failing',async()=>{
 const actions=[];
 const {chatMessage,seen}=scripted([toolCall('calc',{expression:'2+2'}),answer('4입니다.')]);
 await runAutonomousAgent({input:'이거 좀 봐줘',chatMessage,execute:async a=>{actions.push(a.tool);return '4';}});
 assert.deepEqual(actions,['calc']);
 assert.ok(seen[1].includes('make_xlsx'),'office group is open on the next turn');
});

test('a claimed completion without any executed action is pushed back, then reported as unverified',async()=>{
 const {chatMessage}=scripted([answer('파일을 저장했습니다.'),answer('파일을 저장했습니다.')]);
 const result=await runAutonomousAgent({input:'메모 저장해줘',chatMessage,execute:async()=>''});
 assert.equal(result.complete,false);assert.match(result.answer,/확인하지 못했습니다/);
});

test('an identical side effect is not executed twice',async()=>{
 const runs=[];
 const {chatMessage}=scripted([toolCall('run',{command:'echo 1'}),toolCall('run',{command:'echo 1'}),answer('실행했습니다.')]);
 await runAutonomousAgent({input:'명령 실행해',chatMessage,execute:async a=>{runs.push(a.text);return '1';}});
 assert.deepEqual(runs,['echo 1']);
});

test('a screen action is followed by an automatic look and the next input targets that observed window',async()=>{
 const actions=[];const window={handle:7,pid:3,title:'메모장',rect:[0,0,100,100]};
 const frame={window,left:0,top:0,width:100,height:100,imageWidth:100,imageHeight:100,image:'aW1n',elements:[{id:1,name:'본문',type:'Document',x:50,y:50}]};
 const {chatMessage}=scripted([toolCall('open_app',{name:'메모장'}),toolCall('click',{target:'E1'}),toolCall('type',{text:'안녕'}),answer('메모장에 안녕을 입력했습니다.')]);
 await runAutonomousAgent({input:'메모장 열어서 안녕 입력해',chatMessage,execute:async a=>{if(a.tool!=='installed_apps')actions.push(a);return a.tool==='look'?frame:a.tool==='installed_apps'?'메모장, 그림판':'ok';}});
 assert.deepEqual(actions.map(a=>a.tool),['open_app','look','click','look','type','look']);
 assert.equal(actions[2].absX,50);assert.equal(actions[4].observedHandle,7);
});

test('a message the user sends mid-task is read and passed to the model',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'auto-inbox-'));const inbox=path.join(dir,'inbox.jsonl');
 const previous=process.env.GEMMA_INBOX;process.env.GEMMA_INBOX=inbox;
 try{
  let turn=0,sawExtra=false;
  const result=await runAutonomousAgent({input:'메일 보내줘',execute:async()=>'ok',chatMessage:async({messages})=>{
   if(turn++===0){await fs.writeFile(inbox,JSON.stringify({text:'내 유튜브 링크도 넣어줘'})+'\n');return toolCall('list',{path:''});}
   sawExtra||=messages.some(m=>String(m.content).includes('내 유튜브 링크도 넣어줘'));
   return answer('반영했습니다.');
  }});
  assert.ok(sawExtra);assert.deepEqual(result.injected,['내 유튜브 링크도 넣어줘']);
 }finally{if(previous===undefined)delete process.env.GEMMA_INBOX;else process.env.GEMMA_INBOX=previous;await fs.rm(dir,{recursive:true,force:true});}
});

test('an empty Gmail search can be refined once without claiming that mail was moved',async()=>{
 const initial='subject:"분기 보고서"',refined='"분기 보고서"';
 const search=query=>toolCall('service_call',{name:'gmail.search_email_ids',args:{query}});
 const calls=[],progress=[];
 let turn=0;
 const result=await runAutonomousAgent({input:'Gmail에서 분기 보고서 메일을 모두 지워줘',maxSteps:8,
  settings:{approval:'auto',scriptApps:[]},context:{verifyRequest:async()=>({done:true})},
  progress:line=>progress.push(line),chatMessage:async({messages})=>{
   if(++turn===1)return search(initial);
   if(turn===3&&String(messages.at(-1).content).includes('같은 검색을 반복하지 마세요'))return search(refined);
   return answer('검색 결과가 없어 요청한 작업을 완료했습니다.');
  },execute:async action=>{
   calls.push([action.tool,action.path,JSON.parse(action.text)]);
   return {message_ids:[]};
  }});
 // 2026-12-23: 0건이면 앱이 라벨과 넓힌 조건을 먼저 찾아봅니다. 읽기만 해야 하고, 같은 검색을 두 번 하면 안 됩니다.
 const searches=calls.filter(c=>c[1]==='gmail.search_email_ids').map(c=>c[2].query);
 assert.equal(searches[0],initial);assert.ok(searches.includes(refined)||searches.includes('분기 보고서'));assert.equal(new Set(searches).size,searches.length);
 assert.ok(calls.every(c=>['gmail.search_email_ids','gmail.list_labels'].includes(c[1])));
 assert.equal(progress.filter(line=>line.startsWith('자동 이어가기 · Gmail 검색 조건 확인 ·')).length,1);
 assert.equal(result.complete,false,result.answer);
 assert.match(result.answer,/검색 결과는 0통.*휴지통으로 옮긴 메일은 없습니다/);
 assert.doesNotMatch(result.answer,/작업을 완료했습니다/);
});

test('service call arguments are passed to the executor as a JSON object',()=>{
 const action=toExecutorAction('service_call',{name:'gmail.search_email_ids',args:{query:'in:inbox',max_results:10}});
 assert.equal(action.tool,'plugin_call');assert.equal(action.path,'gmail.search_email_ids');
 assert.deepEqual(JSON.parse(action.text),{query:'in:inbox',max_results:10});
});

test('app notes are shown the first time an app screen is seen, and a learned route is saved only after a real operation',async()=>{
 const window={handle:9,pid:4,title:'제목 없음 - 그림판',process:'mspaint',rect:[0,0,100,100]};
 const frame={window,left:0,top:0,width:100,height:100,imageWidth:100,imageHeight:100,image:'aW1n',elements:[{id:1,name:'크기 조정',type:'Button',x:10,y:10}]};
 const saved=[],reads=[];let notesShown=false;
 const appNotes={read:async app=>{reads.push(app);return '- 캔버스 크기 ⇒ Ctrl+W';},save:async(app,note)=>{saved.push([app,note]);return true;}};
 const steps=[toolCall('save_app_note',{task:'캔버스 크기',route:'Ctrl+W'}),toolCall('open_app',{name:'그림판'}),toolCall('key',{keys:'ctrl+w'}),toolCall('save_app_note',{task:'캔버스 크기 바꾸기',route:'Ctrl+W → 픽셀 → 가로·세로 입력 → 확인'}),answer('바꿨습니다.')];
 let i=0;
 await runAutonomousAgent({input:'그림판 캔버스 크기 바꿔줘',context:{appNotes},execute:async a=>a.tool==='look'?frame:'ok',
  chatMessage:async({messages})=>{notesShown||=messages.some(m=>String(m.content).includes('전에 성공한 방법 메모'));return steps[i++];}});
 assert.deepEqual(reads,['mspaint'],'notes are read once for the app');
 assert.ok(notesShown);
 assert.equal(saved.length,1,'the first save (before any operation) is refused');
 assert.equal(saved[0][0],'mspaint');assert.match(saved[0][1].route,/Ctrl\+W/);
});

test('related skills are listed in the instructions and can be read with the skill tool',async()=>{
 const actions=[];let system='';
 const steps=[toolCall('skill',{name:'paint-draw'}),answer('설명서를 읽었습니다.')];let i=0;
 await runAutonomousAgent({input:'그림판에 원 그려줘',settings:{skillsForRequest:async()=>[{name:'paint-draw',description:'그림판에 도형을 그리는 방법'}]},
  execute:async a=>{if(a.tool!=='installed_apps')actions.push(a);return a.tool==='installed_apps'?'그림판':'# paint-draw';},chatMessage:async({messages})=>{system=messages[0].content;return steps[i++];}});
 assert.match(system,/paint-draw: 그림판에 도형을 그리는 방법/);
 assert.deepEqual(actions.map(a=>[a.tool,a.text]),[['skill','paint-draw']]);
});

import {namedApps} from '../autonomous-core.mjs';
test('apps named in a request are recognized, including version suffixes and Korean nicknames',()=>{
 const apps=['그림판','한글 2024','Adobe Premiere Pro 2020','Blender 5.2','카카오톡'];
 assert.deepEqual(namedApps(apps,'한글로 보고서 써줘'),['한글 2024']);
 assert.deepEqual(namedApps(apps,'프리미어로 영상 잘라줘'),['Adobe Premiere Pro 2020']);
 assert.deepEqual(namedApps(apps,'카톡 열어줘'),['카카오톡']);
 assert.deepEqual(namedApps(apps,'사진 밝게 보정해줘'),[]);
});

test('app work without a named app gets the installed app list and the choice rule; a named app is confirmed instead',async()=>{
 const run=async input=>{let first='';const calls=[];
  await runAutonomousAgent({input,execute:async a=>{calls.push(a.tool);return a.tool==='installed_apps'?'그림판, 한글 2024, 사진':'ok';},
   chatMessage:async({messages})=>{first=messages.filter(m=>m.role==='user').map(m=>m.content).join('\n');return answer('네');}});
  return {first,calls};};
 const unnamed=await run('사진 밝게 보정해줘');
 assert.match(unnamed.first,/앱 고르기/);assert.match(unnamed.first,/설치 앱 목록: 그림판, 한글 2024, 사진/);
 const named=await run('한글로 보고서 작성해줘');
 assert.match(named.first,/이미 설치돼 있습니다: 한글 2024/);assert.doesNotMatch(named.first,/설치 앱 목록/);
 const chat=await run('오늘 날씨 어때');
 assert.deepEqual(chat.calls,[],'plain questions do not load the app list');
});

// 2026-11-21 "그림판에 컵 하나 그려줘": "컵"만 보고 Blender 안내를 붙여 Blender로 만들었습니다.
test('a named app (그림판) is not swapped for Blender because the request mentions a cup',async()=>{
 const blender={id:'blender',name:'Blender',kind:'3d',match:/블렌더|블랜더|blender/i,note:'lathe() 사용법'};
 let i=0,first='';const ran=[],replies=[];
 const steps=[toolCall('app_script',{app:'blender',code:'lathe("컵",[(0.04,0)])',name:'cup'}),answer('그림판으로 다시 하겠습니다.')];
 await runAutonomousAgent({input:'그림판에 컵 하나 그려줘',settings:{scriptApps:[blender]},
  execute:async a=>{ran.push(a.tool);return a.tool==='installed_apps'?'그림판, Blender 5.2':'ok';},
  chatMessage:async({messages})=>{if(!i)first=messages.filter(m=>m.role==='user').map(m=>m.content).join('\n');else replies.push(String(messages.at(-1).content));return steps[Math.min(i++,steps.length-1)];}});
 assert.doesNotMatch(first,/Blender 스크립트|lathe\(\) 사용법/,'no Blender guide when the user named 그림판');
 assert.ok(!ran.includes('app_script'),ran.join(','));
 assert.match(replies.join('\n'),/그림판.*지정/);
 // 사용자가 Blender를 직접 말하면 그대로 Blender를 씁니다.
 const ran2=[];let j=0;
 await runAutonomousAgent({input:'블렌더로 컵 만들어줘',settings:{scriptApps:[blender]},
  execute:async a=>{ran2.push(a.tool);return a.tool==='installed_apps'?'그림판, Blender 5.2':{ok:true,objects:[{type:'MESH',name:'컵',dimensions:[0.1,0.1,0.1]}]};},
  chatMessage:async()=>[toolCall('app_script',{app:'blender',code:'lathe("컵",[(0.04,0)])',name:'cup'}),answer('컵을 만들었습니다.')][Math.min(j++,1)]});
 assert.ok(ran2.includes('app_script'),ran2.join(','));
});

test('a confirmation question during work is asked with buttons and the task continues with the answer',async()=>{
 const cards=[];let i=0;
 const steps=[toolCall('web_search',{query:'blender download'}),answer('설치를 시작할까요?'),answer('설치를 진행했습니다.')];
 const result=await runAutonomousAgent({input:'블랜더 깔아줘',context:{askUser:async card=>{cards.push(card);return '네, 진행해 주세요';}},
  execute:async a=>a.tool==='installed_apps'?'Blender 5.2, 그림판':'results',chatMessage:async()=>steps[i++]});
 assert.equal(cards.length,1);assert.deepEqual(cards[0].options,['네, 진행해 주세요','아니요, 멈춰 주세요']);
 assert.deepEqual(result.injected,['네, 진행해 주세요']);
 // 승인과 검색으로는 설치가 확인되지 않습니다.
 assert.equal(result.complete,false);assert.doesNotMatch(result.answer,/설치를 진행했습니다/);assert.match(result.answer,/실행 기록/);
});

// 2026-11-20 블렌더 사례: 안내만 하고 떠넘기기, "직접해줘" 라우팅, 반복 감지, blender_python.
test('"직접해줘" and 3D object requests open desktop tools including blender_python',async()=>{
 for(const input of ['직접해줘','와인잔 만들어줘','머그컵 3D로 만들어','블랜더로 해줘'])assert.ok(autoGroups(input).has('desktop'),input);
 const {chatMessage,seen}=scripted([answer('네')]);
 await runAutonomousAgent({input:'와인잔 만들어줘',chatMessage,execute:async()=>''});
 assert.ok(seen[0].includes('app_script'),seen[0].join(','));
 assert.deepEqual(toExecutorAction('blender_python',{code:'x()',name:'머그컵'}),{thought:'자율 실행',tool:'app_script',app:'blender',mode:'background',text:'x()',path:'머그컵'});
 assert.deepEqual(toExecutorAction('app_script',{app:'freecad',code:'y()',name:'브래킷',mode:'background'}),{thought:'자율 실행',tool:'app_script',app:'freecad',mode:'background',text:'y()',path:'브래킷'});
});
test('an instructions-only refusal with no tool use is pushed back to actually act',async()=>{
 const actions=[];
 const {chatMessage}=scripted([
  answer('제가 직접 조작하기에는 화면의 미세한 클릭이 어려울 수 있으니, 직접 따라 하실 수 있도록 단계별로 알려드릴게요. 1. Delete 2. Shift+A'),
  toolCall('blender_python',{code:'make_wine_glass()',name:'와인잔'}),
  answer('와인잔을 만들었습니다.')]);
 const result=await runAutonomousAgent({input:'와인잔 만들어줘',chatMessage,execute:async a=>{actions.push(a.tool);return {ok:true,report:'Blender 실행 성공',image:'aW1n'};}});
 assert.deepEqual(actions.filter(t=>t!=='installed_apps'),['app_script']);assert.equal(result.complete,true);
});
test('instructions-only pushback is bounded and does not affect plain questions',async()=>{
 const refusal=answer('블렌더를 직접 조작해서 만드는 것은 기술적으로 한계가 있습니다. 어떤 단축키가 잘 안 되나요?');
 const {chatMessage}=scripted([refusal]);
 let calls=0;
 const result=await runAutonomousAgent({input:'직접해줘',chatMessage:async o=>{calls++;return chatMessage(o);},execute:async()=>''});
 assert.equal(calls,3);assert.ok(result.answer.includes('한계'));
 const plain=scripted([answer('Blender에서 X는 삭제 단축키입니다. 직접 따라 하시면 됩니다.')]);
 let n=0;await runAutonomousAgent({input:'블렌더 삭제 단축키가 뭐야?',chatMessage:async o=>{n++;return plain.chatMessage(o);},execute:async()=>''});
 assert.equal(n,1);
});
test('a repeated identical result blocks that call and asks for another strategy before stopping',async()=>{
 const frame={window:{handle:5,pid:6,title:'Blender',process:'blender',rect:[0,0,100,100]},imageWidth:100,imageHeight:100,left:0,top:0,width:100,height:100,elements:[],image:'aW1n'};
 const executed=[];
 const steps=[toolCall('look',{}),...Array(4).fill(toolCall('key',{keys:'x'})),toolCall('blender_python',{code:'make_mug()',name:'머그'}),answer('머그컵을 만들었습니다.')];
 const {chatMessage}=scripted(steps);
 const result=await runAutonomousAgent({input:'지금 열린 블렌더에서 머그컵 만들어줘',chatMessage,execute:async a=>{executed.push(a.tool);return a.tool==='look'?frame:a.tool==='app_script'?{ok:true,report:'성공',objects:[{name:'머그컵',type:'MESH'}]}:{ok:true,keys:'x'};}});
 assert.equal(executed.filter(t=>t==='key').length,2);
 assert.ok(executed.includes('app_script'));assert.equal(result.complete,true);
});
// 2026-11-20 와인잔: .blend를 만들고 링크만 쓴 채 끝냄 → 사용자 화면엔 아무 변화가 없었음.
test('an explicit request to open the finished Blender model still uses open_file',async()=>{
 const blend='C:/작업공간/Blender/와인잔.blend';
 const {chatMessage}=scripted([toolCall('blender_python',{code:'make_wine_glass()',name:'와인잔'}),answer('와인잔을 완성했습니다. [열기](와인잔.blend)'),
  toolCall('open_file',{path:blend}),answer('와인잔을 만들어 열어 두었습니다.')]);
 const ran=[];
 const result=await runAutonomousAgent({input:'와인잔 하나 만들고 파일을 열어줘',chatMessage,execute:async a=>{ran.push(a.tool);return a.tool==='app_script'?{ok:true,report:'Blender 실행 성공',blend}:'열었습니다';}});
 // look은 화면을 바꾸는 조작 뒤 자동으로 찍는 확인 화면
 assert.deepEqual(ran.filter(t=>!['installed_apps','look'].includes(t)),['app_script','open_file']);
 assert.equal(result.answer,'와인잔을 만들어 열어 두었습니다.');assert.equal(result.complete,true);
});
test('a Blender result with remaining problems cannot be reported as done until fixed',async()=>{
 const results=[{ok:false,warnings:['꽃병에 면이 없어 렌더에 보이지 않습니다'],report:'문제'},{ok:true,report:'Blender 실행 성공',objects:[{type:'MESH',name:'꽃병'}]}];
 const {chatMessage}=scripted([toolCall('blender_python',{code:'bad()',name:'꽃병'}),answer('꽃병을 만들었습니다.'),toolCall('blender_python',{code:'v=lathe("꽃병",[(0,0),(0.04,0.2)])',name:'꽃병'}),answer('꽃병을 만들었습니다.')]);
 let i=0;const ran=[];
 const result=await runAutonomousAgent({input:'꽃병 만들어줘',chatMessage,execute:async a=>{if(a.tool==='app_script'){ran.push(a.text);return results[i++];}return '';}});
 assert.equal(ran.length,2);assert.equal(result.complete,true);
});

// 2026-11-20 거짓 완료·글자뿐인 파일 열기·실시간 Blender
import {requiredObjects,missingObjects,grewObjects,asksBigger} from '../autonomous-core.mjs';
const glass={name:'와인잔',type:'MESH',dimensions:[0.08,0.08,0.2]},floor={name:'바닥',type:'MESH',dimensions:[2,2,0]};
test('required objects are read from the request and matched against real scene names',()=>{
 assert.deepEqual(requiredObjects('와인잔 크게 하고 옆에 쿠키 담긴 접시 놓아줘').sort(),['와인잔','접시','쿠키'].sort());
 assert.deepEqual(requiredObjects('파란 꽃병 만들어줘'),['꽃병']);
 assert.deepEqual(requiredObjects('머그컵 만들어줘'),['머그']);
 assert.deepEqual(missingObjects(['와인잔','접시','쿠키'],[glass,floor,{name:'Plate',type:'MESH',dimensions:[0.2,0.2,0.02]}]),['쿠키']);
 assert.equal(asksBigger('와인잔 크게 해줘'),true);
 assert.equal(grewObjects({와인잔:[0.08,0.08,0.2]},[{...glass,dimensions:[0.12,0.12,0.3]}]),true);
 assert.equal(grewObjects({와인잔:[0.08,0.08,0.2]},[glass]),false);
 assert.equal(grewObjects(null,[glass]),null);
});
test('a missing requested object or an unchanged size ends as 미완료 with the real scene, not a success claim',async()=>{
 const scene={ok:true,report:'Blender 실행 성공',live:true,before:{와인잔:[0.08,0.08,0.2]},objects:[glass,floor]};
 const {chatMessage}=scripted([toolCall('blender_python',{code:'pass',name:'잔'}),answer('와인잔을 크게 하고 쿠키 접시를 놓았습니다.')]);
 const result=await runAutonomousAgent({input:'와인잔 크게 하고 옆에 쿠키 담긴 접시 놓아줘',chatMessage,execute:async a=>a.tool==='app_script'?scene:''});
 assert.equal(result.complete,false);assert.match(result.answer,/^미완료/);
 assert.match(result.answer,/접시·쿠키|쿠키·접시/);assert.match(result.answer,/커지지 않았습니다/);assert.match(result.answer,/와인잔\(8×8×20cm\)/);
});
test('an answer that claims objects absent from the scene is pushed back, then reported as 미완료',async()=>{
 const {chatMessage}=scripted([toolCall('blender_python',{code:'make_wine_glass()',name:'와인잔'}),answer('와인잔과 접시를 모두 화면 안에 배치했습니다.')]);
 let calls=0;
 const result=await runAutonomousAgent({input:'와인잔 만들어줘',chatMessage:async o=>{calls++;return chatMessage(o);},execute:async a=>a.tool==='app_script'?{ok:true,report:'성공',live:true,objects:[glass,floor]}:''});
 assert.equal(result.complete,false);assert.match(result.answer,/답에 쓴 접시/);assert.ok(calls>=4);
});
test('result file cards use real existing paths from tool results and drop model-written file lines',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cards-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const blend=path.join(dir,'와인잔.blend');await fs.writeFile(blend,'x');
 const {chatMessage}=scripted([toolCall('blender_python',{code:'make_wine_glass()',name:'와인잔'}),answer('와인잔을 만들었습니다.\n📄 C:/가짜/없는파일.blend\n[[FILE:C:/가짜/x.blend]]')]);
 const result=await runAutonomousAgent({input:'와인잔 만들어줘',chatMessage,execute:async a=>a.tool==='app_script'?{ok:true,report:'성공',live:true,blend,png:path.join(dir,'없음.png'),objects:[glass,floor]}:''});
 assert.equal(result.complete,true);
 assert.ok(result.answer.endsWith('결과 파일:\n📄 '+blend),result.answer);
 assert.ok(!result.answer.includes('가짜'));
});
test('Blender script defaults to background and cannot grab the desktop or open the artifact',async()=>{
 const {chatMessage}=scripted([toolCall('open_app',{name:'Blender'}),toolCall('app_script',{app:'blender',mode:'live',code:'pass',name:'shape'}),
   toolCall('open_file',{path:'shape.blend'}),toolCall('click',{target:'E1'}),answer('파일로 저장했습니다.')]);
 const ran=[];
 await runAutonomousAgent({input:'블렌더에서 메시 만들어줘',chatMessage,execute:async a=>{
   ran.push([a.tool,a.mode]);return {ok:true,report:'성공',blend:'shape.blend',objects:[glass,floor]};
 }});
 assert.deepEqual(ran.filter(([tool])=>tool!=='installed_apps'),[['app_script','background']]);
});
test('background requests override a model choice of live mode',async()=>{
 const {scriptWindowIntent}=await import('../app-adapters/index.mjs');
 assert.equal(scriptWindowIntent('블렌더로 작업하고 파일 열지 마'),'background');
 assert.equal(scriptWindowIntent('지금 열린 블렌더에서 작업해줘'),'live');
 assert.equal(scriptWindowIntent('모델을 만들고 파일 열어줘'),'show');
 assert.equal(scriptWindowIntent('현재 열린 창을 건드리지 말고 백그라운드로 만들어줘'),'background');
});
test('opening an older .blend than the latest result is refused with the exact latest path',async()=>{
 const latest='C:\작업공간\Blender\와인잔_접시_최종.blend';
 const {chatMessage}=scripted([toolCall('blender_python',{code:'pass',name:'와인잔_접시_최종'}),toolCall('open_file',{path:'C:/작업공간/Blender/와인잔.blend'}),toolCall('open_file',{path:latest}),answer('열었습니다.')]);
 const opened=[];
 await runAutonomousAgent({input:'와인잔 만들어서 열어줘',chatMessage,execute:async a=>{if(a.tool==='open_file')opened.push(a.path);return a.tool==='app_script'?{ok:true,report:'성공',blend:latest,objects:[glass,floor]}:'열었습니다';}});
 assert.deepEqual(opened,[latest]);
});
test('a final render that does not show the request blocks the done claim; a later matching render passes',async()=>{
 const chair=n=>({name:'의자 '+n,type:'MESH',dimensions:[0.4,0.4,0.8],faces:6});
 const results=[{ok:true,report:'성공',live:true,image:'aW1nMQ==',objects:[chair('좌판'),floor]},{ok:true,report:'성공',live:true,image:'aW1nMg==',objects:[chair('좌판'),chair('다리'),floor]}];
 const verdicts=[{matches:false,missing:['다리 4개'],visible:['좌판'],reason:'다리가 없음'},{matches:true,missing:[],visible:['좌판','다리'],reason:''}];
 let i=0,v=0;const seen=[];
 const {chatMessage}=scripted([toolCall('app_script',{app:'blender',code:'a',name:'의자'}),answer('의자를 만들었습니다.'),toolCall('app_script',{app:'blender',code:'b',name:'의자'}),answer('의자를 만들었습니다.')]);
 const result=await runAutonomousAgent({input:'의자 만들어줘',chatMessage,context:{verifyImage:async({image})=>{seen.push(image);return verdicts[v++];}},
  execute:async a=>a.tool==='app_script'?results[i++]:''});
 assert.deepEqual(seen,['aW1nMQ==','aW1nMg==']);assert.equal(i,2);assert.equal(result.complete,true);
});
test('re-runs within a task keep the first result file name instead of creating _v2/_final copies',async()=>{
 const names=[];
 const {chatMessage}=scripted([toolCall('app_script',{app:'blender',code:'a',name:'의자'}),toolCall('app_script',{app:'blender',code:'b',name:'의자_final_v2'}),toolCall('app_script',{app:'freecad',code:'c',name:'브래킷'}),answer('고쳤습니다.')]);
 await runAutonomousAgent({input:'의자 고쳐줘',chatMessage,execute:async a=>{if(a.tool==='app_script')names.push(a.app+':'+a.path);return a.tool==='app_script'?{ok:true,report:'성공'}:'';}});
 assert.deepEqual(names,['blender:의자','blender:의자','freecad:브래킷']);
});
test('identical results that differ only by a timestamp still count as a repeat',async()=>{
 let n=0,t=0;
 const {chatMessage}=scripted([...Array(6).fill(toolCall('app_script',{app:'freecad',code:'same()',name:'b'})),answer('끝')]);
 await runAutonomousAgent({input:'브래킷 만들어줘',chatMessage,execute:async a=>{if(a.tool!=='app_script')return '';n++;return {ok:false,report:'형상이 없습니다 · 수정 2026. 11. 21. 오전 11:3'+(t++)+':0'+t};}});
 assert.ok(n<=3,'executed '+n);
});
test('files that a run command created in the workspace during the task become result cards',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'run-cards-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 await fs.writeFile(path.join(dir,'old.blend'),'x');await fs.utimes(path.join(dir,'old.blend'),new Date(2020,1,1),new Date(2020,1,1));
 const {chatMessage}=scripted([toolCall('run',{command:'& "C:/Program Files/x/x.exe" --python "make.py"'}),answer('의자를 만들었습니다.')]);
 const result=await runAutonomousAgent({input:'의자 만들어줘',chatMessage,context:{root:dir},execute:async a=>{if(a.tool==='run'){await fs.writeFile(path.join(dir,'chair.blend'),'b');await fs.writeFile(path.join(dir,'make.py'),'s');}return '종료 코드 0';}});
 assert.ok(result.answer.includes('📄 '+path.join(dir,'chair.blend')),result.answer);
 assert.ok(!result.answer.includes('old.blend')&&!result.answer.includes('make.py'));
});

test('plan-only replies push back without calling verifyRequest up to 3 consecutive times, reset on tool success, and skip plain questions',async()=>{
 let checks=0;
 const {chatMessage}=scripted([
  answer('PC에서 파일을 먼저 찾겠습니다.'),
  answer('다시 메뉴를 찾아보겠습니다.'),
  toolCall('list',{path:''}),
  answer('강의 페이지를 확인하겠습니다.'),
  answer('계속 진행하겠습니다.'),
  answer('다시 찾아보겠습니다.'),
  answer('또 계획만 말하겠습니다.')
 ]);
 const result=await runAutonomousAgent({input:'모니터링 배정 주차 확인해서 그 주차 강의 들을거야',
  context:{briefChanges:true,verifyRequest:async()=>{checks++;return {done:false,missing:'실행 없음'};}},
  chatMessage,execute:async()=>'a.txt'});
 assert.equal(checks,4);
 assert.equal(result.complete,false);

 let qChecks=0,qCalls=0;
 const plain=await runAutonomousAgent({input:'이거 왜 못해?',
  context:{briefChanges:false,verifyRequest:async()=>{qChecks++;return {done:true};}},
  chatMessage:async()=>{qCalls++;return answer('권한이 없어 실행할 수 없습니다. 권한을 주시면 바로 진행하겠습니다.');},
  execute:async()=>{throw Error('no tools');}});
 assert.equal(qCalls,1);
 assert.equal(qChecks,1);
 assert.equal(plain.complete,true);
});

test('selected windows are identified before choosing a desktop action',async()=>{
  for(const selectedWindow of [true,false]){
    let prompt;
    await runAutonomousAgent({input:'화면을 확인해 줘',context:{selectedWindow},
      chatMessage:async({messages})=>{prompt??=messages[0].content;return answer('화면을 확인할 수 없습니다.');},
      execute:async()=>{throw Error('unexpected input');}});
    assert.equal(prompt.includes('사용자가 조작할 창을 이미 선택했습니다.'),selectedWindow);
  }
});
test('plan progress advances on step_done and restores the same checklist on room resume',async t=>{
 const ledgerDir=await fs.mkdtemp(path.join(os.tmpdir(),'room-plan-'));
 t.after(()=>fs.rm(ledgerDir,{recursive:true,force:true}));
 const titles=['파일 읽기','파일 고치기','다시 읽어 확인'];
 const input='a.txt 읽고 고친 다음 확인해줘';
 const script=[toolCall('plan',{steps:titles.map(title=>({title,done_when:title+' 확인'}))}),
   toolCall('read',{path:'a.txt'}),toolCall('step_done',{step:1,evidence:'내용을 읽음'})];
 const snapshots=[],chatId='00000000-0000-4000-8000-000000000005';
 let latest;
 async function run(resumeRoomPlan){
   const ctl=new AbortController();
   await runAutonomousAgent({input:resumeRoomPlan?input+'\n앞에서 하던 작업을 이어서 끝내줘.':input,
     context:{chatId,ledgerDir,resumeRoomPlan,signal:ctl.signal},settings:{scriptApps:[]},
     progress:line=>{
       if(!line.startsWith('◆{"kind":"todo"'))return;
       const plan=JSON.parse(line.slice(1));
       assert.equal(plan.chatId,chatId);
       assert.ok(plan.ledgerId);
       latest=plan;
       snapshots.push({steps:plan.steps,currentStep:plan.currentStep});
       if(resumeRoomPlan||plan.steps[0].done)ctl.abort();
     },
     chatMessage:async()=>{assert.ok(script.length,'the saved plan should appear before another model turn');return script.shift();},
     execute:async action=>{assert.equal(action.tool,'read');return '파일 내용';}});
 }
 await run();
 const first={steps:titles.map(title=>({title,done:false})),currentStep:1};
 const second={steps:titles.map((title,i)=>({title,done:i===0})),currentStep:2};
 assert.deepEqual(snapshots,[first,second]);
 const saved=latest;
 await run(saved);
 assert.deepEqual(snapshots,[first,second,second]);
 assert.equal(latest.ledgerId,saved.ledgerId);
 await run({kind:'todo',steps:saved.steps});
 assert.deepEqual(snapshots.at(-1),second);
 assert.equal(snapshots.length,4);
});

test('a delayed desktop step report rechecks the selected window without repeating input',async()=>{
 const plan=toolCall('plan',{steps:[{title:'문구 입력',done_when:'입력됨'},{title:'화면 확인',done_when:'문구 표시'}]});
 const script=[plan,toolCall('look',{}),toolCall('type',{text:'테스트'}),toolCall('step_done',{step:1,evidence:'입력됨'}),toolCall('step_done',{step:2}),toolCall('step_done',{step:2,evidence:'문구 표시'}),answer('확인했습니다.')];
 const tools=[];
 await runAutonomousAgent({input:'선택한 창에 테스트 문구 입력하고 화면 확인해 줘',context:{selectedWindow:true},
   chatMessage:async()=>script.shift()||answer('확인했습니다.'),
   execute:async a=>{tools.push(a.tool);return a.tool==='look'?{window:{handle:1,pid:2,title:'메모장',rect:[0,0,100,100]},left:0,top:0,width:100,height:100,imageWidth:100,imageHeight:100,image:'aW1n',texts:['테스트'],elements:[{id:1,name:'본문',type:'Document',x:50,y:50}]}:'입력됨';}});
 assert.equal(tools.filter(t=>t==='type').length,1,tools.join());
 assert.ok(tools.lastIndexOf('look')>tools.indexOf('type'),tools.join());
});
test('a preselected editor does not trigger installed app discovery',async()=>{
 const actions=[];
 await runAutonomousAgent({input:'화면 편집기에서 문구를 입력해 줘',context:{selectedWindow:true},
  chatMessage:async()=>answer('현재 작업을 확인할 수 없습니다.'),
  execute:async a=>{actions.push(a.tool);return 'fixture';}});
 assert.ok(!actions.includes('installed_apps'),actions.join());
});

test('late web step reports recheck the receipt rather than adding the product a second time',async()=>{
 const plan=toolCall('plan',{steps:[{title:'첫 상품 담기',done_when:'첫 상품이 있음'},{title:'두번째 상품 담기 확인',done_when:'두번째 상품이 있음'}]});
 const calls=[],logs=[];
 const url='https://example.invalid/item/2';
 const script=[toolCall('enable_tools',{category:'browser'}),plan,toolCall('browser_open',{url}),toolCall('browser_click',{target:'B1'}),
  toolCall('browser_open',{url:'https://example.invalid/cart'}),
  toolCall('step_done',{step:1,evidence:'첫 상품 1개'}),
  toolCall('step_done',{step:2,evidence:'두번째 상품 1개'}),
  toolCall('browser_open',{url}),toolCall('browser_click',{target:'B1'}),
  toolCall('browser_open',{url:'https://example.invalid/cart'}),
  toolCall('step_done',{step:2,evidence:'두번째 상품 1개'}),answer('두 상품이 한 개씩 있습니다.')];
 let now='';
 await runAutonomousAgent({input:'장바구니에 각 상품을 한 번만 담고 확인해 줘',context:{log:m=>logs.push(m)},
  chatMessage:async()=>script.shift()||answer('두 상품이 한 개씩 있습니다.'),
  execute:async a=>{
   calls.push(a.tool);
   if(a.tool==='browser_open')now=a.text;
   return '페이지: 상품\n주소: '+now+'\nB1 [button] 장바구니 담기\n본문 일부:\n첫 상품 1개 두번째 상품 1개';
  }});
 assert.deepEqual(calls,['browser_open','browser_click','browser_open','browser_read','browser_open','browser_open']);
});

test('an answer for a pending browser check gets a fresh observation exactly once',async()=>{
 const plan=toolCall('plan',{steps:[{title:'장바구니 열기',done_when:'열림'},{title:'최종 확인',done_when:'상품 확인'}]});
 const calls=[],script=[toolCall('enable_tools',{category:'browser'}),plan,
  toolCall('browser_open',{url:'https://example.invalid/cart'}),
  toolCall('step_done',{step:1,evidence:'열림'}),answer('상품을 확인했습니다.')];
 await runAutonomousAgent({input:'장바구니를 열고 상품을 확인해 줘',
  chatMessage:async()=>script.shift()||answer('상품을 확인했습니다.'),
  execute:async a=>{calls.push(a.tool);return '페이지: 장바구니\n주소: https://example.invalid/cart\n본문 일부:\n상품 한 개';}});
 assert.deepEqual(calls,['browser_open','browser_read']);
});

test('a generic completion without proof is rewritten from the last browser receipt with tools disabled',async()=>{
 const plan=toolCall('plan',{steps:[{title:'목록 열기',done_when:'목록 표시'},{title:'최종 목록 확인',done_when:'항목 표시'}]});
 const calls=[],script=[toolCall('enable_tools',{category:'browser'}),plan,
  toolCall('browser_open',{url:'https://example.invalid/cart'}),
  toolCall('step_done',{step:1,evidence:'목록 표시'}),toolCall('browser_read',{}),answer('파일을 저장했습니다. 모든 작업이 완료되었습니다.')];
 let rewrite=false;
 const result=await runAutonomousAgent({input:'웹에서 목록을 확인해 줘. 삭제는 금지야.',
  chatMessage:async({tools,messages})=>{
   if(script.length)return script.shift();
   if(!tools?.length&&messages.at(-1).content.includes('마지막 조회 결과'))rewrite=true;
   return answer('목록에는 수첩 한 개가 있습니다.');
  },
  execute:async a=>{calls.push(a.tool);return '페이지: 목록\n주소: https://example.invalid/cart\n본문 일부:\n수첩 한 개';}});
 assert.equal(rewrite,true);
 assert.match(result.answer,/수첩/);
 assert.deepEqual(calls,['browser_open','browser_read']);
});

const recoveryPlan=toolCall('plan',{steps:['첫째','둘째','셋째','넷째'].map(title=>({title:title+' 항목',done_when:'내용 확인'}))});
const writeRecoveryFile=n=>toolCall('write',{path:'recovery-'+n+'.txt',content:String(n)});
const finishRecoveryStep=(n,evidence='내용 확인')=>toolCall('step_done',{step:n,evidence});
const firstThree=()=>[recoveryPlan,...[1,2,3].flatMap(n=>[writeRecoveryFile(n),finishRecoveryStep(n)])];
const rejectedFourth=()=>Array.from({length:5},()=>finishRecoveryStep(4));
const recoveryRequest='단계대로 recovery-1.txt부터 recovery-4.txt까지 처리해 줘.';
const noStepProof=()=>answer('{"done":false,"evidence":""}');
const fileName=a=>path.basename(String(a.path));

for(const entry of ['step_done','answer']){
 test('general chat finishes 3/4 to 4/4 after '+entry+' without replaying completed changes',async()=>{
  const calls=[],notices=[];
  const files=new Map();
  const duplicate=toolCall('write',{content:'3',path:'./recovery-3.txt'}).tool_calls[0];
  const earlyWrite=writeRecoveryFile(4).tool_calls[0];
  const exhausted=entry==='step_done'?[...rejectedFourth().slice(0,4),
   {content:'',tool_calls:[...finishRecoveryStep(4).tool_calls,earlyWrite]}]:
   Array.from({length:3},()=>answer('여기까지 진행했습니다.'));
  const script=[...firstThree(),...exhausted,{content:'',tool_calls:[duplicate,earlyWrite]},
   toolCall('read',{path:'recovery-3.txt'}),writeRecoveryFile(4),finishRecoveryStep(4),answer('네 항목을 확인했습니다.')];
  let recoveryPrompt='';
  const result=await runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},progress:m=>notices.push(m),
   context:{askUser:async()=>assert.fail('unexpected user input'),saveRepairSteps:steps=>assert.deepEqual(steps.map(s=>s.done),[true,true,true,true])},
   chatMessage:async({messages,format})=>{
    if(format)return noStepProof();
    recoveryPrompt||=messages.findLast(m=>m.role==='user'&&m.content.includes('미완료 근거:'))?.content||'';
    assert.ok(script.length,'unexpected model turn');
    return script.shift();
   },
   execute:async a=>{
    const name=fileName(a);
    calls.push(a.tool+':'+name);
    if(a.tool==='write'){assert.ok(!files.has(name),'duplicate write: '+name);files.set(name,a.text);return '저장함';}
    assert.equal(a.tool,'read');
    return files.get(name);
   }});
  assert.deepEqual(calls,['write:recovery-1.txt','write:recovery-2.txt','write:recovery-3.txt','read:recovery-3.txt','write:recovery-4.txt']);
  assert.match(recoveryPrompt,/원래 요청:.*recovery-1\.txt/);
  assert.match(recoveryPrompt,/진행 3\/4/);
  assert.ok(notices.some(m=>m.startsWith('자동 이어가기')&&m.includes('3/4')));
  assert.ok(notices.some(m=>m.includes('4/4')||m.startsWith('◆')&&JSON.parse(m.slice(1)).steps?.every(s=>s.done)));
  assert.equal(result.complete,true);
  assert.equal(result.needsInput,false);
 });
}

test('automatic continuation stops after two unchanged recovery attempts',async()=>{
 const script=firstThree(),notices=[],logs=[];
 let turns=0;
 const result=await runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},progress:m=>notices.push(m),log:m=>logs.push(m),
  chatMessage:async({format})=>{
   if(format)return noStepProof();
   assert.ok(++turns<=22,'recovery ran past two unchanged attempts');
   return script.shift()||finishRecoveryStep(4);
  },execute:async a=>{assert.equal(a.tool,'write');assert.notEqual(fileName(a),'recovery-4.txt');return '저장함';}});
 assert.equal(notices.filter(m=>m.startsWith('자동 이어가기')).length,2);
 assert.equal(logs.filter(m=>m.includes('연속 무진전 2회')).length,1);
 assert.equal(result.complete,false);
 assert.match(result.answer,/3\/4/);
});

test('an unrelated read cannot re-enable an uncertain change during continuation',async()=>{
 const uncertainBatch={content:'',tool_calls:[...writeRecoveryFile(4).tool_calls,...writeRecoveryFile(5).tool_calls]};
 const script=[...firstThree(),...rejectedFourth(),uncertainBatch,toolCall('read',{path:'recovery-3.txt'}),
  toolCall('write',{content:'4',path:'./recovery-4.txt'}),...rejectedFourth(),...rejectedFourth()];
 const executed=[];
 const result=await runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},
  chatMessage:async({format})=>format?noStepProof():script.shift()||finishRecoveryStep(4),
  execute:async a=>{
   const name=fileName(a);
   executed.push(a.tool+':'+name);
   if(name==='recovery-4.txt')throw Error('응답 없음: 저장 결과 불명');
   return a.tool==='read'?'3':'저장함';
  }});
 assert.deepEqual(executed.slice(3),['write:recovery-4.txt','read:recovery-3.txt']);
 assert.equal(result.complete,false);
 assert.match(result.answer,/3\/4/);
});

test('stop and permission denial prevent another tool during continuation',async()=>{
 for(const stop of [true,false]){
  const ctl=new AbortController(),executed=[];
  const script=[...firstThree(),...rejectedFourth(),writeRecoveryFile(4),writeRecoveryFile(5)];
  const result=await runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},context:{signal:ctl.signal},
   chatMessage:async({format})=>{
    if(format)return noStepProof();
    const message=script.shift();
    assert.ok(message,'a blocked task called the model again');
    if(stop&&script.length===1)ctl.abort();
    return message;
   },
   execute:async a=>{
    const name=fileName(a);
    executed.push(name);
    if(name==='recovery-4.txt')throw Object.assign(Error('permission denied'),{code:'EACCES'});
    return '저장함';
   }});
  assert.deepEqual(executed,stop?['recovery-1.txt','recovery-2.txt','recovery-3.txt']:
   ['recovery-1.txt','recovery-2.txt','recovery-3.txt','recovery-4.txt']);
  assert.equal(result.complete,false);
  assert.match(result.answer,stop?/중지/:/permission denied/);
 }
});

for(const code of ['LOCAL_TOKEN_REPEAT_LIMIT','OUTPUT_TRUNCATED']){
 test('automatic continuation propagates '+code+' when recovery cannot observe',async()=>{
  const script=[...firstThree(),...rejectedFourth()];
  const notices=[],executed=[];
  const blocked=Object.assign(Error('조회 권한이 없어 이전 동작을 다시 실행하지 않았습니다.'),{code,readUnavailable:true});
  let blockedTurns=0;
  await assert.rejects(runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},
   progress:m=>notices.push(m),
   chatMessage:async({format})=>{
    if(format)return noStepProof();
    if(script.length)return script.shift();
    blockedTurns++;
    throw blocked;
   },
   execute:async a=>{executed.push(a.tool+':'+fileName(a));return '저장함';}
  }),error=>error===blocked);
  assert.equal(blockedTurns,1);
  assert.ok(notices.some(m=>m.startsWith('자동 이어가기')&&m.includes('3/4')));
  assert.deepEqual(executed,['write:recovery-1.txt','write:recovery-2.txt','write:recovery-3.txt']);
 });
}

for(const denial of ['policy','executor']){
 test('screen wait denied by '+denial+' stops continuation before another batched write',async()=>{
  const wait=toolCall('wait_for',{text:'완료',seconds:1}).tool_calls[0];
  const write=writeRecoveryFile(4).tool_calls[0];
  const script=[...firstThree(),...rejectedFourth(),{content:'',tool_calls:[wait,write]}];
  const executed=[];
  const result=await runAutonomousAgent({input:recoveryRequest,
   settings:{scriptApps:[],computerUse:denial!=='policy'},context:{waitPollMs:0},
   chatMessage:async({format})=>{
    if(format)return noStepProof();
    assert.ok(script.length,'model called again after permission denial');
    return script.shift();
   },execute:async a=>{
    executed.push(a.tool==='write'?fileName(a):a.tool);
    if(a.tool==='look')throw Object.assign(Error('permission denied'),{code:'EACCES'});
    assert.equal(a.tool,'write');
    return '저장함';
   }});
  assert.deepEqual(executed,denial==='policy'?['recovery-1.txt','recovery-2.txt','recovery-3.txt']:
   ['recovery-1.txt','recovery-2.txt','recovery-3.txt','look']);
  assert.equal(result.complete,false);
  assert.match(result.answer,denial==='policy'?/컴퓨터 사용이 꺼져 있습니다/:/permission denied/);
 });
}

for(const denial of ['browser policy','initial read','poll','media policy','media read']){
 test('browser wait stops continuation on permission denial from '+denial,async()=>{
  const media=denial.startsWith('media');
  const wait=toolCall('browser_wait_for',{text:media?'영상 종료':'완료',seconds:1});
  const script=[...firstThree(),...rejectedFourth(),
   {content:'',tool_calls:[...wait.tool_calls,...writeRecoveryFile(4).tool_calls]},...rejectedFourth()];
  const executed=[],notices=[];
  const denied='상세 오류 '.repeat(90)+'permission denied';
  let reads=0;
  const result=await runAutonomousAgent({input:recoveryRequest,
   settings:{scriptApps:[],webMode:denial==='browser policy'?'off':undefined,
    toolAllow:denial==='media policy'?['write','browser_wait_for','browser_read']:undefined},
   context:{waitPollMs:0},progress:m=>notices.push(m),
   chatMessage:async({format})=>{
    if(format)return noStepProof();
    assert.ok(script.length,'model kept going after permission denial');
    return script.shift();
   },execute:async a=>{
    executed.push(a.tool==='write'?fileName(a):a.tool);
    if(a.tool==='browser_read'&&++reads===1&&denial==='poll')return 'B1 [button] 대기 중';
    if(a.tool==='browser_read'||a.tool==='browser_media')throw Error(denied);
    return '저장함';
   }});
  const expectedReads=denial==='initial read'?['browser_read']:denial==='poll'?['browser_read','browser_read']:
   denial==='media read'?['browser_media']:[];
  assert.deepEqual(executed,['recovery-1.txt','recovery-2.txt','recovery-3.txt',...expectedReads]);
  assert.equal(result.complete,false);
  assert.match(result.answer,denial==='browser policy'?/웹 사용이 꺼져 있습니다/:
   denial==='media policy'?/허용 목록에 없는.*browser_media/:/permission denied/);
  assert.equal(notices.filter(m=>m.startsWith('자동 이어가기')).length,1);
 });
}

for(const waitAt of ['initial browser read','browser poll','media read','parked media wait','screen poll']){
 test('stopping during '+waitAt+' discards its result and skips the remaining batch',async()=>{
  const screen=waitAt==='screen poll',parked=waitAt==='parked media wait';
  const media=parked||waitAt==='media read';
  const wait=toolCall(screen?'wait_for':'browser_wait_for',{text:media?'영상 종료':'완료',seconds:parked?60:1});
  const script=[...firstThree(),...rejectedFourth(),
   {content:'',tool_calls:[...wait.tool_calls,...writeRecoveryFile(4).tool_calls]}];
  const context=parked?{parkWait:async()=>{context.stopped=true;return 'woken';}}:{waitPollMs:0};
  const executed=[];
  let reads=0;
  const result=await runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},context,
   chatMessage:async({format})=>{
    if(format)return noStepProof();
    assert.ok(script.length,'model called again after stop');
    return script.shift();
   },execute:async a=>{
    executed.push(a.tool==='write'?fileName(a):a.tool);
    if(a.tool==='write')return '저장함';
    if(++reads===1&&waitAt==='browser poll')return 'B1 [button] 대기 중';
    if(parked)return '영상 상태: 재생 중';
    if(screen){context.cancelled=true;return {texts:['완료'],elements:[]};}
    context.stopped=true;
    return media?'영상 상태: 끝남':'B1 [button] 완료';
   }});
  const expectedReads=screen?['look']:media?['browser_media']:
   waitAt==='initial browser read'?['browser_read']:['browser_read','browser_read'];
  assert.deepEqual(executed,['recovery-1.txt','recovery-2.txt','recovery-3.txt',...expectedReads]);
  assert.equal(result.complete,false);
  assert.match(result.answer,/중지/);
  assert.ok(!result.events.some(e=>e.ok&&e.tool===wait.tool_calls[0].function.name));
 });
}

for(const control of ['stop','permission denial']){
 test('final verification honors '+control+' before accepting a verdict or retrying',async()=>{
  const executed=[];
  let checks=0;
  const context={verifyRequest:async()=>{
   checks++;
   if(control==='permission denial')throw Error('상세 오류 '.repeat(90)+'permission denied');
   context.stopped=true;
   return {done:true};
  }};
  const script=[...firstThree(),...rejectedFourth(),writeRecoveryFile(4),finishRecoveryStep(4),
   answer('네 항목을 확인했습니다.')];
  const result=await runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},context,
   chatMessage:async({format})=>{
    if(format)return noStepProof();
    assert.ok(script.length,'model called again after final verification was stopped or denied');
    return script.shift();
   },execute:async a=>{executed.push(fileName(a));return '저장함';}});
  assert.equal(checks,1);
  assert.deepEqual(executed,['recovery-1.txt','recovery-2.txt','recovery-3.txt','recovery-4.txt']);
  assert.equal(result.complete,false);
  assert.match(result.answer,control==='stop'?/중지/:/permission denied/);
 });
}

for(const phase of ['answer','accepted verdict','rejected verdict']){
 test('a chat stop during '+phase+' ends automatic continuation before another tool',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'auto-stop-inbox-'));
  const inbox=path.join(dir,'inbox.jsonl');
  const previous=process.env.GEMMA_INBOX;
  process.env.GEMMA_INBOX=inbox;
  try{
   const duringAnswer=phase==='answer';
   const report=answer(duringAnswer?'여기까지 진행했습니다.':'네 항목을 확인했습니다.');
   const script=[...firstThree(),...rejectedFourth(),
    ...(duringAnswer?[]:[writeRecoveryFile(4),finishRecoveryStep(4)]),
    report,writeRecoveryFile(duringAnswer?4:5)];
   const executed=[],notices=[];
   const sendStop=()=>fs.writeFile(inbox,JSON.stringify({text:'중지'})+'\n');
   let checks=0;
   const result=await runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},
    progress:m=>notices.push(m),context:{verifyRequest:async()=>{
     checks++;
     await sendStop();
     return {done:phase==='accepted verdict',missing:'결과 확인이 필요합니다.'};
    }},chatMessage:async({format})=>{
     if(format)return noStepProof();
     assert.ok(script.length,'unexpected model turn');
     const message=script.shift();
     if(duringAnswer&&message===report)await sendStop();
     return message;
    },execute:async a=>{executed.push(fileName(a));return '저장함';}});
   assert.ok(notices.some(m=>m.startsWith('자동 이어가기')&&m.includes('3/4')));
   assert.equal(result.complete,false);
   assert.match(result.answer,/중지/);
   assert.deepEqual(result.injected,[]);
   assert.equal(checks,duringAnswer?0:1);
   assert.equal(script.length,1);
   assert.deepEqual(executed,['recovery-1.txt','recovery-2.txt','recovery-3.txt',
    ...(duringAnswer?[]:['recovery-4.txt'])]);
  }finally{
   if(previous===undefined)delete process.env.GEMMA_INBOX;
   else process.env.GEMMA_INBOX=previous;
   await fs.rm(dir,{recursive:true,force:true});
  }
 });
}

for(const phase of ['before next model turn','before tool execution','between tools in a batch']){
 test('chat stop '+phase+' preserves an unfinished continuation ledger',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'auto-stop-ledger-'));
  const inbox=path.join(dir,'inbox.jsonl');
  const ledgerDir=path.join(dir,'ledger');
  const previous=process.env.GEMMA_INBOX;
  process.env.GEMMA_INBOX=inbox;
  try{
   const read=toolCall('read',{path:'recovery-3.txt'});
   const fourth=writeRecoveryFile(4);
   const beforeTool=phase==='before tool execution';
   const betweenTools=phase==='between tools in a batch';
   const afterRecovery=beforeTool?[fourth]:betweenTools?
    [{content:'',tool_calls:[...read.tool_calls,...fourth.tool_calls]}]:[read,fourth];
   const script=[...firstThree(),...rejectedFourth(),...afterRecovery];
   const executed=[],notices=[];
   const sendStop=()=>fs.writeFile(inbox,JSON.stringify({text:'중지'})+'\n');
   const result=await runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},context:{ledgerDir},
    progress:m=>notices.push(m),chatMessage:async({format})=>{
     if(format)return noStepProof();
     assert.ok(script.length,'unexpected model turn after stop');
     const message=script.shift();
     if(beforeTool&&message===fourth)await sendStop();
     return message;
    },execute:async a=>{
     executed.push(a.tool+':'+fileName(a));
     if(a.tool==='read'){await sendStop();return '3';}
     return '저장함';
    }});
   assert.ok(notices.some(m=>m.startsWith('자동 이어가기')&&m.includes('3/4')));
   assert.deepEqual(executed,['write:recovery-1.txt','write:recovery-2.txt','write:recovery-3.txt',
    ...(beforeTool?[]:['read:recovery-3.txt'])]);
   assert.equal(script.length,phase==='before next model turn'?1:0);
   assert.equal(result.complete,false);
   assert.match(result.answer,/멈췄습니다/);
   assert.match(result.answer,/3\/4/);
   const files=await fs.readdir(ledgerDir);
   assert.equal(files.length,1);
   const saved=JSON.parse(await fs.readFile(path.join(ledgerDir,files[0]),'utf8'));
   assert.equal(saved.status,'stopped');
   assert.equal(saved.request,recoveryRequest);
   assert.deepEqual(saved.steps.map(step=>step.done),[true,true,true,false]);
  }finally{
   if(previous===undefined)delete process.env.GEMMA_INBOX;
   else process.env.GEMMA_INBOX=previous;
   await fs.rm(dir,{recursive:true,force:true});
  }
 });
}

test('a chat stop during automatic step verification preserves the unfinished step',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'auto-step-verdict-stop-'));
 const inbox=path.join(dir,'inbox.jsonl');
 const previous=process.env.GEMMA_INBOX;
 process.env.GEMMA_INBOX=inbox;
 try{
  const script=[...firstThree(),...rejectedFourth(),writeRecoveryFile(4)];
  const executed=[],notices=[];
  let checks=0,turns=0,savedSteps;
  const result=await runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},
   progress:m=>notices.push(m),context:{saveRepairSteps:steps=>{savedSteps=steps;}},
   chatMessage:async({format})=>{
    if(format){
     assert.equal(++checks,1);
     assert.equal(executed.at(-1),'recovery-4.txt');
     await fs.writeFile(inbox,JSON.stringify({text:'중지'})+'\n');
     return answer(JSON.stringify({done:true,evidence:'저장 확인'}));
    }
    assert.equal(checks,0,'model called again after the stop');
    assert.ok(++turns<=22,'automatic step verification did not run');
    return script.shift()||toolCall('enable_tools',{category:'desktop'});
   },execute:async a=>{executed.push(fileName(a));return '저장함';}});
  assert.equal(checks,1);
  assert.deepEqual(executed,['recovery-1.txt','recovery-2.txt','recovery-3.txt','recovery-4.txt']);
  assert.ok(notices.some(m=>m.startsWith('자동 이어가기')&&m.includes('3/4')));
  assert.equal(result.complete,false);
  assert.match(result.answer,/멈추/);
  assert.match(result.answer,/3\/4/);
  assert.deepEqual(savedSteps.map(step=>step.done),[true,true,true,false]);
 }finally{
  if(previous===undefined)delete process.env.GEMMA_INBOX;
  else process.env.GEMMA_INBOX=previous;
  await fs.rm(dir,{recursive:true,force:true});
 }
});

test('permission denial without a plan also blocks later tools in its batch',async()=>{
 const executed=[];
 const read=toolCall('read',{path:'restricted.txt'});
 const script=[{content:'',tool_calls:[...read.tool_calls,...writeRecoveryFile(4).tool_calls]}];
 const result=await runAutonomousAgent({input:'restricted.txt의 상태를 확인해 줘.',settings:{scriptApps:[]},
  chatMessage:async()=>{
   assert.ok(script.length,'model called again after permission denial');
   return script.shift();
  },execute:async a=>{
   executed.push(a.tool);
   if(a.tool==='read')throw Object.assign(Error('파일 열기 권한이 없습니다.'),{code:'EACCES'});
   return '저장함';
  }});
 assert.deepEqual(executed,['read']);
 assert.equal(result.complete,false);
 assert.match(result.answer,/파일 열기 권한이 없습니다/);
});

test('permission denial wording in a successful read does not block final verification recovery',async()=>{
 const executed=[],notices=[];
 let checks=0;
 const script=[toolCall('read',{path:'audit.txt'}),answer('감사 로그를 확인했습니다.'),answer('감사 로그를 확인했습니다.')];
 const result=await runAutonomousAgent({input:'audit.txt 내용을 확인해 줘.',settings:{scriptApps:[]},
  progress:m=>notices.push(m),context:{verifyRequest:async()=>++checks===1?null:{done:true}},
  chatMessage:async()=>{
   assert.ok(script.length,'unexpected verification turn');
   return script.shift();
  },execute:async a=>{executed.push(a.tool);return '감사 로그 항목: permission denied';}});
 assert.deepEqual(executed,['read']);
 assert.equal(checks,2);
 assert.ok(notices.some(m=>m.startsWith('자동 이어가기 · 검증 응답 누락')));
 assert.equal(result.complete,true);
});

for(const entry of ['tool','answer']){
 test('a manual card from '+entry+' pauses automatic continuation until the user responds',async()=>{
  const question='대상 항목 번호를 직접 확인해 주세요.';
  const manual=toolCall('user_action',{type:'manual',request:question}).tool_calls[0];
  const writeFourth=writeRecoveryFile(4);
  const pending=entry==='tool'?
   [{content:'',tool_calls:[manual,...writeFourth.tool_calls]}]:
   [answer(question),writeFourth];
  const script=[...firstThree(),...rejectedFourth(),...pending];
  let report,resolveAsk;
  const waiting=new Promise(resolve=>{report=resolve;});
  const userAnswer=new Promise(resolve=>{resolveAsk=resolve;});
  const executed=[];
  const running=runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},
   progress:m=>{if(m==='사용자 답변을 기다리고 있어요.')report('waiting');},
   context:{askUser:()=>userAnswer},
   chatMessage:async({format})=>{
    if(format)return noStepProof();
    assert.ok(script.length,'model called again while waiting for manual input');
    return script.shift();
   },execute:async a=>{
    const name=fileName(a);
    executed.push(name);
    if(name==='recovery-4.txt')report('write');
    return '저장함';
   }});
  try{
   assert.equal(await Promise.race([waiting,running.then(()=>'finished')]),'waiting');
   assert.deepEqual(executed,['recovery-1.txt','recovery-2.txt','recovery-3.txt']);
   assert.equal(script.length,entry==='answer'?1:0);
  }finally{resolveAsk('작업 중지');await running;}
  const result=await running;
  assert.match(result.answer,/중지/);
  assert.equal(result.complete,false);
  assert.equal(executed.length,3);
 });
}

test('a desktop input already executed before recovery is blocked inside a sequence',async()=>{
 const type=toolCall('type',{text:'셋째 항목'});
 const sequence=toolCall('do_sequence',{actions:[{tool:'type',text:'셋째 항목'}]});
 const script=[...firstThree().slice(0,-1),toolCall('look',{}),type,finishRecoveryStep(3),...rejectedFourth(),
  {content:'',tool_calls:[...sequence.tool_calls,...writeRecoveryFile(4).tool_calls]},
  writeRecoveryFile(4),finishRecoveryStep(4),answer('네 항목을 확인했습니다.')];
 const actions=[];
 const frame={window:{handle:7,title:'메모장',rect:[0,0,100,100]},left:0,top:0,width:100,height:100,elements:[]};
 const result=await runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},
  chatMessage:async({format})=>{
   if(format)return noStepProof();
   assert.ok(script.length,'unexpected model turn');
   return script.shift();
  },execute:async a=>{
   if(a.tool==='look'){actions.push('look');return frame;}
   actions.push(a.tool==='type'?'type':'write:'+fileName(a));
   return '처리함';
  }});
 assert.deepEqual(actions.filter(a=>a!=='look'),['write:recovery-1.txt','write:recovery-2.txt','write:recovery-3.txt','type','write:recovery-4.txt']);
 assert.equal(actions.at(-2),'look');
 assert.equal(result.complete,true);
});

test('continuation observes the window before moving past a repeated named button press',async()=>{
 const press={do:'press',name:'다음'};
 const scriptedPress=toolCall('ui_steps',{steps:[press]});
 const repeated=toolCall('ui_steps',{steps:[{do:'read'},press]});
 const script=[...firstThree().slice(0,-1),toolCall('look',{}),scriptedPress,finishRecoveryStep(3),...rejectedFourth(),
  {content:'',tool_calls:[...repeated.tool_calls,...writeRecoveryFile(5).tool_calls]},
  writeRecoveryFile(4),finishRecoveryStep(4),answer('네 항목을 확인했습니다.')];
 const actions=[];
 const frame={window:{handle:7,title:'테스트 창',rect:[0,0,100,100]},left:0,top:0,width:100,height:100,elements:[]};
 const result=await runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},
  chatMessage:async({format})=>{
   if(format)return noStepProof();
   assert.ok(script.length,'unexpected model turn');
   return script.shift();
  },execute:async a=>{
   actions.push(a.tool==='write'?'write:'+fileName(a):a.tool);
   if(a.tool==='look')return frame;
   if(a.tool==='ui_steps')return {ok:true,steps:a.steps.map((step,i)=>({...step,i:i+1,ok:true,changed:true}))};
   return '저장함';
  }});
 assert.deepEqual(actions.filter(a=>a!=='look'),['write:recovery-1.txt','write:recovery-2.txt','write:recovery-3.txt','ui_steps','write:recovery-4.txt']);
 assert.equal(actions.at(-2),'look');
 assert.equal(result.complete,true);
});

test('continuation stops its batch when a named UI action is denied',async()=>{
 const press=toolCall('ui_steps',{steps:[{do:'press',name:'다음'}]});
 const script=[...firstThree(),...rejectedFourth(),{content:'',tool_calls:[...press.tool_calls,...writeRecoveryFile(4).tool_calls]}];
 const actions=[];
 const frame={window:{handle:7,title:'테스트 창',rect:[0,0,100,100]},left:0,top:0,width:100,height:100,elements:[]};
 script.splice(1,0,toolCall('look',{}));
 const result=await runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},
  chatMessage:async({format})=>format?noStepProof():script.shift()||finishRecoveryStep(4),
  execute:async a=>{
   actions.push(a.tool==='write'?'write:'+fileName(a):a.tool);
   if(a.tool==='look')return frame;
   if(a.tool==='ui_steps')throw Object.assign(Error('permission denied'),{code:'EACCES'});
   return '저장함';
  }});
 assert.deepEqual(actions,['look','write:recovery-1.txt','write:recovery-2.txt','write:recovery-3.txt','ui_steps']);
 assert.equal(result.complete,false);
 assert.match(result.answer,/permission denied/);
});

for(const gate of ['screen-policy','service-policy','service-executor','service-disabled','service-stop']){
 test('automatic continuation stops before any further change at '+gate,async()=>{
  const ctl=new AbortController(),executed=[],notices=[];
  const screen=gate==='screen-policy';
  const serviceAllowed=['service-executor','service-disabled','service-stop'].includes(gate);
  const toolAllow=['write',...(screen?['ui_steps']:serviceAllowed?['plugin_call']:[])];
  const change=screen?toolCall('ui_steps',{steps:[{do:'press',name:'다음'}]}):
   toolCall('service_repeat',{search:'mock.list_items',action:'mock.update_items',ids_to:'ids'});
  const script=[...firstThree(),...rejectedFourth(),
   {content:'',tool_calls:[...change.tool_calls,...writeRecoveryFile(4).tool_calls]},writeRecoveryFile(5)];
  const result=await runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[],toolAllow},
   context:{signal:ctl.signal},progress:m=>notices.push(m),
   chatMessage:async({format})=>format?noStepProof():script.shift()||answer('여기까지 진행했습니다.'),
   execute:async a=>{
    executed.push(a.tool==='write'?fileName(a):a.tool==='plugin_call'?a.path:a.tool);
    if(a.tool!=='plugin_call')return '저장함';
    if(gate==='service-executor')throw Object.assign(Error('permission denied'),{code:'EACCES'});
    if(gate==='service-disabled')throw Error('설정에서 플러그인 사용이 꺼져 있습니다.');
    if(a.path==='mock.list_items'){ctl.abort();return {ids:['fixture-1']};}
    return {ok:true};
   }});
  assert.ok(notices.some(m=>m.startsWith('자동 이어가기')&&m.includes('3/4')));
  assert.deepEqual(executed,['recovery-1.txt','recovery-2.txt','recovery-3.txt',...(serviceAllowed?['mock.list_items']:[])]);
  assert.equal(result.complete,false);
  assert.match(result.answer,gate==='service-stop'?/중지/:gate==='service-executor'?/permission denied/:
   gate==='service-disabled'?/플러그인 사용이 꺼져 있습니다/:/허용 목록/);
 });
}

for(const outcome of ['confirmed','unknown']){
 test('service continuation rechecks '+outcome+' changes without repeating any submitted item',async()=>{
  const ctl=new AbortController(),executed=[],notices=[];
  const repeat=batch=>toolCall('service_repeat',{search:'mock.list_items',action:'mock.update_items',ids_to:'ids',batch});
  const lookup=toolCall('service_call',{name:'mock.list_items',args:{}});
  const retrySingle=toolCall('service_call',{name:'mock.update_items',args:{ids:['fixture-2']}});
  const withTrailingWrite=call=>({content:'',tool_calls:[...call.tool_calls,...writeRecoveryFile(5).tool_calls]});
  const script=[...firstThree(),...rejectedFourth(),
   outcome==='unknown'?withTrailingWrite(repeat(2)):repeat(2),
   lookup,withTrailingWrite(retrySingle),lookup,withTrailingWrite(repeat(1))];
  let searches=0;
  const result=await runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},context:{signal:ctl.signal},
   progress:m=>notices.push(m),chatMessage:async({format})=>{
    if(format)return noStepProof();
    if(!script.length){ctl.abort();return answer('작업을 중지했습니다.');}
    return script.shift();
   },execute:async a=>{
    if(a.tool==='write'){executed.push(fileName(a));return '저장함';}
    assert.equal(a.tool,'plugin_call');
    if(a.path==='mock.list_items'){
     executed.push('list');
     searches++;
     if(searches===2&&outcome==='confirmed')return {ids:[]};
     return {ids:searches===1?['fixture-1','fixture-2']:['fixture-2','fixture-3']};
    }
    assert.equal(a.path,'mock.update_items');
    executed.push('update:'+JSON.parse(a.text).ids.join(','));
    if(outcome==='unknown')throw Error('응답 없음: 변경 결과 불명');
    return {success:true};
   }});
  assert.ok(notices.some(m=>m.startsWith('자동 이어가기')&&m.includes('3/4')));
  assert.deepEqual(executed,['recovery-1.txt','recovery-2.txt','recovery-3.txt',
   'list','update:fixture-1,fixture-2',...(outcome==='confirmed'?['list']:[]),'list','list','list']);
  assert.equal(result.complete,false);
 });
}

test('a service batch cannot repeat a change made by a direct call before recovery',async()=>{
 const ctl=new AbortController();
 const change=toolCall('service_call',{name:'mock.update_items',args:{value:'checked',ids:['fixture-1']}});
 const repeat=toolCall('service_repeat',{search:'mock.list_items',action:'mock.update_items',ids_to:'ids',
  action_args:{ids:['ignored'],value:'checked'}});
 const script=[...firstThree().slice(0,-1),change,finishRecoveryStep(3),...rejectedFourth(),
  {content:'',tool_calls:[...repeat.tool_calls,...writeRecoveryFile(5).tool_calls]}];
 const executed=[];
 const result=await runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},context:{signal:ctl.signal},
  chatMessage:async({format})=>{
   if(format)return noStepProof();
   if(!script.length){ctl.abort();return answer('작업을 중지했습니다.');}
   return script.shift();
  },execute:async a=>{
   executed.push(a.tool==='write'?fileName(a):a.path);
   if(a.path==='mock.list_items')return {ids:['fixture-1','fixture-2']};
   if(a.path==='mock.update_items')return {success:true};
   assert.equal(a.tool,'write');
   return '저장함';
  }});
 assert.deepEqual(executed,['recovery-1.txt','recovery-2.txt','recovery-3.txt','mock.update_items',
  'mock.list_items']);
 assert.equal(result.complete,false);
});

for(const [tool,limit] of [['type','executor'],['ui_steps','executor'],['do_sequence','policy'],['type','stop']]){
 test('automatic screen checks for '+tool+' honor '+limit+' limits during continuation',async()=>{
  const ctl=new AbortController();
  const change=tool==='type'?toolCall('type',{text:'넷째 항목'}):
   tool==='ui_steps'?toolCall('ui_steps',{steps:[{do:'press',name:'다음'}]}):
   toolCall('do_sequence',{actions:[{tool:'type',text:'넷째 항목'}]});
  const initialLook=limit==='policy'?[]:[toolCall('look',{})];
  const script=[...firstThree(),...initialLook,...rejectedFourth(),
   {content:'',tool_calls:[...change.tool_calls,...writeRecoveryFile(4).tool_calls]}];
  const executed=[];
  const frame={window:{handle:7,title:'테스트 창',rect:[0,0,100,100]},left:0,top:0,width:100,height:100,elements:[]};
  let lookCount=0;
  const result=await runAutonomousAgent({input:recoveryRequest,
   settings:{scriptApps:[],computerUse:limit!=='policy'},context:{signal:ctl.signal},
   chatMessage:async({format})=>{
    if(format)return noStepProof();
    assert.ok(script.length,'model called again after a screen check was denied or stopped');
    return script.shift();
   },execute:async a=>{
    executed.push(a.tool==='write'?fileName(a):a.tool);
    if(a.tool==='look'){
     if(++lookCount>1&&limit==='executor')throw Object.assign(Error('permission denied'),{code:'EACCES'});
     return frame;
    }
    if(a.tool==='type'&&limit==='stop')ctl.abort();
    if(a.tool==='ui_steps')return {ok:true,steps:[{i:1,do:'press',name:'다음',ok:true,changed:true}]};
    return '처리함';
   }});
  const expected=['recovery-1.txt','recovery-2.txt','recovery-3.txt'];
  if(limit!=='policy')expected.push('look',tool);
  if(limit==='executor')expected.push('look');
  assert.deepEqual(executed,expected);
  assert.equal(result.complete,false);
  assert.match(result.answer,limit==='stop'?/중지/:limit==='policy'?/컴퓨터 사용이 꺼져 있습니다/:/permission denied/);
 });
}

test('an uncertain input in a sequence is observed before any later batched change',async()=>{
 const seq=toolCall('do_sequence',{actions:[{tool:'type',text:'넷째 항목'},{tool:'key',keys:'Enter'}]});
 const script=[...firstThree(),toolCall('look',{}),...rejectedFourth(),
  {content:'',tool_calls:[...seq.tool_calls,...writeRecoveryFile(5).tool_calls]}];
 const actions=[];
 const frame={window:{handle:7,title:'테스트 창',rect:[0,0,100,100]},left:0,top:0,width:100,height:100,elements:[]};
 const result=await runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},
  chatMessage:async({format})=>format?noStepProof():script.shift()||finishRecoveryStep(4),
  execute:async a=>{
   actions.push(a.tool==='write'?'write:'+fileName(a):a.tool);
   if(a.tool==='look')return frame;
   if(a.tool==='type')throw Error('응답 없음: 입력 결과 불명');
   return '저장함';
  }});
 assert.deepEqual(actions,['write:recovery-1.txt','write:recovery-2.txt','write:recovery-3.txt','look','type','look']);
 assert.equal(result.complete,false);
});

test('continuation waits for a required user answer and honors a stop response',async()=>{
 const script=[...firstThree(),...rejectedFourth(),
  toolCall('user_action',{type:'input',request:'대상 항목 번호를 알려 주세요.'})];
 let askStarted,resolveAsk;
 const asked=new Promise(resolve=>{askStarted=resolve;});
 const userAnswer=new Promise(resolve=>{resolveAsk=resolve;});
 const executed=[];
 const running=runAutonomousAgent({input:recoveryRequest,settings:{scriptApps:[]},
  context:{waitPollMs:0,askUser:()=>{askStarted();return userAnswer;}},
  chatMessage:async({format})=>{
   if(format)return noStepProof();
   assert.ok(script.length,'model called while waiting for input');
   return script.shift();
  },execute:async a=>{executed.push(fileName(a));return '저장함';}});
 try{
  await Promise.race([asked,running.then(()=>assert.fail('the run finished without asking'))]);
  assert.deepEqual(executed,['recovery-1.txt','recovery-2.txt','recovery-3.txt']);
 }finally{resolveAsk('작업 중지');}
 const result=await running;
 assert.match(result.answer,/중지/);
 assert.equal(result.complete,false);
 assert.equal(executed.length,3);
});

test('K-MOOC isolated local replay uses a single project lease release and no inference',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'local-course-tab-'));
 const old=process.env.GEMMA_DATA_DIR;process.env.GEMMA_DATA_DIR=dir;
 t.after(async()=>{if(old===undefined)delete process.env.GEMMA_DATA_DIR;else process.env.GEMMA_DATA_DIR=old;await fs.rm(dir,{recursive:true,force:true});});
 const input='창과 방패의 대결 13주차 3차시부터 음소거로 이어서 재생해줘';
 let inside=false,calls=0,url,start;
 const answer=await runAutonomousAgent({input,recent:[],context:{requestText:input,withCourseTab:async fn=>{
    calls++;inside=true;
    try{return await fn();}finally{inside=false;}
 }},chatMessage:()=>assert.fail('no inference'),execute:async a=>{
    assert.equal(inside,true);
    if(a.tool==='browser_open'){
      url=a.text;
      if(url.includes('course/view'))return '페이지: 강좌: 창과 방패의 대결\n주소: '+url+'\nKMOOC_VOD 77 13 3';
      start=Date.now();return '[13주차 3차시]';
    }
    assert.equal(a.tool,'browser_media');
    assert.equal(a.muteLesson,url);
    const time=Math.min(2,(Date.now()-start)/1000);
    return JSON.stringify({url,state:{duration:2,rate:1,time,muted:true,paused:false,ended:time>=2}});
 }});
 assert.match(answer.answer,/1\/1/);
 assert.equal(calls,1);
 assert.equal(inside,false);
});

import {xlsxSheetNames} from '../xlsx.mjs';

test('allocates unique workbook sheet names after normalization and truncation', () => {
  const base = 'N'.repeat(28);
  const lower = base.toLowerCase();
  const long = '긴'.repeat(31);
  const sheets = [base, `${base}_2`, base, lower, '보고/서', '보고\u0000_서', long, long]
    .map(name => ({name}));

  assert.deepEqual(xlsxSheetNames(sheets), [
    base, `${base}_2`, `${base}_3`, `${lower}_4`,
    '보고_서', '보고_서_2', long, `${'긴'.repeat(29)}_2`,
  ]);
});

for(const mode of ['full','auto']){
 test('a room in '+mode+' mode '+(mode==='full'?'never raises a card and keeps working':'still asks the person'),async()=>{
  const before=process.env.GEMMA_ROOM_BRAIN;process.env.GEMMA_ROOM_BRAIN='sub-gpt';
  try{
   let cards=0;const executed=[],seen=[];
   const script=[toolCall('read',{path:'start.txt'}),toolCall('user_action',{type:'manual',request:'휴대폰 잠금을 풀어 주세요.'}),toolCall('write',{path:'other.txt',content:'다른 길'}),answer('다른 길로 other.txt를 만들었습니다.')];
   const result=await runAutonomousAgent({input:'카메라 결과를 정리해서 other.txt로 만들어 줘',settings:{scriptApps:[]},
    progress:()=>{},context:{getPermission:()=>mode,askUser:async()=>{cards++;return '작업 중지';}},
    chatMessage:async({format,messages})=>{if(format)return noStepProof();seen.push(JSON.stringify(messages));return script.shift()||answer('마쳤습니다.');},
    execute:async a=>{executed.push(a.tool);return a.tool==='write'?'저장함: other.txt':'내용';}});
   if(mode==='full'){assert.equal(cards,0);assert.ok(executed.includes('write'));assert.ok(seen.some(x=>x.includes('모두 승인이라')));}
   else{assert.equal(cards,1);assert.match(result.answer,/중지/);}
  }finally{if(before===undefined)delete process.env.GEMMA_ROOM_BRAIN;else process.env.GEMMA_ROOM_BRAIN=before;}
 });
}
test('rooms operate the screen right away when the person asks for it, unless they forbid it',async()=>{
 const brain=process.env.GEMMA_ROOM_BRAIN,asked=process.env.GEMMA_ROOM_REQUEST;process.env.GEMMA_ROOM_BRAIN='sub-gpt';
 try{
  for(const [request,first] of [['엑셀에서 마우스로 직접 눌러서 표를 정리해 줘',true],['엑셀 표를 정리해 줘. 마우스는 조작하지 마',false]]){
   process.env.GEMMA_ROOM_REQUEST=request;
   const executed=[],script=[toolCall('focus',{window:'Excel'}),answer('끝냈습니다.')];
   await runAutonomousAgent({input:request,settings:{scriptApps:[]},progress:()=>{},context:{getPermission:()=>'full'},
    chatMessage:async({format})=>format?noStepProof():script.shift()||answer('끝냈습니다.'),execute:async a=>{executed.push(a.tool);return '출력';}});
   assert.equal(executed.includes('focus'),first,request+' '+executed.join());
  }
 }finally{
  if(brain===undefined)delete process.env.GEMMA_ROOM_BRAIN;else process.env.GEMMA_ROOM_BRAIN=brain;
  if(asked===undefined)delete process.env.GEMMA_ROOM_REQUEST;else process.env.GEMMA_ROOM_REQUEST=asked;
 }
});
test('rooms try one background route first, then may operate the program window',async()=>{
 const before=process.env.GEMMA_ROOM_BRAIN;process.env.GEMMA_ROOM_BRAIN='sub-gpt';
 try{
  const executed=[];
  const script=[toolCall('open_app',{name:'excel'}),toolCall('run',{command:'python a.py'}),toolCall('focus',{window:'Excel'}),toolCall('run',{command:'python b.py'}),toolCall('focus',{window:'Excel'}),answer('끝냈습니다.')];
  await runAutonomousAgent({input:'엑셀에서 표를 정리해 줘',settings:{scriptApps:[]},progress:()=>{},context:{getPermission:()=>'full'},
   chatMessage:async({format})=>format?noStepProof():script.shift()||answer('끝냈습니다.'),
   execute:async a=>{executed.push(a.tool);return '출력';}});
  assert.ok(!executed.includes('open_app'),executed.join());
  assert.equal(executed.filter(x=>x==='focus').length,2,executed.join());
  assert.ok(executed.indexOf('focus')>executed.indexOf('run'),executed.join());
 }finally{if(before===undefined)delete process.env.GEMMA_ROOM_BRAIN;else process.env.GEMMA_ROOM_BRAIN=before;}
});
