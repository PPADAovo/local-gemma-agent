import test from 'node:test';
import assert from 'node:assert/strict';
import {createConversation,localModelHttpError} from '../conversation.mjs';
import {runSimpleLoop} from '../simple-loop.mjs';

const repeatFailure='prediction aborted, token repeat limit reached';
const browserCall=(id,name,args={})=>({id,function:{name,arguments:args}});
const browserReply=(...calls)=>Response.json({done_reason:'stop',message:{tool_calls:calls}});
const reportBrowserResult=()=>Response.json({done_reason:'stop',message:{content:'테스트 항목을 확인했습니다.'}});

function browserInferenceFixture(respond,signal,toolAllow=['enable_tools','browser_read','browser_click'],
  pageFor=()=>'페이지: 테스트\n주소: https://example.invalid/\n[B1] 테스트 항목'){
  const actions=[];
  const app=createConversation({model:'gemma4:test',
    settings:{loopMode:'autonomous',subagent:true,scriptApps:[],externalFallback:false,toolAllow},
    context:{appRoot:'tests',ledgerDir:'',connectedServices:[],signal},
    execute:async action=>{
      actions.push([action.tool,action.text]);
      return pageFor(action);
    },
    localChat:async payload=>{
      if(payload.format)return Response.json({done_reason:'stop',message:{content:'{}'}});
      const last=payload.messages.findLast(message=>message.role==='tool');
      if(!last)return browserReply(browserCall('enabled','enable_tools',{category:'browser'}));
      return respond(payload,last.tool_call_id);
    }
  });
  return {actions,ask:()=>app.ask('테스트 항목을 확인해 주세요.')};
}

for(const status of [500,200]){
  test(`browser inference recovers from a repeat error in HTTP ${status} without executing the failed output`,async()=>{
    let attempts=0;
    const fixture=browserInferenceFixture((_payload,last)=>{
      if(last==='clicked')return reportBrowserResult();
      assert.equal(last,'enabled');
      if(++attempts===1){
        return Response.json({error:repeatFailure,message:{tool_calls:[browserCall('partial','browser_click',{target:'B9'})]}},{status});
      }
      return browserReply(browserCall('clicked','browser_click',{target:'B1'}));
    });
    const result=await fixture.ask();
    assert.match(result.answer,/테스트 항목을 확인했습니다/);
    assert.equal(attempts,2);
    assert.deepEqual(fixture.actions,[['browser_click','B1']]);
  });
}

test('a repeat error past the HTTP diagnostic preview retries only the failed inference',async()=>{
  const prefix='gemma4:test 응답 실패 · ';
  const ordinary=localModelHttpError('prediction aborted',prefix);
  assert.equal(ordinary.code,undefined);
  let attempts=0;
  const fixture=browserInferenceFixture(async (_payload,last)=>{
    if(last==='clicked')return reportBrowserResult();
    assert.equal(last,'enabled');
    if(++attempts===1){
      const response=Response.json({diagnostic:'x'.repeat(1400),error:repeatFailure,
        message:{tool_calls:[browserCall('partial','browser_click',{target:'B9'})]}},{status:500});
      const failure=localModelHttpError(await response.text(),prefix);
      assert.equal(failure.message.length,prefix.length+1200);
      assert.doesNotMatch(failure.message,/token repeat limit/i);
      throw failure;
    }
    return browserReply(browserCall('clicked','browser_click',{target:'B1'}));
  });
  const result=await fixture.ask();
  assert.match(result.answer,/테스트 항목을 확인했습니다/);
  assert.equal(attempts,2);
  assert.deepEqual(fixture.actions,[['browser_click','B1']]);
});

test('recurring native browser inference errors narrow recovery to one permitted read',async()=>{
  let attempts=0;
  const fixture=browserInferenceFixture((payload,last)=>{
    if(last==='observed')return reportBrowserResult();
    assert.equal(last,'enabled');
    if(++attempts<=2)return Response.json({error:repeatFailure});
    assert.deepEqual(payload.tools.map(tool=>tool.function.name),['browser_read']);
    assert.ok(payload.messages.some(message=>message.role==='user'&&message.content.includes('테스트 항목을 확인해 주세요.')));
    assert.ok(payload.messages.some(message=>message.tool_call_id==='enabled'));
    return browserReply(browserCall('observed','browser_read'));
  });
  await fixture.ask();
  assert.equal(attempts,3);
  assert.deepEqual(fixture.actions.map(([tool])=>tool),['browser_read']);
});

