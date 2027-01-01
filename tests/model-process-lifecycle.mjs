import test from 'node:test';
import assert from 'node:assert/strict';
import {execModelProcess,stopModelProcess,stopModelProcessSync,watchModelProcess} from '../model-process-lifecycle.mjs';
test('a completed launcher returns before a background process releases inherited pipes',async()=>{
 const code="const child=require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>{},4500)'],{stdio:['ignore','inherit','inherit'],windowsHide:true});child.unref();console.log('ready')";
 const result=await execModelProcess(process.execPath,['-e',code],{redirectedLaunch:true,timeout:3200});
 assert.equal(result.stdout.trim(),'ready');
 await assert.rejects(execModelProcess(process.execPath,['-e','process.exit(7)'],{redirectedLaunch:true}),{code:7});
});
test('an individual model timeout is recoverable while the task still has time',async()=>{
 const error=await new Promise(resolve=>watchModelProcess({kill(){}},{deadline:Date.now()+10000},5,resolve));
 assert.equal(error.code,'MODEL_RESPONSE_TIMEOUT');
});
test('the actual task deadline remains a terminal stop',async()=>{
 const error=await new Promise(resolve=>watchModelProcess({kill(){}},{deadline:Date.now()+5},10000,resolve));
 assert.equal(error.code,'TASK_DEADLINE');
});
test('Windows termination targets the controlled process tree before direct fallback',async()=>{
 const calls=[];const child={pid:12345,kill(){calls.push('parent');}};
 await stopModelProcess(child,{platform:'win32',run:(exe,args,options,done)=>{calls.push({exe,args,options});done(null);}});
 assert.deepEqual(calls[0].args,['/T','/F','/PID','12345']);assert.equal(calls[0].options.windowsHide,true);assert.equal(calls.length,1);
 await stopModelProcess(child,{platform:'win32',run:(_exe,_args,_options,done)=>{calls.push('tree failed');done(Error('not found'));}});
 assert.deepEqual(calls.slice(-2),['tree failed','parent']);
});
test('cancellation settles only after terminating the owned child',async()=>{
 const controller=new AbortController();let killed=false;const child={kill(){killed=true;}};
 const result=new Promise(resolve=>watchModelProcess(child,{signal:controller.signal},1000,e=>{assert.equal(killed,true);resolve(e);}));
 controller.abort(Error('cancel fixture'));assert.match((await result).message,/cancel fixture/);
});
test('exit cleanup uses a bounded synchronous Windows tree stop',()=>{
 let stopped=false;stopModelProcessSync({pid:12345},{platform:'win32',run:(exe,args,options)=>{assert.equal(exe,'taskkill.exe');assert.deepEqual(args,['/T','/F','/PID','12345']);assert.equal(options.windowsHide,true);assert.equal(options.timeout,2000);stopped=true;}});assert.equal(stopped,true);
});

test('room replies use no model timer and still accept a manual stop',async()=>{
 const {cliRoomReply}=await import('../cli-room.mjs');
 for(const name of ['ChatGPT','Claude','Gemini']){
  const controller=new AbortController();
  const registry=new Map([[name,async()=>({complete:async (_m,_fmt,control)=>{
   assert.equal(control.deadline,undefined);
   assert.equal(control.responseTimeoutMs,Infinity);
   assert.equal(control.signal,controller.signal);
   let stopped=false;
   const canceled=new Promise(resolve=>watchModelProcess({kill(){stopped=true;}},control,control.responseTimeoutMs,resolve));
   await new Promise(resolve=>setTimeout(resolve,20));
   assert.equal(stopped,false);
   const reason=Error('manual stop');controller.abort(reason);
   assert.equal(await canceled,reason);assert.equal(stopped,true);
   return 'done';
  }})]]);
  // A late reply must not replace a manual cancellation in a parallel room.
  await assert.rejects(cliRoomReply({name,prompt:'test',signal:controller.signal},registry),error=>controller.signal.aborted&&error===controller.signal.reason);
 }
});
test('시간 한도로 끊어도 그때까지 받은 출력은 오류에 담긴다(찾기 명령의 중간 결과)',async()=>{
  await assert.rejects(execModelProcess(process.execPath,['-e','console.log("찾은 파일 1");console.error("경고");setInterval(()=>{},1000)'],{timeout:900}),error=>error.code==='MODEL_RESPONSE_TIMEOUT'&&error.stdout==='찾은 파일 1\n'&&error.stderr==='경고\n');
});
