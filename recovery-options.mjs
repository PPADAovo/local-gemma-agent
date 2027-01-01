const MAX_RETRY_PREDICT=12288;

// Only data from a locally validated profile enters this function.
export function recoveryOptions(policy,payload,remaining){
 const {output,reserve}=policy||{};
 if(!Number.isInteger(output)||output<1024||output>4096||
    !Number.isInteger(reserve)||reserve<30||reserve>120)return null;
 if(!Array.isArray(payload?.tools)||!payload.tools.length||!Number.isFinite(remaining)||remaining<reserve*1000)return null;
 const previous=Number(payload.options?.num_predict);
 const num_predict=Number.isInteger(previous)&&previous>0?Math.min(previous,MAX_RETRY_PREDICT):output;
 const messages=payload.messages||[];
 // Preserve instructions, user input, call ids and the most recent tool result.
 const last=messages.findLastIndex(m=>m.role==='tool');
 const compactedMessages=messages.map((m,i)=>{
  if(i>=last||m.role!=='tool'||typeof m.content!=='string'||m.content.length<=4096)return m;
  return {...m,content:m.content.slice(0,2048)+'\n[이전 도구 출력 일부 생략 · 필요하면 다시 조회]\n'+m.content.slice(-1536)};
 });
 return {...payload,messages:compactedMessages,think:false,options:{...payload.options,num_predict}};
}
