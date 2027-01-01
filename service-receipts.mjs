// 단일 호출과 Gmail을 포함한 반복 호출이 동일한 증거로 성공 여부를 판단합니다.
export const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
export const validId=value=>(typeof value==='string'&&value.trim())||Number.isSafeInteger(value);
export function rowId(row,idKey){
  if(!object(row))return row;
  if(idKey&&Object.hasOwn(row,idKey))return row[idKey];
  if(Object.hasOwn(row,'id'))return row.id;
  if(idKey&&idKey!=='id')return undefined;
  const keys=Object.keys(row).filter(key=>/(?:_id|Id)$/.test(key));
  return keys.length===1?row[keys[0]]:undefined;
}
const nonempty=value=>Array.isArray(value)&&value.length>0;
export function explicitFailure(data){
  return object(data)&&(data.success===false||data.ok===false||data.isError===true||data.failed===true||
    Boolean(data.error)||Number(data.statusCode??data.status_code)>=400||Number(data.status)>=400||
    nonempty(data.errors)||nonempty(data.failed)||nonempty(data.failures)||Number(data.failed_count??data.failedCount)>0||
    data.failed_ids?.length>0||data.failedIds?.length>0);
}
export const badStatus=value=>/^(?:failed|failure|error|rejected|denied|partial(?:_failure)?|pending|queued|processing|in_progress|cancelled|canceled)$/i.test(value||'');
export const acknowledged=data=>data===true||object(data)&&!explicitFailure(data)&&!badStatus(data.status)&&
  (data.success===true||data.ok===true||/^(?:ok|success|succeeded|completed|done)$/i.test(data.status||''));
// 예를 들어 created:false는 생성 실패지만, 수정 응답에 들어 있는 deleted:false는 정상일 수 있습니다.
const flags={
  create:'created',delete:'deleted',remove:'removed',update:'updated',edit:'updated',modify:'modified',
  move:'moved',send:'sent',reply:'sent',forward:'sent',merge:'merged',apply:'applied',archive:'archived',trash:'trashed',restore:'restored',
  submit:'submitted',upload:'uploaded',share:'shared',publish:'published',deploy:'deployed'
};
export const receiptFlag=verb=>flags[verb];
export function negativeReceipt(verb,data){
  return explicitFailure(data)||Boolean(flags[verb]&&data?.[flags[verb]]===false)||data?.dry_run===true||data?.dryRun===true;
}
const successCounts=['success_count','successCount','succeeded_count','updated_count','deleted_count'];
export const counts=data=>successCounts.filter(k=>data?.[k]!=null).map(k=>data[k]);
const lists=['responses','results','successful_ids','succeeded_ids','updated_ids','deleted_ids','verified_inbox_ids'];
export const hasReceipts=data=>lists.some(k=>data?.[k]!=null);

// 항목별 응답과 성공 ID 목록이 함께 오면 두 자료에 공통으로 나타난 ID만 인정합니다.
// 집계만 온 경우에는 부분 성공 수를 보고할 수 있어도 특정 ID의 성공을 추정할 수 없습니다.
export function batchReceipt(data,ids,key,verb){
  const keys=Array.isArray(data)?['responses']:lists.filter(k=>data?.[k]!=null);
  const numbers=counts(data);
  const evidence=keys.length||numbers.length||acknowledged(data);
  // 처리 수는 성공 수의 상한일 뿐, 처리된 항목 전체가 성공했다는 증거는 아닙니다.
  if(data?.processed_count!=null)numbers.push(data.processed_count);
  const failures=data?.failed_count??data?.failedCount;
  if(failures!=null)numbers.push(Number.isSafeInteger(failures)?ids.length-failures:NaN);
  const failed=negativeReceipt(verb,data)||badStatus(data?.status);
  let matching=ids;
  let consistent=!failed;
  for(const k of keys){
    const rows=Array.isArray(data)?data:data[k];
    if(!Array.isArray(rows))return {complete:false,count:0,confirmed:[]};
    const byId=new Map(),list=k.endsWith('_ids');
    for(const row of rows){
      const id=list?row:rowId(row,key.slice(0,-1));
      if(!validId(id))continue;
      const token=String(id);
      byId.set(token,!byId.has(token)&&(list||acknowledged(row)&&!negativeReceipt(verb,row)));
    }
    matching=matching.filter(id=>byId.get(String(id)));
    if(rows.length!==ids.length)consistent=false;
  }
  for(const rows of [data?.failed_ids,data?.failedIds,data?.failed,data?.failures]){
    if(!nonempty(rows))continue;
    const rejected=new Set(rows.map(row=>String(rowId(row,key.slice(0,-1)))));
    matching=matching.filter(id=>!rejected.has(String(id)));
  }
  const validCounts=numbers.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=ids.length);
  let count=validCounts&&evidence?Math.min(matching.length,...numbers):0;
  const complete=consistent&&count===ids.length;
  if(!complete&&count===ids.length)count=0;
  return {complete,count,confirmed:keys.length&&count===matching.length?matching:[]};
}