test('browser repeat recovery blocks the previous click with either call ID while the page is unchanged',async()=>{
  let attemptsAfterClick=0;
  let duplicatesProposed=false;
  const fixture=browserInferenceFixture((payload,last)=>{
    if(last==='enabled')return browserReply(browserCall('clicked','browser_click',{target:'B1'}));
    if(last==='clicked'){
      if(++attemptsAfterClick===1)return Response.json({error:repeatFailure});
      assert.deepEqual(payload.tools.map(tool=>tool.function.name),['browser_read']);
      return browserReply(browserCall('observed','browser_read'));
    }
    if(last==='observed'){
      duplicatesProposed=true;
      return browserReply(browserCall('clicked','browser_click',{target:'B1'}),browserCall('new-id','browser_click',{target:'B01'}));
    }
    return reportBrowserResult();
  });
  await fixture.ask();
  assert.equal(duplicatesProposed,true);
  assert.deepEqual(fixture.actions.map(([tool])=>tool),['browser_click','browser_read']);
});

for(const renumber of [false,true]){
  test('repeat recovery blocks the previous control after a notice changes'+(renumber?' and controls are renumbered':''),async()=>{
    const page='페이지: 테스트\n주소: https://example.invalid/\n\n누를 수 있는 요소 (text에 B번호):\n';
    const initialControls='B1 [button] 테스트 항목\nB2 [button] 다음 항목';
    const newerControls=renumber?'B1 [button] 다음 항목\nB2 [button] 테스트 항목':initialControls;
    const duplicate=renumber?'B02':'B01',next=renumber?'B1':'B2';
    let attemptsAfterClick=0;
    const fixture=browserInferenceFixture((_payload,last)=>{
      if(last==='enabled')return browserReply(browserCall('clicked','browser_click',{target:'B1'}));
      if(last==='clicked'){
        if(++attemptsAfterClick===1)return Response.json({error:repeatFailure});
        return browserReply(browserCall('observed','browser_read'));
      }
      if(last==='observed')return browserReply(browserCall('duplicate-new-id','browser_click',{target:duplicate}));
      if(last==='duplicate-new-id')return browserReply(browserCall('next','browser_click',{target:next}));
      return reportBrowserResult();
    },undefined,undefined,action=>action.tool==='browser_read'
      ?page+newerControls+'\n\n본문 일부:\n새 공지'
      :page+initialControls+'\n\n본문 일부:\n기존 공지');
    await fixture.ask();
    assert.equal(attemptsAfterClick,2);
    assert.deepEqual(fixture.actions,[['browser_click','B1'],['browser_read',''],['browser_click',next]]);
  });
}

test('a repeat error after a click stops if the profile disallows reading the page',async()=>{
  let attemptsAfterClick=0;
  const fixture=browserInferenceFixture((payload,last)=>{
    if(last==='enabled')return browserReply(browserCall('clicked','browser_click',{target:'B1'}));
    if(last==='clicked'){
      assert.ok(!payload.tools.some(tool=>tool.function.name==='browser_read'));
      if(++attemptsAfterClick===1)return Response.json({error:repeatFailure});
      return browserReply(browserCall('duplicate','browser_click',{target:'B1'}));
    }
    return reportBrowserResult();
  },undefined,['enable_tools','browser_click']);
  await assert.rejects(fixture.ask(),{code:'LOCAL_TOKEN_REPEAT_LIMIT'});
  assert.equal(attemptsAfterClick,1);
  assert.deepEqual(fixture.actions,[['browser_click','B1']]);
});

test('an unexpected click from the read-only recovery ends with the repeat-limit code',async()=>{
  let attempts=0;
  const fixture=browserInferenceFixture(()=>{
    if(++attempts<=2)return Response.json({error:repeatFailure});
    return browserReply(browserCall('unexpected','browser_click',{target:'B1'}));
  });
  await assert.rejects(fixture.ask(),{code:'LOCAL_TOKEN_REPEAT_LIMIT'});
  assert.equal(attempts,3);
  assert.deepEqual(fixture.actions,[]);
});

test('cancellation takes precedence over a repeat error in a successful HTTP response',async()=>{
  const stop=new AbortController();
  let attempts=0;
  const fixture=browserInferenceFixture(()=>{
    attempts++;
    stop.abort(new DOMException('작업을 취소했습니다.','AbortError'));
    return Response.json({error:repeatFailure});
  },stop.signal);
  const result=await fixture.ask();
  assert.equal(result.complete,false);
  assert.match(result.answer,/취소/);
  assert.equal(attempts,1);
  assert.deepEqual(fixture.actions,[]);
});

test('local structured decisions do not spend an extra generation on hidden reasoning',async()=>{
  let generations=0;
  const app=createConversation({model:'gemma4:test',settings:{noSpec:true},execute:()=>assert.fail('no action requested'),localChat:async payload=>{
    generations++;
    return Response.json(payload.think===false?{message:{content:JSON.stringify({tool:'reply',text:'안녕하세요.'})},done_reason:'stop'}:{message:{content:'',thinking:'still thinking'},done_reason:'length'});
  }});
  const result=await app.ask('안녕');assert.equal(result.answer,'안녕하세요.');assert.equal(generations,1);
});

