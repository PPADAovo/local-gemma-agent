import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import fs from 'node:fs/promises';
import {readFileSync,existsSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
import {acpComplete} from '../gemini-acp.mjs';
import {sessionComplete,utilityComplete} from '../gemini-session.mjs';

function fixture({image=true,stopReason='end_turn',requestTool=false,initialize=true,modelOptions}={}){
  const requests=[],responses=[];let child,workspace,agent;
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
        if(message.method==='session/new')emit({id:message.id,result:{sessionId:'synthetic-session',...(modelOptions?{configOptions:[modelOptions]}:{})}});
        if(message.method==='session/set_config_option')emit({id:message.id,result:{configOptions:[{...modelOptions,currentValue:message.params.value}]}});
        if(message.method==='session/prompt'){
          if(requestTool){emit({id:99,method:'session/request_permission',params:{sessionId:'synthetic-session',options:[]}});continue;}
          emit({method:'session/update',params:{sessionId:'synthetic-session',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'{"answer":"both images received"}'}}}});
          emit({id:message.id,result:{stopReason}});
        }
      }
    });return child;
  };
  return {spawnProcess,requests,responses,get child(){return child;},get workspace(){return workspace;},get agent(){return agent;}};
}

import {accountQuota} from '../gemini-account.mjs';
test('ACP preserves long code and roles; disposable workspace has no prompt files',async()=>{
  const cli=fixture({image:false}),code='START\n'+'function example(){return 123;}\n'.repeat(2300)+'END';
  await acpComplete([{role:'system',content:'SYSTEM_RULE'},{role:'user',content:code},{role:'assistant',content:'PREVIOUS'},{role:'user',content:'FINAL'}],null,{exe:'fixture',spawnProcess:cli.spawnProcess});
  const payload=cli.requests.find(r=>r.method==='session/prompt').params.prompt.map(p=>p.text).join('\n');
  assert.ok(payload.includes(code));assert.match(payload,/SYSTEM\]\nSYSTEM_RULE/);assert.match(payload,/ASSISTANT\]\nPREVIOUS/);assert.match(payload,/USER\]\nFINAL/);
  assert.equal(existsSync(cli.workspace),false);
});
test('text prompt cannot request a tool and workspace is cleaned after failure',async()=>{
  const cli=fixture({requestTool:true});
  await assert.rejects(acpComplete([{role:'user',content:'hello'}],null,{exe:'fixture',spawnProcess:cli.spawnProcess}),{code:'EXTERNAL_TOOL_REQUEST'});
  assert.equal(existsSync(cli.workspace),false);
});
test('account quota requires both real subscription buckets, including weekly',()=>{
 const info={status:'SUCCESS',command:{name:'usage',data:{groups:[{name:'Gemini Models',buckets:[]}]}}};
 for(const broken of [info,null,{command:{data:{groups:{}}}}])assert.throws(()=>accountQuota(broken),{code:'QUOTA_UNVERIFIED'});
 const b=info.command.data.groups[0].buckets;b.push({window:'weekly',remaining_fraction:0},{window:'5h',remaining_fraction:1});
 assert.throws(()=>accountQuota(info),{code:'CLI_LIMIT'});b[0].remaining_fraction=.25;assert.equal(accountQuota(info),true);
});
