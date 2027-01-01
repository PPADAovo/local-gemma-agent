import {connectWorkTab} from './work-tab-client.mjs';
import {appDataDir} from './app-data.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

export function parseWebUsage(i,text){
  const t=text.replace(/\s+/g,' ');
  const rows=[];
  function add(period,m,left=false){
    if(!m)return;
    const n=Number(m[1]);
    if(n>=0&&n<=100)rows.push([i,period,Math.round((left?n:100-n)*100)]);
  }
  if(i===0){
    const parts=t.split(/주간\s*(?:한도|제한)|weekly (?:limit|usage)/i);
    const meter=(window,part)=>{
      const m=part?.match(/(\d+(?:\.\d+)?)\s*%\s*(사용(?:됨|함)?|소진|used|남음|남았습니다|left|remaining)/i);
      if(m)add(window,m,/남|left|remaining/i.test(m[2]));
    };
    meter(300,parts[0]);
    meter(10080,parts[1]);
  }else if(i===1){
    add(300,t.match(/(?:현재 세션|current session)[^%]{0,90}?(\d+(?:\.\d+)?)%/i));
    add(10080,t.match(/(?:7일 중 \d+일째|all models|모든 모델|day \d+ of 7)[^%]{0,60}?(\d+(?:\.\d+)?)%/i));
  }else{
    add(10080,t.match(/(?:주간 한도|weekly limit)\s*(\d+)%\s*(?:남음|left|remaining)/i),true);
    add(300,t.match(/(?:5시간 한도|5-hour limit)\s*(\d+)%\s*(?:남음|left|remaining)/i),true);
  }
  if(i===2&&rows.some(r=>r[1]===10080)&&!rows.some(r=>r[1]===300)&&/\bPro\b/i.test(t))rows.push([2,300,-5]);
  return rows;
}

export function webReset(i,period,text,now=new Date()){
  const t=text.replace(/\s+/g,' ');
  const parts=t.split(i===0?/주간\s*(?:한도|제한)|weekly (?:limit|usage)/i:/주간 한도|주간 제한|현재: 7일/);
  const part=period===300?parts[0].split('현재 세션').pop():parts.slice(1).join(' ');
  const m=part.match(/(?:(\d+)월\s*(\d+)일\s*|\(([일월화수목금토])요일\)\s*)?(오전|오후)\s*(\d+):(\d+)/);
  if(!m){
    const rel=part.match(/(?:(\d+)시간\s*)?(\d+)분\s*(?:후|뒤)/);
    return rel?+now+(Number(rel[1]||0)*60+Number(rel[2]))*60000:0;
  }
  const d=new Date(now);
  d.setHours(+m[5]%12+(m[4]==='오후'?12:0),+m[6],0,0);
  if(m[1]){d.setMonth(+m[1]-1,+m[2]);if(d<=now)d.setFullYear(d.getFullYear()+1)}
  else if(m[3]){d.setDate(d.getDate()+('일월화수목금토'.indexOf(m[3])-d.getDay()+7)%7);if(d<=now)d.setDate(d.getDate()+7)}
  else if(period===10080)return 0;
  else if(d<=now)d.setDate(d.getDate()+1);
  return d-now<=(period*60000+60000)?+d:0;
}

export async function syncWebUsage(){
  const dest=path.join(appDataDir(),'web-usage.txt');
  const prefs=JSON.parse((await fs.readFile(path.join(appDataDir(),'preferences.json'),'utf8')).replace(/^\uFEFF/,''));
  if(prefs.computerUse===false||prefs.disabledApps?.includes('chrome'))return false;
  const c=await connectWorkTab(true);
  if(!c)return false;
  return readBackgroundUsage(c,dest);
}

export async function readBackgroundUsage(c,dest){
  try{
    const {id,background,ticket}=await c.call('create',{background:true});
    if(background!==true){
      if(!ticket)return false;
      await c.call('hideSaved',{ticket});
    }
    const command=(id,method,params)=>c.call('command',{id,method,params});
    const urls=['https://gemini.google.com/usage','https://claude.ai/settings/usage','https://chatgpt.com/'];
    const ids=[id];
    for(let i=1;i<3;i++)ids.push((await command(id,'Target.createTarget',{url:'about:blank'})).targetId);
    const results=await Promise.allSettled(urls.map(async(url,i)=>{
      await command(ids[i],'Page.navigate',{url});
      let rows=[];
      for(let attempt=0;attempt<14;attempt++){
        await wait(750);
        const expression="(()=>{if(location.origin!=="+JSON.stringify(new URL(url).origin)+")return '';"+
          (i===2?"const menu=document.querySelector('[role=menu]');if(menu)return menu.innerText;const b=document.querySelector('button[aria-label=\"사용량\"],button[aria-label=\"Usage\"]');if(b&&b.getAttribute('aria-expanded')!=='true'){for(const type of ['pointerdown','pointerup'])b.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,button:0,pointerType:'mouse',isPrimary:true}));if(b.getAttribute('aria-expanded')!=='true')b.click();}return '';":
          i===1?"if(!location.href.includes('settings/usage'))return '';return (document.querySelector('[role=dialog]')||document.body).innerText.slice(-6000);":
          "if(location.pathname!='/usage')return '';return document.body.innerText.slice(-6000);")+"})()";
        const {result}=await command(ids[i],'Runtime.evaluate',{expression,returnByValue:true});
        rows=parseWebUsage(i,result?.value||'').map(row=>[...row,webReset(i,row[1],result?.value||'')]);
        if(rows.length>=(i===2?1:2))break;
      }
      if(i===2&&rows.some(r=>r[2]===-5)){
        try{
          const {execFile}=await import('node:child_process');
          const {promisify}=await import('node:util');
          const {stdout}=await promisify(execFile)(process.execPath,['room-usage.mjs','codex'],{windowsHide:true,timeout:14000});
          const week=rows.find(r=>r[1]===10080);
          const limit=stdout.match(/^2 10080 (\d+) (\d+)/m);
          if(limit&&stdout.includes('2 300 -5')&&+limit[1]===week[2])week[3]=+limit[2];
        }catch{}
      }
      return rows;
    }));
    const expiry=Date.now()+3600000;
    const fresh=results.flatMap(x=>x.value||[]).map(row=>row.slice(0,3).join(' ')+' '+expiry+' '+row[3]);
    if(!fresh.length)return false;
    const old=(await fs.readFile(dest,'utf8').catch(()=>'')).split(/\r?\n/).filter(line=>/^[012] (300|10080) (?:-5|\d+) \d+ \d+$/.test(line)&&Number(line.split(' ')[3])>Date.now()&&!fresh.some(r=>r.startsWith(line.split(' ').slice(0,2).join(' ')+' ')));
    const tmp=dest+'.'+process.pid;
    await fs.writeFile(tmp,[...fresh,...old].join('\n'));
    await fs.rename(tmp,dest);
    return true;
  }finally{try{await c.call('release')}finally{c.close()}}
}