test('truncated attachment answers are regenerated before being delivered',async()=>{
  let answers=0;
  const app=createConversation({model:'gemma4:test',attachment:'참고 자료',execute:()=>assert.fail('read-only'),
    localChat:async payload=>{
      if(payload.format?.properties?.actionQuote)return Response.json({message:{content:'{"actionQuote":""}'},done_reason:'stop'});
      answers++;
      return Response.json({message:{content:answers===1?'설명이 여기서':'설명이 끝까지 완성되었습니다.'},done_reason:answers===1?'length':'stop'});
    }});
  const result=await app.ask('첨부 자료를 설명해 주세요');
  assert.equal(result.answer,'설명이 끝까지 완성되었습니다.');
  assert.equal(answers,2);
});

test('a truncated native tool response is never dispatched and gets a bounded retry',async()=>{
  let generations=0;const writes=[];
  const app=createConversation({model:'gemma4:test',settings:{loopMode:'simple'},execute:async a=>{writes.push(a.text);return 'saved';},
    localChat:async payload=>{
      generations++;
      if(generations<=2)return Response.json({message:{tool_calls:[{id:'write-1',function:{name:'write',arguments:{path:'note.txt',content:generations===1?'partial':'complete'}}}]},done_reason:generations===1?'length':'stop'});
      return Response.json({message:{content:'파일을 저장했습니다.'},done_reason:'stop'});
    }});
  const result=await app.ask('note.txt 파일을 작성해 주세요');
  assert.deepEqual(writes,['complete']);assert.equal(result.complete,true);assert.equal(generations,3);
});

test('an output limit that persists stops without dispatching partial tools',async()=>{
  let generations=0;
  const app=createConversation({model:'gemma4:test',settings:{loopMode:'simple'},execute:()=>assert.fail('partial tool executed'),
    localChat:async()=>{generations++;return Response.json({message:{tool_calls:[{function:{name:'write',arguments:{path:'note.txt',content:'partial'}}}]},done_reason:'length'});}});
  await assert.rejects(app.ask('note.txt 파일을 작성해 주세요'),/출력|잘렸|한도/);
  assert.ok(generations<=3);
});

test('batched service discovery and file reads retain result IDs and execution order',async()=>{
  let turn=0;const actions=[];
  const result=await runSimpleLoop({input:'자료 조회',execute:async a=>{actions.push(a.tool);return a.tool==='plugin_search'?'service.read: path required':'file contents';},
    chatMessage:async({messages})=>{
      if(turn++===0)return {tool_calls:[{id:'discover-1',function:{name:'service_search',arguments:{query:'service read'}}},{id:'read-1',function:{name:'read',arguments:{path:'note.txt'}}}]};
      const receipts=messages.filter(m=>m.role==='tool');
      assert.deepEqual(receipts.map(m=>m.tool_call_id),['discover-1','read-1']);
      assert.match(receipts[0].content,/service.read/);assert.equal(receipts[1].content,'file contents');
      return {content:'자료를 확인했습니다.'};
    }});
  assert.deepEqual(actions,['plugin_search','read']);assert.equal(result.complete,true);
});

test('a slow local response retries once within its existing budget before any action',async()=>{
  const attempts=[];
  const app=createConversation({model:'gemma4:test',attachment:'참고 자료',execute:()=>assert.fail('read-only'),
    localChat:async (payload,budget,control)=>{
      if(payload.format?.properties?.actionQuote)return Response.json({message:{content:'{"actionQuote":""}'},done_reason:'stop'});
      attempts.push([budget,control.deadline]);
      if(attempts.length===1)throw new DOMException('slow','TimeoutError');
      return Response.json({message:{content:'자료의 핵심은 다음과 같습니다.'},done_reason:'stop'});
    }});
  const result=await app.ask('첨부 자료를 설명해 주세요');
  assert.equal(result.answer,'자료의 핵심은 다음과 같습니다.');
  assert.equal(attempts.length,2);
  assert.ok(attempts[0][0]<=120000 && attempts[1][0]<=attempts[0][0] && attempts[0][1]===attempts[1][1]);
});


