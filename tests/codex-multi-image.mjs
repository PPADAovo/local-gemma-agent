import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';

async function mockAccount(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'codex-multi-image-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  await fs.writeFile(path.join(dir,'cli-policy.mjs'),"export const gate={run:(_,fn)=>fn()},cliEnv=()=>({...process.env}),roomProfileEnv=(_,profile,env=cliEnv())=>env,quota=()=>false;");
  await fs.copyFile(new URL('../codex-account.mjs',import.meta.url),path.join(dir,'codex-account.mjs'));
  await fs.writeFile(path.join(dir,'model-process-lifecycle.mjs'),`import fs from 'node:fs/promises';
    export const calls=[],replies=[];
    export async function execModelProcess(exe,args,options,input){
      if(args[0]==='login')return {stdout:'Logged in using ChatGPT',stderr:''};
      const files=args.flatMap((arg,index)=>arg==='-i'?[args[index+1]]:[]);
      calls.push({files,images:await Promise.all(files.map(async file=>(await fs.readFile(file)).toString('base64'))),input});
      const file=args[args.indexOf('-o')+1];
      const next=replies.length?replies.shift():'Synthetic answer';
      if(typeof next==='function')return next(file);
      await fs.writeFile(file,next);
      return {stdout:'',stderr:''};
    }`);
  const provider=await import(pathToFileURL(path.join(dir,'codex-account.mjs')));
  const fixture=await import(pathToFileURL(path.join(dir,'model-process-lifecycle.mjs')));
  return {provider,...fixture};
}

test('Codex subscription forwards all reference images and current screenshot in order',async t=>{
  const fixture=await mockAccount(t),{provider}=fixture;
  const images=['reference A','reference B','current screenshot'].map(s=>Buffer.from(s).toString('base64'));
  assert.equal(await provider.complete([{role:'user',content:'Reference designs',images:images.slice(0,2),keep:true},{role:'user',content:'Current screen',images:images.slice(2)}]),'Synthetic answer');
  assert.deepEqual(fixture.calls[0].images,images);
  assert.ok(fixture.calls[0].input.includes('Reference designs')&&fixture.calls[0].input.includes('Current screen'));
  for(const file of fixture.calls[0].files)await assert.rejects(()=>fs.stat(file),{code:'ENOENT'});
});

const malformed='{"content":"bad","tool_calls":[{}';
const messages=[{role:'user',content:'receipt: saved',images:['YWJj']}];
test('malformed JSON regenerates only the structured decision with the same receipt and image',async t=>{
  const {provider,calls,replies}=await mockAccount(t);
  replies.push(malformed, '{"content":"done","tool_calls":[]}');
  const result=await provider.complete(messages,{type:'object'});
  assert.equal(JSON.parse(result).content,'done');
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1].images,calls[0].images);
  assert.match(calls[1].input,/receipt: saved/);
  assert.doesNotMatch(calls[1].input,/bad/);
  assert.notEqual(calls[1].input,calls[0].input);
});
test('no third inference, no workspace replay and no retry of unrelated exceptions',async t=>{
  const {provider,calls,replies}=await mockAccount(t);
  replies.push(malformed,malformed,malformed,()=>{throw new SyntaxError('process error');});
  await assert.rejects(provider.complete(messages,{}),{code:'EXTERNAL_FORMAT'});
  assert.equal(calls.length,2);
  await assert.rejects(provider.complete(messages,{}, {roomWorkspace:os.tmpdir()}));
  assert.equal(calls.length,3);
  await assert.rejects(provider.complete(messages,{}));
  assert.equal(calls.length,4);
});
test('stop during format recovery prevents a second process',async t=>{
  const {provider,calls,replies}=await mockAccount(t);
  const stop=new AbortController();
  replies.push(async file=>{await fs.writeFile(file,malformed);stop.abort();});
  await assert.rejects(provider.complete(messages,{}, {signal:stop.signal}),{name:'AbortError'});
  assert.equal(calls.length,1);
});
