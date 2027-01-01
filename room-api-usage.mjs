import {appDataDir} from './app-data.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
function ledger(){
  const d=new Date();
  return path.join(appDataDir(),'room-api-'+d.getFullYear()+'-'+(d.getMonth()+1)+'.jsonl');
}
export async function recordUsage(id,data){
  const u=data?.usage;
  const tokens=id==='gemini'?data?.usageMetadata?.totalTokenCount:id==='claude'&&u?.input_tokens!=null&&u?.output_tokens!=null?
    u.input_tokens+u.output_tokens+(u.cache_creation_input_tokens||0)+(u.cache_read_input_tokens||0):u?.total_tokens;
  await fs.mkdir(appDataDir(),{recursive:true});
  await fs.appendFile(ledger(),JSON.stringify([id,Number.isSafeInteger(tokens)&&tokens>=0?tokens:null])+'\n');
}
export async function monthlyUsage(){
  const out=['gemini','claude','gpt'].map(()=>[0,0]);
  const lines=await fs.readFile(ledger(),'utf8').catch(e=>{if(e.code==='ENOENT')return '';throw e});
  for(const line of lines.split('\n')){
    if(!line)continue;
    const [id,n]=JSON.parse(line);
    const row=out[['gemini','claude','gpt'].indexOf(id)];
    if(!row)continue;
    row[0]++;
    row[1]=n==null||row[1]<0?-1:row[1]+n;
  }
  return out;
}
