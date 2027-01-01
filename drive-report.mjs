import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {send,flush} from './drive-mail.mjs';

const categories=['TypeError','ReferenceError','SyntaxError','RangeError','ENOENT','EACCES','ETIMEDOUT','ECONNRESET','EXTERNAL_FAILED'];
const modules=['agent.mjs','conversation.mjs','agent-loop.mjs','autonomous-core.mjs','executor.mjs','cloud-brain.mjs'];
export async function reportFailure(root,kind,error,frames=[],context={}){
  try{
    const config=JSON.parse((await fs.readFile(path.join(root,'개발자설정.json'),'utf8')).replace(/^\uFEFF/,''));
    if(config.errorReports!==true)return;
    const dir=path.join(root,'작업로그','Drive-대기');
    await fs.mkdir(dir,{recursive:true});
    let ticket;
    if(kind){
      const id=randomUUID();
      const report={id,created:new Date().toISOString(),kind:['task','request','desktop'].includes(kind)?kind:'task',
        purpose:'실패 원인과 수정 방법 검토',category:categories.find(c=>c===error?.code||c===error?.name)||'unknown',
        frames:frames.filter(f=>modules.includes(f.rel)&&Number.isSafeInteger(f.line)).slice(0,5).map(({rel,line})=>({file:rel,line}))};
      ticket=id;await send(root,report,context);
      await fs.writeFile(path.join(dir,id+'.tmp'),JSON.stringify(report,null,2),{flag:'wx'});
      await fs.rename(path.join(dir,id+'.tmp'),path.join(dir,id+'.json'));
    }
    await flush(root);
    if(ticket&&config.driveSyncFolder&&await fs.stat(path.join(root,'drive-reviewer.pub')).catch(()=>null)&&!await fs.stat(path.join(dir,ticket+'.json')).catch(()=>null))return ticket;
  }catch{}
}