const nativeReply=(content,tool_calls=[])=>Response.json({message:{content,tool_calls},done:true,done_reason:'stop'});
const partialCall={id:'partial',function:{name:'write',arguments:{path:'partial.txt',content:'never run'}}};
for(const failure of ['thrown','http','json']){
 test('repeated-token '+failure+' regenerates only the failed native inference with previous receipts',async()=>{
  const calls=[],actions=[];
  const app=createConversation({model:'gemma4:test',settings:{loopMode:'simple',brain:'local',externalFallback:false},
   execute:async a=>{actions.push(a.tool);return 'page code R7C4';},
   localChat:async(p,ms,c)=>{
    calls.push({payload:structuredClone(p),deadline:c.deadline});
    if(calls.length===1)return nativeReply('',[{id:'read-1',function:{name:'browser_read',arguments:{}}}]);
    if(calls.length===2){
     if(failure==='thrown')throw Error('local model: '+JSON.stringify({error:repeatFailure}));
     return Response.json({error:repeatFailure,done:false,message:{content:'partial',tool_calls:[partialCall]}},{status:failure==='http'?500:200});
    }
    return nativeReply('확인 코드는 R7C4입니다.');
   }});
  const r=await app.ask('열려 있는 탭의 확인 코드를 읽어 줘');
  assert.deepEqual(actions,['browser_read']);
  assert.equal(r.complete,true);assert.match(r.answer,/R7C4/);assert.equal(calls.length,3);
  const [failed,retry]=calls.slice(1);
  assert.equal(failed.deadline,retry.deadline);
  assert.notDeepEqual(failed.payload,retry.payload);
  assert.ok(retry.payload.messages.some(m=>m.role==='tool'&&m.tool_call_id==='read-1'&&m.content.includes('R7C4')));
  assert.ok(retry.payload.messages.some(m=>m.role==='user'&&m.content.includes('확인 코드를')));
  assert.doesNotMatch(JSON.stringify(retry.payload),/partial\.txt|prediction aborted/);
 });
}
test('persistent token repetition changes tactics and discards every partial action',async()=>{
 const requests=[];
 const app=createConversation({model:'gemma4:test',settings:{loopMode:'simple',brain:'local',externalFallback:false},
  execute:async()=>assert.fail('partial tool dispatched'),localChat:async p=>{
   requests.push(structuredClone(p));
   if(requests.length>6)throw Error('unbounded inference loop');
   return Response.json({done:false,error:repeatFailure,message:{tool_calls:[partialCall]}});
  }});
 await assert.rejects(app.ask('현재 탭에서 확인 코드를 찾아줘'),e=>/REPEAT/.test(e.code||''));
 assert.ok(requests.length>=3&&requests.length<=6);
 assert.equal(new Set(requests.map(p=>JSON.stringify(p))).size,requests.length);
});
for(const code of ['USER_STOP','PERMISSION','APPROVAL','TASK_DEADLINE','AbortError']){
 test('control signal takes priority over a repeated-token message: '+code,async()=>{
  let count=0;
  const app=createConversation({model:'gemma4:test',settings:{loopMode:'simple',brain:'local',externalFallback:false},
   execute:async()=>assert.fail('cancelled tool executed'),localChat:async()=>{
    count++;throw Object.assign(Error(repeatFailure),code==='AbortError'?{name:code}:{code});
   }});
  const result=await app.ask('자료를 찾고 결과를 확인해줘');
  assert.equal(result.complete,false);
  assert.equal(count,1);
 });
}

test('a fresh id cannot replay the last click after a token repeat error',async()=>{
 const actions=[],calls=[];
 const click=id=>nativeReply('',[{id,function:{name:'browser_click',arguments:{target:'B4'}}}]);
 const app=createConversation({model:'gemma4:test',settings:{loopMode:'simple',brain:'local',externalFallback:false},
  execute:async a=>{actions.push(a.tool);return 'page updated';},
  localChat:async p=>{
   calls.push(p);
   if(calls.length===1)return click('send-once');
   if(calls.length===2)throw Error(repeatFailure);
   if(calls.length===3)return click('new-id');
   if(calls.length===4)return nativeReply('',[{id:'check',function:{name:'browser_read',arguments:{}}}]);
   return nativeReply('페이지 변경을 확인했습니다.');
  }});
 const result=await app.ask('기존 탭의 B4를 한 번 선택하고 결과를 확인해 줘');
 assert.deepEqual(actions,['browser_click','browser_read']);assert.equal(result.complete,true);
});
test('a failed inference cannot expand the advertised tool set',async()=>{
 let turn=0;const actions=[];
 const app=createConversation({model:'gemma4:test',settings:{loopMode:'simple',brain:'local',externalFallback:false},
  execute:async a=>{actions.push(a.tool);return 'page data';},
  localChat:async p=>{
   turn++;
   if(turn===1)throw Error(repeatFailure);
   if(turn===2)return nativeReply('',[{id:'unexpected',function:{name:'invented_action',arguments:{}}}]);
   return nativeReply('확인 결과입니다.');
  }});
 await app.ask('현재 상태만 확인해 줘');
 assert.deepEqual(actions,[]);
});

