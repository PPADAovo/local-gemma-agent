import fs from 'node:fs/promises';
import path from 'node:path';
import {appDataDir} from './app-data.mjs';

export async function lockReplay(){
  await fs.mkdir(appDataDir(),{recursive:true});
  const lock=path.join(appDataDir(),'monitoring-21396-replay.json.lock');
  for(let i=0;;i++){
    try{await fs.writeFile(lock,String(process.pid),{flag:'wx'});break;}
    catch(e){
      if(e.code!=='EEXIST'||i)throw e;
      const pid=Number(await fs.readFile(lock,'utf8'));
      if(!Number.isSafeInteger(pid)||pid<=0)throw Error('재생 잠금 확인 필요');
      try{process.kill(pid,0);throw Error('이미 재생 중입니다.');}
      catch(err){if(err.code!=='ESRCH')throw err;}
      await fs.unlink(lock);
    }
  }
  return async()=>{await fs.unlink(lock).catch(()=>{});};
}
