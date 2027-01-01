import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import fs from 'node:fs/promises';
import {readFileSync,existsSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
import {acpComplete,projectSearch,roomToolAllowed} from '../gemini-acp.mjs';
import {cliRoomReply} from '../cli-room.mjs';
import {randomUUID} from 'node:crypto';
import {sessionComplete,utilityComplete} from '../gemini-session.mjs';

test('projectSearch allows shell script searches and rejects configuration file searches',async t=>{
  const tempDir=await fs.mkdtemp(path.join(os.tmpdir(),'gemini-project-search-'));
  t.after(()=>fs.rm(tempDir,{recursive:true,force:true}));
  const workspace=await fs.realpath(tempDir);
  const cases=[
    {pattern:'*.sh',file:'fixture.sh',allowed:true},
    {pattern:'*.cmd',file:'fixture.cmd',allowed:true},
    {pattern:'*.bat',file:'fixture.bat',allowed:true},
    {pattern:'*.json',file:'fixture.json',allowed:false},
    {pattern:'*.yml',file:'fixture.yml',allowed:false},
    {pattern:'.env',file:'.env',allowed:false},
  ];

  for(const {file} of cases){
    await fs.writeFile(path.join(workspace,file),'fixture');
  }

  for(const {pattern,allowed} of cases){
    const result=await projectSearch({
      kind:'execute',
      name:'run_command',
      rawInput:{
        Cwd:workspace,
        CommandLine:`Select-String -Path '${pattern}' -Pattern 'fixture'`,
      },
    },workspace);
    assert.equal(result,allowed,`projectSearch decision for ${pattern}`);
  }
});

function fixture({image=true,stopReason='end_turn',requestTool=false,initialize=true,modelOptions,tool,permission,
  chunks=['{"answer":"both images received"}']}={}){
  const requests=[],responses=[];let child,workspace,agent;
  let configOptions=modelOptions?[modelOptions].flat():[];
  const spawnProcess=(exe,args,options)=>{
    workspace=options.cwd;agent=readFileSync(path.join(workspace,'.agents','agents','local-gemma-vision.md'),'utf8');
    assert.equal(args[0],'acp');assert.ok(args.includes('--agent'));assert.ok(args.includes('local-gemma-vision'));
    child=new EventEmitter();Object.assign(child,{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),kill(){this.killed=true;}});
    const emit=message=>queueMicrotask(()=>child.stdout.write(JSON.stringify({jsonrpc:'2.0',...message})+'\n'));
    child.stdin.on('data',data=>{
      for(const line of String(data).trim().split('\n')){
        const message=JSON.parse(line);
        if(!message.method){responses.push(message);continue;}
        requests.push(message);
        if(message.method==='initialize'&&initialize)emit({id:message.id,result:{protocolVersion:1,agentCapabilities:{promptCapabilities:{image}}}});
        if(message.method==='session/new')emit({id:message.id,result:{sessionId:'synthetic-session',...(modelOptions?{configOptions}:{})}});
        if(message.method==='session/set_config_option'){
          configOptions=configOptions.map(o=>o.id===message.params.configId?{...o,currentValue:message.params.value}:o);
          emit({id:message.id,result:{configOptions}});
        }
        if(message.method==='session/prompt'){
          if(requestTool){emit({id:99,method:'session/request_permission',params:{sessionId:'synthetic-session',options:[]}});continue;}
          const update=value=>emit({method:'session/update',params:{sessionId:'synthetic-session',update:value}});
          if(tool)update({sessionUpdate:tool,toolCallId:'test-read',kind:'read',name:'read_file'});
          if(permission)emit({id:98,method:'session/request_permission',params:{sessionId:'synthetic-session',toolCall:permission,
            options:[{kind:'allow_once',optionId:'allow'},{kind:'reject_once',optionId:'deny'}]}});
          for(const text of chunks)update({sessionUpdate:'agent_message_chunk',content:{type:'text',text}});
          emit({id:message.id,result:{stopReason}});
        }
      }
    });return child;
  };
  return {spawnProcess,requests,responses,get child(){return child;},get workspace(){return workspace;},get agent(){return agent;}};
}
async function tempProject(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'gemini-acp-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true,maxRetries:5}));
  return fs.realpath(dir);
}
const roomPrompt=[{role:'user',content:'작업 확인'}];
test('isolated Gemini registers only canonical tools, with read-only policy taking priority',async t=>{
  const root=await tempProject(t);
  const file=path.join(root,'sample.mjs');
  await fs.writeFile(file,'original');
  for(const readOnly of [true,false]){
    const cli=fixture();
    const policy={readOnly,isolated:true,autoListProject:true};
    await acpComplete(roomPrompt,null,{exe:'fixture',spawnProcess:cli.spawnProcess,roomWorkspace:root,roomPolicy:policy});
    assert.equal(cli.agent.match(/^tools: (.+)$/m)[1],readOnly?'[read_file]':'[read_file, edit_file, write_file]');
    assert.match(cli.agent,/commandExecutionPolicy: "off"/);
    if(readOnly){
      assert.notEqual(cli.workspace,root);
      assert.match(cli.agent,/Read only/);
      assert.doesNotMatch(cli.agent,/Read and edit/);
      assert.equal(existsSync(path.join(root,'.agents')),false);
    }else assert.equal(cli.workspace,root);
    for(const name of ['edit_file','write_file','replace_file_content','multi_replace_file_content','write_to_file']){
      const call={kind:'edit',name,rawInput:{Path:file},locations:[{path:file}]};
      assert.equal(await roomToolAllowed(call,root,policy),!readOnly&&['edit_file','write_file'].includes(name),name);
    }
    assert.equal(await roomToolAllowed({name:'run_command',kind:'execute',rawInput:{CommandLine:'Get-ChildItem .'}},root,policy),false);
  }
});