for(const kind of ['unfinished','duplicate-write']){
 test('recovery rejects '+kind+' and proceeds with a complete answer',async()=>{
  const actions=[];let n=0;
  const write=id=>({id,function:{name:'write',arguments:{path:'example.txt',content:'ok'}}});
  const app=createConversation({model:'gemma4:test',settings:{loopMode:'simple',brain:'local',externalFallback:false},
   execute:async a=>{actions.push(a.tool);return '저장 성공';},
   localChat:async()=>{
    n++;
    if(n===1)return nativeReply('',[write('first')]);
    if(n===2)throw Object.assign(Error('모델 토큰 반복'),{code:'LOCAL_TOKEN_REPEAT_LIMIT'});
    if(n===3)return kind==='unfinished'?Response.json({done:false,message:{tool_calls:[partialCall]}}):nativeReply('',[write('changed')]);
    return nativeReply('저장 결과를 확인했습니다.');
   }});
  const result=await app.ask('example.txt에 ok를 한 번 저장하고 알려줘');
  assert.deepEqual(actions,['write']);assert.equal(result.complete,true);assert.equal(n,4);
 });
}

test('three repeats switch to a structured local decision with the original receipts and no native calls',async()=>{
 const actions=[],attempts=[];
 const app=createConversation({model:'gemma4:test',settings:{loopMode:'simple',brain:'local',externalFallback:false},
  execute:async a=>{actions.push(a.tool);return '화면이 변경됨';},
  localChat:async (p,ms,c)=>{
   attempts.push({p,deadline:c.deadline});
   if(attempts.length===1)return nativeReply('',[{id:'first',function:{name:'browser_click',arguments:{target:'B12'}}}]);
   if(attempts.length<=4)throw Error(repeatFailure);
   if(attempts.length===5){
    assert.ok(!p.tools&&p.format?.properties?.tool_calls);
    assert.equal(p.options.num_predict,1024);
    assert.equal(p.format.properties.tool_calls.maxItems,1);
    assert.deepEqual(p.format.properties.tool_calls.items.properties.name.enum,['browser_read']);
    assert.equal(attempts[1].deadline,c.deadline);
    assert.ok(p.messages.some(m=>m.tool_call_id==='first'&&m.content.includes('화면이 변경됨')));
    return nativeReply(JSON.stringify({content:'',tool_calls:[{name:'browser_read',arguments_json:'{}'}]}));
   }
   return nativeReply('화면 변경을 확인했습니다.');
  }});
 const r=await app.ask('기존 탭에서 B12를 선택한 뒤 결과를 확인해 줘');
 assert.equal(r.complete,true);assert.deepEqual(actions,['browser_click','browser_read']);
});
test('structured recovery cannot smuggle in native calls alongside JSON',async()=>{
 let n=0;
 const app=createConversation({model:'gemma4:test',settings:{loopMode:'simple',brain:'local',externalFallback:false},
  execute:async()=>assert.fail('no call may be executed'),localChat:async()=>{
   if(++n<=3)throw Error(repeatFailure);
   return nativeReply('{"content":"done","tool_calls":[]}',[partialCall]);
  }});
 await assert.rejects(app.ask('현재 탭의 공지를 확인해 줘'),e=>e.code==='LOCAL_TOKEN_REPEAT_LIMIT');
 assert.equal(n,4);
});


test('autonomous browser enable survives repeated aborts and narrows to one observation',async()=>{
 const requests=[],actions=[];
 const app=createConversation({model:'gemma4:test',settings:{loopMode:'autonomous',brain:'local',noSpec:true,externalFallback:false,pluginsDisabled:true,scriptApps:[]},
  context:{connectedServices:[]},
  execute:async a=>{if(a.tool==='installed_apps')return '';actions.push(a.tool);return '확인 코드 R7C4';},
  localChat:async p=>{
   if(p.format?.properties?.items)return nativeReply(JSON.stringify({items:['코드 확인'],goal:'현재 탭에서 읽기',changes:false,steps:[]}));
   if(p.format?.properties?.done)return nativeReply(JSON.stringify({understood:'코드',done:actions.length===1,evidence:'R7C4',missing:''}));
   requests.push(p);
   if(requests.length===1)return nativeReply('',[{id:'on',function:{name:'enable_tools',arguments:{category:'browser'}}}]);
   if(requests.length===2)throw Error(repeatFailure);
   if(requests.length===3)return Response.json({error:{message:repeatFailure},message:{tool_calls:[partialCall]}});
   if(requests.length===4)return nativeReply('',[{id:'ok',function:{name:'browser_read',arguments:{}}}]);
   return nativeReply('확인 코드 R7C4');
  }});
 const r=await app.ask('기존 작업 탭에서 공지 사항의 확인 코드를 읽어 줘');
 assert.deepEqual(requests[3].tools.map(t=>t.function.name),['browser_read']);
 assert.ok(requests[3].messages.some(m=>m.role==='tool'&&m.tool_call_id==='on'));
 assert.equal(r.complete,true);assert.deepEqual(actions,['browser_read']);assert.match(r.answer,/R7C4/);
});
test('recovery cannot execute a tool with missing required arguments',async()=>{
 const actions=[];let n=0;
 const app=createConversation({model:'gemma4:test',settings:{loopMode:'simple',brain:'local',externalFallback:false},
  execute:async a=>{actions.push(a.tool);return 'unexpected';},
  localChat:async()=>{
   if(++n===1)throw Error(repeatFailure);
   if(n===2)return nativeReply('',[{id:'partial',function:{name:'write',arguments:{path:'sample.txt'}}}]);
   return nativeReply('추가로 확인할 내용이 있습니다.');
  }});
 await app.ask('작업에 필요한 정보를 확인해 줘');
 assert.deepEqual(actions,[]);
});

