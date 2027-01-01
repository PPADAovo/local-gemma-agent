import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';

const root=process.env.TEST_APP_ROOT||decodeURIComponent(new URL('../',import.meta.url).pathname).replace(/^\/(\w:)/,'$1');
test('cloud aliases always route to account CLI even when keys are present',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'api-fixture-'));
  const oldFetch=globalThis.fetch;
  const keys=['LOCALAPPDATA','GEMINI_API_KEY','OPENAI_API_KEY','ANTHROPIC_API_KEY'];
  const previous=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  t.after(()=>{globalThis.fetch=oldFetch;for(const k of keys){if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k];}});
  process.env.LOCALAPPDATA=dir;
  for(const k of keys.slice(1))process.env[k]='test-only-not-a-real-key';
  await fs.copyFile(path.join(root,'cloud-brain.mjs'),path.join(dir,'cloud-brain.mjs'));
  await fs.copyFile(path.join(root,'context-size.mjs'),path.join(dir,'context-size.mjs'));
  await fs.copyFile(path.join(root,'brain-health.mjs'),path.join(dir,'brain-health.mjs'));
  await fs.copyFile(path.join(root,'app-data.mjs'),path.join(dir,'app-data.mjs'));
  for(const name of ['gemini-account','codex-account','claude-account'])await fs.writeFile(path.join(dir,name+'.mjs'),"export async function complete(){return '"+name+"'}");
  const cloud=await import(pathToFileURL(path.join(dir,'cloud-brain.mjs')));
  let calls=0;globalThis.fetch=async()=>{calls++;throw Error('live network forbidden')};
  for(const p of ['gemini','gpt','claude','api-gemini','api-gpt','api-claude']){
    const b=await cloud.selectedBrain(p);assert.equal(await b.complete([{role:'user',content:'hello'}]),p.replace('api-','').replace('gpt','codex')+'-account');
  }
  assert.equal(calls,0);
  await fs.rm(dir,{recursive:true,force:true});
});

test('Gemini helper uses subscription and refuses direct coding',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'helper-fixture-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  await fs.copyFile(path.join(root,'gemini.mjs'),path.join(dir,'gemini.mjs'));
  await fs.writeFile(path.join(dir,'cloud-brain.mjs'),"export function extractJson(s){return JSON.parse(s)};export async function selectedBrain(name){if(name!=='sub-gemini')throw Error('wrong route');return {complete:async()=>'CLI answer'}}");
  const g=await import(pathToFileURL(path.join(dir,'gemini.mjs')));
  assert.equal((await g.ask('question')).text,'CLI answer');
  await assert.rejects(()=>g.ask('edit',{cwd:dir,autoApprove:true}),/CLI/);
  assert.equal(await g.complete([{role:'user',content:'hello'}]),'CLI answer');
});

test('app tool registry retains file editing but removes CLI coding',async()=>{
  const {availableTools}=await import(pathToFileURL(path.join(root,'agent-loop.mjs')));
  for(const brain of ['mix','gemini','api-gemini','api-gpt','api-claude']){
    const names=availableTools({brain});
    assert.ok(names.includes('write')&&names.includes('edit'));
    assert.ok(!names.includes('gemini_code'));
    // 2026-11-16: 모델이 Gemini에게 묻는 도구는 어떤 모드에서도 주지 않습니다.
    assert.ok(!names.includes('ask_gemini'));
  }
});
