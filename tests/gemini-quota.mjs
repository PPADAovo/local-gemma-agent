import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('a model that hit its quota is skipped until the reset time, and the next model is used',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'quota-'));
  const saved=process.env.LOCALAPPDATA;process.env.LOCALAPPDATA=dir;
  try{
    const q=await import('../gemini-quota.mjs?'+Date.now());
    const now=Date.parse('2026-11-15T12:00:00Z');
    assert.equal(q.isQuotaError('Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 147h22m51s.'),true);
    assert.equal(q.isQuotaError('Malformed function call'),false);
    assert.equal(q.resetAt('Resets in 147h22m51s.',now),now+((147*60+22)*60+51)*1000);
    assert.deepEqual(q.usableModels('',now),q.MODEL_CHAIN);
    q.markExhausted('','Model quota reached. Resets in 2h.',now);
    assert.deepEqual(q.usableModels('',now),q.MODEL_CHAIN.slice(1));
    assert.match(q.quotaNote(now),/기본 모델 2시간 뒤 풀림/);
    // 풀린 뒤에는 다시 기본 모델부터 씁니다.
    assert.deepEqual(q.usableModels('',now+3*3600e3),q.MODEL_CHAIN);
    // 모두 막히면 풀리는 시각까지 아무 모델도 시도하지 않습니다(2026-12-10).
    for(const m of q.MODEL_CHAIN)q.markExhausted(m,'quota reached. Resets in 1h',now);
    assert.equal(q.usableModels('',now).length,0);
    assert.deepEqual(q.usableModels('',now+2*3600e3),q.MODEL_CHAIN,'풀린 뒤에는 다시 씀');
  }finally{process.env.LOCALAPPDATA=saved;fs.rmSync(dir,{recursive:true,force:true});}
});

test('한도가 차면 계정 목록의 모든 모델을 가벼운 것부터 차례로 시도한다(2026-12-10: neon-low·carbon-medium은 아직 답했음)',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'quota-'));
  const saved=process.env.LOCALAPPDATA;process.env.LOCALAPPDATA=dir;
  try{
    const q=await import('../gemini-quota.mjs?all'+Date.now());
    const known=['gemini-4-neon-high','gemini-4-neon-xhigh','gemini-4-neon-medium','gemini-4-neon-low','gemini-4-carbon-medium','gemini-4-carbon-high','gemini-4-carbon-low','gemini-4-hydrogen-high','gemini-4-hydrogen-xhigh','gemini-4-hydrogen-medium','gemini-4-hydrogen-low','gemini-pro-orchestrator-neon','gemini-pro-orchestrator','claude-opus-5-5-medium','claude-sonnet-5-5-medium'];
    const order=q.fallbackModels(known);
    assert.equal(order.length,known.length-2,'Gemini 모델은 하나도 빼지 않음');
    assert.ok(!order.some(id=>/^claude|^gpt/.test(id)),'Claude·GPT로는 넘어가지 않음');
    assert.deepEqual(order.slice(0,4),['gemini-4-hydrogen-medium','gemini-4-hydrogen-low','gemini-4-hydrogen-high','gemini-4-hydrogen-xhigh']);
    assert.ok(order.indexOf('gemini-4-carbon-medium')<order.indexOf('gemini-4-neon-low'));
    assert.ok(order.indexOf('gemini-4-neon-low')<order.indexOf('gemini-pro-orchestrator'));
    const now=Date.parse('2026-12-10T07:30:00Z');
    for(const m of ['','gemini-4-hydrogen-medium','gemini-4-hydrogen-low','gemini-4-hydrogen-high','gemini-4-hydrogen-xhigh','gemini-4-carbon-high'])q.markExhausted(m,'Individual quota reached. Resets in 96h39m2s.',now);
    const usable=q.usableModels('',now,known);
    assert.equal(usable[0],'gemini-4-carbon-medium','한도 걸린 모델은 건너뛰고 다음 후보부터');
    assert.ok(usable.includes('gemini-4-neon-low'));
  }finally{process.env.LOCALAPPDATA=saved;fs.rmSync(dir,{recursive:true,force:true});}
});

test('계정 전체 한도(Individual quota)가 한 번 확인되면 모든 Gemini 모델을 그 시각까지 건너뛴다',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'quota-'));
  const saved=process.env.LOCALAPPDATA;process.env.LOCALAPPDATA=dir;
  try{
    const q=await import('../gemini-quota.mjs?ind'+Date.now());
    const now=Date.parse('2026-12-10T06:00:00Z');
    const known=['gemini-4-hydrogen-low','gemini-pro-orchestrator-argon','claude-sonnet-5-5-medium'];
    q.markExhausted('','Individual quota reached. Resets in 90h.',now,known);
    assert.deepEqual(q.usableModels('',now,known),[],'하나만 확인돼도 전부 건너뜀');
    assert.ok(q.usableModels('',now+91*3600e3,known).length>0,'시각이 지나면 다시 씀');
  }finally{process.env.LOCALAPPDATA=saved;fs.rmSync(dir,{recursive:true,force:true});}
});

