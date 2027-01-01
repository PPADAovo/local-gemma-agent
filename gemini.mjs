import fs from 'node:fs/promises';
import path from 'node:path';
import * as cloud from './cloud-brain.mjs';
export {extractJson} from './cloud-brain.mjs';
export async function status(){return (await cloud.selectedBrain('sub-gemini')).status();}
export const cliStatus=status;
export async function snapshot(dir, max = 6000) {
  const map = new Map(); let n = 0;
  async function walk(d, depth) {
    if (depth > 6 || n > max) return;
    let list; try { list = await fs.readdir(d, {withFileTypes: true}); } catch { return; }
    for (const e of list) {
      if (++n > max) return;
      if (/^(node_modules|\.git|dist|build|\.next|__pycache__|\.venv|venv|복구기록|대화기록|작업로그)$/.test(e.name)) continue;
      const f = path.join(d, e.name);
      if (e.isDirectory()) await walk(f, depth + 1);
      else if (e.isFile()) { try { const st = await fs.stat(f); map.set(f, st.mtimeMs + ':' + st.size); } catch {} }
    }
  }
  await walk(dir, 0); return map;
}


export async function ask(prompt,{cwd,autoApprove=false,onProgress=()=>{},format}={}){
  if(cwd || autoApprove)throw Error('구독 CLI는 답변 전용입니다. 앱의 read/write/edit 도구로 작업하세요.');
  const text=await chatJson([{role:'user',content:prompt}],format,{onProgress});
  return {text,changed:[]};
}
export async function chatJson(messages,format,options={}){
  return (await cloud.selectedBrain('sub-gemini')).complete(messages,format,options);
}
export const complete=chatJson;