test('recovery trims only older long receipts, preserving both ids and the latest result',async()=>{
 const requests=[],actions=[];
 const app=createConversation({model:'gemma4:test',settings:{loopMode:'simple',brain:'local',externalFallback:false},
  execute:async a=>{actions.push(a.tool);return actions.length===1?'자료 시작 '+'a'.repeat(2700)+' 자료 끝':'최종 결과 '+'b'.repeat(2500)+' 확인 코드 R7C4';},
  localChat:async p=>{
   requests.push(structuredClone(p));
   if(requests.length<=2)return browserReply(browserCall('read-'+requests.length,'read',{path:'part'+requests.length+'.txt'}));
   if(requests.length===3)throw Error(repeatFailure);
   return nativeReply('확인 코드 R7C4');
  }});
 await app.ask('두 문서에서 확인 코드를 찾아줘');
 const receipts=req=>req.messages.filter(m=>m.role==='tool');
 const first=receipts(requests[2]),retry=receipts(requests[3]);
 assert.deepEqual(actions,['read','read']);
 assert.deepEqual(retry.map(m=>m.tool_call_id),['read-1','read-2']);
 assert.ok(retry[0].content.length<first[0].content.length);
 assert.match(retry[0].content,/자료 시작[\s\S]+자료 끝/);
 assert.deepEqual(retry[1],first[1]);
});

test('never carry a premature answer from a recovery tool request into the final decision',async()=>{
 const seen=[];
 const premature='가짜 확인 코드 X11111';
 const fixture=browserInferenceFixture((p,last)=>{
  seen.push(p);
  if(last==='observed')return reportBrowserResult();
  if(seen.length<=2)throw Error(repeatFailure);
  return nativeReply(premature,[browserCall('observed','browser_read')]);
 });
 const result=await fixture.ask();
 assert.deepEqual(fixture.actions.map(a=>a[0]),['browser_read']);
 assert.ok(!JSON.stringify(seen.at(-1).messages).includes('X11111'));
 assert.match(result.answer,/테스트 항목/);
});
test('a narrowed recovery cannot report success without observing the page',async()=>{
 let n=0;
 const fixture=browserInferenceFixture(()=>{
  if(++n<=2)throw Error(repeatFailure);
  return nativeReply('모두 확인했습니다.');
 });
 await assert.rejects(fixture.ask(),{code:'LOCAL_TOKEN_REPEAT_LIMIT'});
 assert.deepEqual(fixture.actions,[]);
});

test('a changing timer alone cannot make the same recovered click safe',async()=>{
 let n=0;const actions=[];
 const app=createConversation({model:'gemma4:test',
  settings:{loopMode:'autonomous',subagent:true,scriptApps:[],externalFallback:false,toolAllow:['enable_tools','browser_read','browser_click']},
  context:{appRoot:'tests',ledgerDir:'',connectedServices:[]},
  execute:async action=>{
   actions.push(action.tool);
   return '페이지: 테스트\n주소: https://example.invalid/\nB1 [button] 선택\n본문 일부:\n경과 '+actions.length+'초';
  },
  localChat:async p=>{
   if(p.format)return nativeReply('{}');
   n++;
   if(n===1)return browserReply(browserCall('on','enable_tools',{category:'browser'}));
   if(n===2)return browserReply(browserCall('selected','browser_click',{target:'B1'}));
   if(n===3)throw Error(repeatFailure);
   if(n===4)return browserReply(browserCall('check','browser_read'));
   if(n===5)return browserReply(browserCall('new','browser_click',{target:'B01'}));
   return reportBrowserResult();
  }});
 await app.ask('기존 탭에서 첫 항목을 한 번 선택하고 결과를 확인해 줘');
 assert.deepEqual(actions,['browser_click','browser_read']);
});

