import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {applyFix} from './self-repair.mjs';
const root=fileURLToPath(new URL('.',import.meta.url));
const digest=s=>createHash('sha256').update(s).digest('hex');
let raw='';for await(const chunk of process.stdin)raw+=chunk;const input=JSON.parse(raw);
const {review,hash}=input;
if(digest(review)!==hash)throw Error('review mismatch');
const source=await readFile(path.join(root,'agent.mjs'),'utf8');
const options=await readFile(path.join(root,'recovery-options.mjs'),'utf8');
const edits=[];
const compact=/도구.{0,16}(?:줄이|요약|축소|압축)|(?:줄이|요약|압축).{0,15}도구|COMPACT_TOOL_HISTORY/.test(review);
const stay=/32768|한도 확대|문맥 확대|KEEP_CONTEXT/.test(review);
if(compact&&!options.includes('const compactedMessages=')){
 const before='return {...payload,think:false,options:{...payload.options,num_predict}};';
 const after=`const messages=payload.messages||[];
 // Preserve instructions, user input, call ids and the most recent tool result.
 const last=messages.findLastIndex(m=>m.role==='tool');
 const compactedMessages=messages.map((m,i)=>{
  if(i>=last||m.role!=='tool'||typeof m.content!=='string'||m.content.length<=4096)return m;
  return {...m,content:m.content.slice(0,2048)+'\\n[이전 도구 출력 일부 생략 · 필요하면 다시 조회]\\n'+m.content.slice(-1536)};
 });
 return {...payload,messages:compactedMessages,think:false,options:{...payload.options,num_predict}};`;
 edits.push({file:'recovery-options.mjs',before,after});
}
if(stay&&!source.includes('const retainWindow=')){
 const before='if(bigger && (!recovery || remaining()>=rule.reserve*1000)){';
 const after=`const retainWindow=recovery && numCtx>=32768;
          if(bigger && !retainWindow && (!recovery || remaining()>=rule.reserve*1000)){`;
 edits.push({file:'agent.mjs',before,after});
}
if(!edits.length && compact && stay && options.includes('const compactedMessages=') && source.includes('const retainWindow=') && input.first){
 const hashes=[['agent.mjs',digest(source)],['recovery-options.mjs',digest(options)]];
 console.log(JSON.stringify({applied:true,clean:true,reused:true,hashes}));process.exit(0);
}
if(!edits.length&&/도구.{0,40}(?:잘림|잘린|잘리|출력 한도)|PRESERVE_TOOL_BUDGET/.test(review)&&options.includes('previous>0?Math.min(previous,output):output')){
 edits.push({file:'recovery-options.mjs',before:'previous>0?Math.min(previous,output):output',after:'Number.isInteger(previous)&&previous>0?Math.min(previous,4096):output'});
}
if(!edits.length){console.log(JSON.stringify({applied:false,reason:'새 회신에서 적용 가능한 변경을 찾지 못함'}));}
else{
 const expected={'agent.mjs':digest(source),'recovery-options.mjs':digest(options)};
 const outcome=await applyFix({edits},{root,expected,backupDir:path.join(root,'복구기록','우편함-'+hash.slice(0,16)+'-'+Date.now())});
 console.log(JSON.stringify(outcome));
}