test('Gemini quota warning stops a room turn before delivery or JSON retry',async t=>{
  const root=await tempProject(t);
  for(const format of [null,schema]){
    const cli=fixture({chunks:[' ⚠️ Individual quota reached. Please upgrade your subscription ',
      'to increase your limits. Resets in 2h8m54s.\n']});
    const start=Date.now();
    await assert.rejects(acpComplete(roomPrompt,format,{exe:'fixture',spawnProcess:cli.spawnProcess,
      roomWorkspace:root,roomPolicy:{readOnly:true}}),e=>e.code==='CLI_LIMIT'&&
      e.resetAt>=start+7734000&&e.resetAt<=Date.now()+7734000);
    assert.equal(cli.requests.filter(r=>r.method==='session/prompt').length,1);
  }
});
test('descriptions and quoted Gemini quota warnings remain ordinary answers',async()=>{
  const warning='⚠ Individual quota reached. Resets in 5m.';
  for(const text of ['기록: '+warning,warning+' 라는 오류입니다.',JSON.stringify(warning),'Individual quota reached. Resets in 5m.']){
    const cli=fixture({chunks:[text]});
    assert.equal(await acpComplete(roomPrompt,null,{exe:'fixture',spawnProcess:cli.spawnProcess}),text);
  }
});
test('executor startup errors in answer chunks fail before text delivery or JSON retry',async t=>{
  const root=await tempProject(t);
  for(const prefix of ['','  ⚠ ','\n⚠️ ']){
    const cli=fixture({chunks:[prefix+'failed to construct ','executor: tool name conflict']});
    await assert.rejects(acpComplete(roomPrompt,prefix?null:schema,{exe:'fixture',spawnProcess:cli.spawnProcess,
      roomWorkspace:root,roomPolicy:{readOnly:false,isolated:true}}),
      {code:'ACP_EXECUTOR_FAILED',message:/tool name conflict/});
    assert.equal(cli.requests.filter(r=>r.method==='session/prompt').length,1);
  }
});
test('quoted executor diagnostics and replies after real tool events remain answers',async t=>{
  const root=await tempProject(t);
  const error='failed to construct executor: tool name conflict';
  for(const [text,tool] of [['기록에 '+error+'가 있습니다.'],['"'+error+'"'],[error,'tool_call'],[error,'tool_call_update']]){
    const cli=fixture({chunks:[text],tool});
    assert.equal(await acpComplete(roomPrompt,null,{exe:'fixture',spawnProcess:cli.spawnProcess,
      roomWorkspace:root,roomPolicy:{readOnly:true,isolated:true}}),text);
  }
});
test('denied edits report raw and alternate argument names without paths, commands or values',async t=>{
  const root=await tempProject(t),logs=[];
  const permission={kind:'edit',name:'edit_file',rawInput:{Path:path.join(root,'PRIVATE_FILE.mjs'),
    CommandLine:'PRIVATE_COMMAND',ReplacementContent:'PRIVATE_TEXT'},args:{OtherKey:'PRIVATE_OTHER'}};
  const cli=fixture({permission});
  await acpComplete(roomPrompt,null,{exe:'fixture',spawnProcess:cli.spawnProcess,roomWorkspace:root,
    roomPolicy:{readOnly:false,isolated:true,report:detail=>logs.push(detail)}});
  assert.equal(logs.length,1);
  for(const key of ['Path','CommandLine','ReplacementContent','OtherKey'])assert.ok(logs[0].includes(key));
  assert.doesNotMatch(logs[0],/PRIVATE_|path=|command=/);
  assert.equal(cli.responses[0].result.outcome.optionId,'deny');
});
test('Gemini work prompt lists only copied relative paths and keeps requested names when shortened',async t=>{
  const root=await tempProject(t);
  const dir=path.resolve('대화기록','첨부',randomUUID(),randomUUID().replaceAll('-',''));
  await fs.mkdir(dir,{recursive:true});
  t.after(()=>fs.rm(path.dirname(dir),{recursive:true,force:true}));
  const packet=path.join(dir,'회의요청.md');
  await fs.writeFile(packet,'# 이번 요청\n\n'+JSON.stringify({userRequest:'수정대상.mjs 고쳐줘'}));
  await fs.mkdir(path.join(root,'src'));
  await fs.writeFile(path.join(root,'src','수정대상.mjs'),'// PRIVATE_BODY');
  await fs.writeFile(path.join(root,'main.js'),'// PRIVATE_BODY');
  await fs.writeFile(path.join(root,'.hidden.js'),'// excluded');
  const payload={name:'Gemini',prompt:'go',roomStage:'work',roomWrite:true,photos:[packet],roomProject:root,roomPacket:true,structured:true};
  for(const large of [false,true]){
    if(large){
      // 괄호·쉼표까지 합쳐 8,001자가 되는 경우를 만듭니다.
      const paths=['main.js','src/수정대상.mjs'];
      for(let i=0;i<80;i++){
        const name='a'.repeat(90)+i+'.js';
        paths.push(name);
        await fs.writeFile(path.join(root,name),'// example');
      }
      const last='z'.repeat(8001-JSON.stringify(paths).length-6)+'.js';
      assert.equal(JSON.stringify([...paths,last]).length,8001);
      await fs.writeFile(path.join(root,last),'// example');
    }
    let seen=false;
    const registry=new Map([['Gemini',async()=>({complete:async([m],_,opts)=>{
      seen=true;
      assert.equal(opts.roomPolicy.isolated,true);
      const match=m.content.match(/\[사본 파일 목록\]([^\n]*)\n(\[[^\n]*\])/);
      assert.ok(match);
      const files=JSON.parse(match[2]);
      assert.ok(files.includes('src/수정대상.mjs'));
      assert.ok(match[2].length<=8000);
      assert.ok(!match[2].includes(root));
      assert.doesNotMatch(m.content,/PRIVATE_BODY|\.hidden\.js/);
      if(large)assert.ok(match[1].includes('1개 생략'));
      else assert.deepEqual(files.sort(),['main.js','src/수정대상.mjs']);
      return '확인';
    }})]]);
    await cliRoomReply(payload,registry);
    assert.ok(seen);
  }
});