test('a new navigation ends the duplicate guard for the earlier page',async()=>{
 let n=0;
 const fixture=browserInferenceFixture((_p,last)=>{
  if(last==='enabled')return browserReply(browserCall('clicked','browser_click',{target:'B1'}));
  if(last==='clicked'){
   if(++n===1)throw Error(repeatFailure);
   return browserReply(browserCall('observed','browser_read'));
  }
  if(last==='observed')return browserReply(browserCall('next','browser_click',{target:'B2'}));
  if(last==='next')return browserReply(browserCall('second','browser_click',{target:'B1'}));
  return reportBrowserResult();
 },undefined,undefined,action=>'페이지: 테스트\n주소: https://example.invalid/\nB1 [button] 선택\nB2 [button] 다음 항목\n본문 일부:\n'+(action.text==='B2'?'두 번째 항목':'첫 번째 항목'));
 await fixture.ask();
 assert.deepEqual(fixture.actions.map(a=>a[1]),['B1','','B2','B1']);
});

const cutOffAction=()=>Response.json({done:true,done_reason:'length',
 message:{content:'확인하지 않은 결과',tool_calls:[browserCall('broken','browser_click',{target:'B1'})]}});
const decision=(name,args={})=>nativeReply(JSON.stringify({content:'',tool_calls:[{name,arguments_json:JSON.stringify(args)}]}));

for(const applied of [true,false]){
 test('truncation after an add checks the current cart before taking any further action, applied='+applied,async()=>{
  const seen=[],actions=[];
  const app=createConversation({model:'gemma4:test',settings:{loopMode:'simple',brain:'local',externalFallback:false},
   execute:async a=>{actions.push(a.tool);return a.tool==='browser_read'?(applied?'상품 세 개 각 1개':'상품 두 개만 있음'):'처리 확인 중';},
   localChat:async (p,ms,c)=>{
    seen.push({p,deadline:c.deadline});
    if(seen.length===1)return browserReply(browserCall('add','browser_click',{target:'B1'}));
    if(seen.length===2)return cutOffAction();
    if(seen.length===3){
     assert.ok(!p.tools);
     const calls=p.format.properties.tool_calls;
     assert.equal(calls.maxItems,1);assert.equal(calls.minItems,1);
     assert.deepEqual(calls.items.properties.name.enum,['browser_read']);
     assert.equal(seen[1].deadline,c.deadline);
     assert.ok(p.messages.some(m=>m.tool_call_id==='add'&&m.content.includes('처리 확인 중')));
     assert.ok(!JSON.stringify(p.messages).includes('확인하지 않은 결과'));
     return decision('browser_read');
    }
    assert.ok(p.messages.some(m=>m.tool_name==='browser_read'&&m.content.includes(applied?'세 개':'두 개')));
    return nativeReply(applied?'세 상품이 각 한 개 있습니다.':'두 상품만 있습니다. 추가하지 않았습니다.');
   }});
  const result=await app.ask('장바구니에 상품 한 개만 담고 전체 수량을 확인해 줘');
  assert.match(result.answer,applied?/세 상품/:/두 상품/);
  assert.deepEqual(actions,['browser_click','browser_read']);
 });
}
test('a truncated decision after looking uses the existing observation and can continue with one valid call',async()=>{
 const actions=[];let n=0;
 const app=createConversation({model:'gemma4:test',settings:{loopMode:'simple',brain:'local',externalFallback:false},
  execute:async a=>{actions.push(a.tool);return a.tool==='look'?'메시지에 세 상품이 표시됨':'장바구니 세 개';},
  localChat:async p=>{
   if(++n===1)return browserReply(browserCall('screen','look'));
   if(n===2)return cutOffAction();
   if(n===3){
    assert.ok(!p.tools&&p.format.properties.tool_calls.maxItems===1);
    assert.ok(p.messages.some(m=>m.tool_call_id==='screen'&&m.content.includes('세 상품')));
    return decision('browser_read');
   }
   return nativeReply('세 상품을 확인했습니다.');
  }});
 const r=await app.ask('화면에서 세 상품을 확인하고 장바구니와 비교해 줘');
 assert.equal(r.complete,true);assert.deepEqual(actions,['look','browser_read']);assert.equal(n,4);
});
for(const fault of ['length','replay','unfinished']){
 test('one recovery only, no repeated cart mutation when the new decision fails: '+fault,async()=>{
  const actions=[];let n=0;
  const app=createConversation({model:'gemma4:test',settings:{loopMode:'simple',brain:'local',externalFallback:false},
   execute:async a=>{actions.push(a.tool);return '처리 확인 중';},
   localChat:async()=>{
    if(++n===1)return browserReply(browserCall('add','browser_click',{target:'B1'}));
    if(n===2)return fault==='unfinished'?Response.json({done:false,message:{content:'미완료'}}):cutOffAction();
    return fault==='replay'?decision('browser_click',{target:'B1'}):cutOffAction();
   }});
  await assert.rejects(app.ask('장바구니 수량을 확인해 줘'),e=>e.code==='OUTPUT_TRUNCATED');
  assert.equal(n,3);assert.deepEqual(actions,['browser_click']);
 });
}

