import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {appDataDir} from './app-data.mjs';

export function parseClaude(text,now=Date.now()){
  const rows=[];
  for(const m of String(text).matchAll(/^(Current session|Current week \(all models\)):\s*(\d+(?:\.\d+)?)% used[^\r\n]*/gmi)){
    const t=m[0].match(/resets (?:(\w{3}) (\d{1,2}), )?(\d{1,2})(?::(\d\d))?\s*(am|pm) \(Asia\/Seoul\)/i);
    let reset=NaN;
    if(t){
      const d=new Date(now+32400000);
      const month=t[1]?['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].indexOf(t[1]):d.getUTCMonth();
      reset=Date.UTC(d.getUTCFullYear(),month,Number(t[2]||d.getUTCDate()),Number(t[3])%12+(t[5]==='pm'?12:0)-9,Number(t[4]||0));
      if(reset<now&&t[1]==='Jan'&&d.getUTCMonth()===11)reset=new Date(reset).setUTCFullYear(d.getUTCFullYear()+1);
      if(reset<now&&!t[1])reset+=86400000;
      if(reset>now+8*86400000)reset=NaN;
    }
    rows.push([/session/i.test(m[1])?300:10080,100-Number(m[2]),reset]);
  }
  return rows;
}
function file(id,model,key){
  const tag=createHash('sha256').update(JSON.stringify([id,model,key])).digest('hex');
  return path.join(appDataDir(),'api-quota',tag+'.json');
}
export async function saveApi(id,model,key,headers){
  if(!key||!model)return;
  const rows=[];
  for(const kind of ['requests','tokens']){
    const get=field=>headers.get(id==='claude'?'anthropic-ratelimit-'+kind+'-'+field:'x-ratelimit-'+field+'-'+kind);
    const limit=Number(get('limit')),left=Number(get('remaining')),raw=get('reset')||'';
    if(!(limit>0&&get('remaining')!=null&&left>=0&&left<=limit))continue;
    let reset=Date.parse(raw);
    if(/^(?:\d+(?:\.\d+)?(?:ms|s|m|h|d))+$/.test(raw)){
      reset=Date.now();
      for(const m of raw.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h|d)/g))reset+=Number(m[1])*({ms:1,s:1000,m:60000,h:3600000,d:86400000})[m[2]];
    }
    rows.push([kind==='requests'?1:2,100*left/limit,Number.isFinite(reset)?Math.round(reset):null]);
  }
  const dest=file(id,model,key);
  await fs.mkdir(path.dirname(dest),{recursive:true});
  await fs.writeFile(dest,JSON.stringify({at:Date.now(),rows}));
}
export async function apiMeters(id,model,key){
  let data,missing=-3;
  if(key&&model){
    try{data=JSON.parse(await fs.readFile(file(id,model,key),'utf8'))}
    catch(e){missing=e.code==='ENOENT'?-4:-1}
  }
  return [1,2].map(kind=>{
    if(!data)return [kind,missing,null];
    const row=data.rows.find(r=>r[0]===kind);
    if(!row)return [kind,-5,null];
    if(Date.now()-data.at>=120000||(row[2]&&row[2]<=Date.now()))return [kind,-6,null];
    return row;
  });
}
export async function readApi(id,model,key){
  return (await apiMeters(id,model,key)).filter(row=>row[1]>=0);
}