const schema={type:'object',properties:{answer:{type:'string'}},required:['answer']};
const images=['iVBORw0KGgo=','/9j/fixture','UklGRfixture'];
const messages=[{role:'user',content:'reference pair',keep:true,images:images.slice(0,2)},{role:'user',content:'current screen',images:images.slice(2)}];

test('ACP sends real image content blocks in order using a disposable tool-free agent',async()=>{
  const cli=fixture();
  const reply=await acpComplete(messages,schema,{exe:'fixture',spawnProcess:cli.spawnProcess});
  assert.equal(JSON.parse(reply).answer,'both images received');
  const prompt=cli.requests.find(r=>r.method==='session/prompt').params.prompt;
  assert.deepEqual(prompt.filter(p=>p.type==='image').map(p=>p.data),images);
  assert.deepEqual(prompt.filter(p=>p.type==='image').map(p=>p.mimeType),['image/png','image/jpeg','image/webp']);
  assert.ok(prompt.findIndex(p=>p.text?.includes('reference pair'))<prompt.findIndex(p=>p.data===images[0]));
  assert.ok(prompt.findIndex(p=>p.data===images[1])<prompt.findIndex(p=>p.text?.includes('current screen')));
  assert.match(cli.agent,/tools: \[\]/);assert.match(cli.agent,/commandExecutionPolicy: "off"/);assert.match(cli.agent,/mcpServers: \[\]/);
  assert.deepEqual(cli.requests[0].params.clientCapabilities,{fs:{readTextFile:false,writeTextFile:false},terminal:false});
  assert.equal(cli.child.killed,true);assert.equal(existsSync(cli.workspace),false);
});
test('missing ACP image capability fails explicitly before creating a session or prompting',async()=>{
  const cli=fixture({image:false});
  await assert.rejects(acpComplete(messages,schema,{exe:'fixture',spawnProcess:cli.spawnProcess}),e=>e.code==='VISION_UNSUPPORTED');
  assert.deepEqual(cli.requests.map(r=>r.method),['initialize']);assert.equal(cli.child.killed,true);
});
test('ACP room reader sends the selected pin image or reports unsupported before prompting',async()=>{
  const url='https://www.pinterest.com/pin/101/';
  const message={role:'user',content:'Public pin '+url,images:[images[0]]};
  const workspace=process.cwd();
  for(const image of [true,false]){
    const cli=fixture({image});
    const reply=acpComplete([message],null,{exe:'fixture',spawnProcess:cli.spawnProcess,
      roomWorkspace:workspace,roomPolicy:{readOnly:true}});
    if(!image){
      await assert.rejects(reply,{code:'VISION_UNSUPPORTED',beforeSend:true});
      assert.deepEqual(cli.requests.map(r=>r.method),['initialize']);
      continue;
    }
    await reply;
    const {prompt}=cli.requests.find(r=>r.method==='session/prompt').params;
    assert.match(prompt[0].text,/https:\/\/www\.pinterest\.com\/pin\/101\//);
    assert.deepEqual(prompt.filter(block=>block.type==='image'),
      [{type:'image',data:images[0],mimeType:'image/png'}]);
  }
});
test('ACP refuses an external permission request and stops the child',async()=>{
  const cli=fixture({requestTool:true});
  await assert.rejects(acpComplete(messages,schema,{exe:'fixture',spawnProcess:cli.spawnProcess}),e=>e.code==='EXTERNAL_TOOL_REQUEST');
  assert.equal(cli.responses[0].result.outcome.outcome,'cancelled');assert.equal(cli.child.killed,true);
});
test('ACP incomplete response is never delivered as a complete JSON answer',async()=>{
  const cli=fixture({stopReason:'max_tokens'});
  await assert.rejects(acpComplete(messages,schema,{exe:'fixture',spawnProcess:cli.spawnProcess}),e=>e.code==='OUTPUT_TRUNCATED');
  assert.equal(cli.child.killed,true);
});
test('ACP cancellation stops initialization and cleans the disposable workspace',async()=>{
  const cli=fixture({initialize:false}),controller=new AbortController();
  const pending=acpComplete(messages,schema,{exe:'fixture',spawnProcess:(...args)=>{const child=cli.spawnProcess(...args);queueMicrotask(()=>controller.abort(Error('cancelled by caller')));return child;},signal:controller.signal});
  await assert.rejects(pending,/cancelled by caller/);assert.equal(cli.child.killed,true);assert.equal(existsSync(cli.workspace),false);
});
test('configured ACP model is selected from advertised config options before any prompt',async()=>{
  const cli=fixture({modelOptions:{id:'session-model',category:'model',type:'select',currentValue:'default',options:[{value:'fixture-model',name:'Fixture model'}]}});
  await acpComplete(messages,schema,{exe:'fixture',model:'fixture-model',spawnProcess:cli.spawnProcess,deadline:Date.now()+2000});
  const selection=cli.requests.find(r=>r.method==='session/set_config_option');
  assert.equal(selection.params.configId,'session-model');assert.equal(selection.params.value,'fixture-model');
  assert.ok(cli.requests.indexOf(selection)<cli.requests.findIndex(r=>r.method==='session/prompt'));
});
test('split ACP settings apply the model and low effort before a single prompt',async()=>{
  const cli=fixture({modelOptions:[
    {id:'model',currentValue:'other',options:[{value:'gemini-helium'}]},
    {id:'thought_level',currentValue:'high',options:[{value:'low'},{value:'high'}]}
  ]});
  await acpComplete(messages,schema,{exe:'fixture',model:'gemini-helium-low',spawnProcess:cli.spawnProcess});
  assert.deepEqual(cli.requests.slice(2).map(r=>[r.method,r.params.value]),[
    ['session/set_config_option','gemini-helium'],['session/set_config_option','low'],['session/prompt',undefined]
  ]);
});
test('missing effort is rejected before sending a prompt',async()=>{
  const cli=fixture({modelOptions:{id:'model',currentValue:'gemini-helium',options:[{value:'gemini-helium'}]}});
  await assert.rejects(acpComplete(messages,schema,{exe:'fixture',model:'gemini-helium-low',spawnProcess:cli.spawnProcess}),{code:'MODEL_UNAVAILABLE'});
  assert.ok(!cli.requests.some(r=>r.method==='session/prompt'));
});
test('unavailable configured ACP model is not silently replaced with server default',async()=>{
  const cli=fixture();
  await assert.rejects(acpComplete(messages,schema,{exe:'fixture',model:'missing-model',spawnProcess:cli.spawnProcess,deadline:Date.now()+2000}),error=>error.code==='MODEL_UNAVAILABLE');
  assert.ok(!cli.requests.some(r=>r.method==='session/prompt'));
});
for(const [name,complete] of [['session',sessionComplete],['utility',utilityComplete]])test('headless '+name+' explicitly rejects images before starting a text-only CLI',async()=>{
  await assert.rejects(complete(messages,schema,{exe:'fixture',spawnProcess:()=>assert.fail('text-only process started')}),error=>error.code==='VISION_UNSUPPORTED');
});

test('Gemini account routes any images to ACP even if text sessions are disabled',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'gemini-image-route-')),previous=process.env.PATH;
  t.after(async()=>{process.env.PATH=previous;await fs.rm(dir,{recursive:true,force:true});});
  await fs.writeFile(path.join(dir,'cli-policy.mjs'),`export const gate={run:(_,fn)=>fn()},cliEnv=()=>({...process.env}),quota=()=>false,root=${JSON.stringify(dir)};`);
  await fs.copyFile(new URL('../gemini-account.mjs',import.meta.url),path.join(dir,'gemini-account.mjs'));
  await fs.writeFile(path.join(dir,'app-data.mjs'),'export const appDataDir=()=>'+JSON.stringify(dir)+';');
  await fs.writeFile(path.join(dir,'agy.exe'),'fixture');process.env.PATH=dir+path.delimiter+previous;
  await fs.writeFile(path.join(dir,'제미나이설정.json'),JSON.stringify({session:false}));
  await fs.writeFile(path.join(dir,'cloud-brain.mjs'),'export const extractJson=JSON.parse;');
  await fs.writeFile(path.join(dir,'gemini-quota.mjs'),"export const usableModels=()=>[''],markExhausted=()=>{},isQuotaError=()=>false,quotaNote=()=>'',judgeTier=()=>'deep',fastModel=()=>'';");
  await fs.writeFile(path.join(dir,'model-process-lifecycle.mjs'),'export const execModelProcess=async(_,args)=>args[0]==="login"?{stdout:"Signed in as user (Google OAuth)."}:({stdout:JSON.stringify({status:"SUCCESS",command:{name:"usage",data:{groups:[{name:"Gemini Models",buckets:["weekly","5h"].map(window=>({window,remaining_fraction:1}))}]}}})});');
  await fs.writeFile(path.join(dir,'gemini-session.mjs'),"export const sessionComplete=()=>{throw Error('TEXT_ROUTE')};export const utilityComplete=sessionComplete;export const materializeImages=sessionComplete;export const imageNote=sessionComplete;");
  await fs.writeFile(path.join(dir,'gemini-acp.mjs'),"export async function acpComplete(messages,format,options){return JSON.stringify({model:options.model,images:messages.flatMap(m=>m.images||[])})};");
  const provider=await import(pathToFileURL(path.join(dir,'gemini-account.mjs')));
  const reply=JSON.parse(await provider.complete(messages,schema));
  assert.deepEqual(reply.images,images);
  assert.equal(reply.model,'gemini-4-carbon-high');
  await fs.writeFile(path.join(dir,'제미나이설정.json'),JSON.stringify({model:'gemini-4-neon-low'}));
  assert.equal(JSON.parse(await provider.complete(messages,schema)).model,'gemini-4-neon-low');
  assert.equal(JSON.parse(await provider.complete(messages,schema,{roomModel:'gemini-4-carbon-medium'})).model,'gemini-4-carbon-medium');
});