test('autonomous recovery reads the cart and blocks another click on the same control after renumbering',async()=>{
 const actions=[];let n=0;
 const page='페이지: 장바구니\n주소: https://example.invalid/cart\n\n누를 수 있는 요소 (text에 B번호):\n';
 const app=createConversation({model:'gemma4:test',
  settings:{loopMode:'autonomous',subagent:true,scriptApps:[],externalFallback:false,toolAllow:['enable_tools','browser_read','browser_click']},
  context:{appRoot:'tests',ledgerDir:'',connectedServices:[]},
  execute:async a=>{
   actions.push(a.tool);
   return page+(a.tool==='browser_read'?'B2':'B1')+' [button] 담기\n본문 일부:\n연필 2B 1개';
  },
  localChat:async p=>{
   if(p.format&&!p.format.properties.tool_calls)return nativeReply('{}');
   if(++n===1)return browserReply(browserCall('enabled','enable_tools',{category:'browser'}));
   if(n===2)return browserReply(browserCall('added','browser_click',{target:'B1'}));
   if(n===3)return cutOffAction();
   if(n===4){
    assert.deepEqual(p.format.properties.tool_calls.items.properties.name.enum,['browser_read']);
    return decision('browser_read');
   }
   if(n===5){
    assert.match(p.messages.at(-1).content,/규격.*수량/);
    return browserReply(browserCall('dup','browser_click',{target:'B2'}));
   }
   return nativeReply('장바구니에 연필 2B 1개가 있습니다.');
  }});
 await app.ask('장바구니에 연필 2B 한 개를 넣고 결과를 확인해 줘');
 assert.ok(n>=6);assert.deepEqual(actions,['browser_click','browser_read']);
});
test('a cut-off UI decision cannot broaden the allowed tool list to observe the result',async()=>{
 let n=0;
 const fixture=browserInferenceFixture((p,last)=>{
  if(last==='enabled')return browserReply(browserCall('clicked','browser_click',{target:'B1'}));
  n++;return cutOffAction();
 },undefined,['enable_tools','browser_click']);
 await assert.rejects(fixture.ask(),e=>e.readUnavailable&&e.code==='OUTPUT_TRUNCATED');
 assert.equal(n,1);assert.deepEqual(fixture.actions,[['browser_click','B1']]);
});

test('truncation after a late step report can only request a new observation, never a new click',async()=>{
 const actions=[];let n=0;
 const app=createConversation({model:'gemma4:test',
  settings:{loopMode:'autonomous',subagent:true,scriptApps:[],externalFallback:false,toolAllow:['enable_tools','plan','step_done','browser_open','browser_read','browser_click']},
  context:{appRoot:'tests',ledgerDir:'',connectedServices:[]},
  execute:async a=>{actions.push(a.tool);return '페이지: 장바구니\n주소: https://example.invalid/cart\n본문 일부:\n상품 한 개';},
  localChat:async p=>{
   if(p.format&&!p.format.properties.tool_calls)return nativeReply('{}');
   if(++n===1)return browserReply(browserCall('enabled','enable_tools',{category:'browser'}));
   if(n===2)return browserReply(browserCall('plan','plan',{steps:[{title:'페이지 열기',done_when:'페이지 표시'},{title:'상품 확인',done_when:'상품 표시'}]}));
   if(n===3)return browserReply(browserCall('open','browser_open',{url:'https://example.invalid/cart'}));
   if(n===4)return browserReply(browserCall('done','step_done',{step:1,evidence:'페이지 표시'}));
   if(n===5){
    assert.equal(p.messages.findLast(m=>m.role==='tool')?.tool_name,'step_done');
    return cutOffAction();
   }
   if(n===6){
    assert.deepEqual(p.format?.properties?.tool_calls?.items?.properties?.name?.enum,['browser_read']);
    return decision('browser_read');
   }
   return nativeReply('장바구니에 상품 한 개를 확인했습니다.');
  }});
 await app.ask('웹에서 장바구니를 열고 상품을 확인해 줘');
 assert.ok(n>=7);assert.deepEqual(actions,['browser_open','browser_read']);
});
