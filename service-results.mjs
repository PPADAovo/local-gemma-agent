import {gmailSearch,gmailSearchResults,gmailMoveSource,isRestore} from './gmail-outcome.mjs';
import {serviceActivity} from './action-progress.mjs';
import {openedServicePage} from './local-service-plugins.mjs';
import {object,validId,rowId,explicitFailure,badStatus,negativeReceipt,acknowledged,receiptFlag,counts,hasReceipts,batchReceipt} from './service-receipts.mjs';

function parse(value){
  if(typeof value==='string')try{return JSON.parse(value);}catch{return undefined;}
  return value;
}
const idsKey=key=>/^(?:ids|.+_ids|.+Ids)$/.test(key);
const reads=new Set('get read list query search fetch find lookup download preview inspect check'.split(' '));
// 작업 기록과 응답 검증에서 같은 이름을 사용해야 한쪽만 쓰기 작업으로 처리되지 않습니다.
export const serviceVerbs=Object.freeze({
  create:'create save',add:'create',insert:'create',update:'edit save',modify:'edit',edit:'edit save',set:'edit',replace:'edit',
  delete:'delete',remove:'delete',trash:'delete',untrash:'restore',restore:'restore',move:'move',copy:'copy',rename:'rename',
  upload:'upload',download:'download',send:'send',post:'publish',publish:'publish',deploy:'publish',share:'share',
  submit:'submit',merge:'merge',cancel:'cancel',invite:'invite',approve:'approve',archive:'archive',reply:'send',forward:'send',
  mark:'edit',apply:'edit',export:'export',import:'import',open:'open',close:'close',build:'build',run:'run',connect:'connect',
  change:'edit',append:'edit',assign:'edit'
});
const serviceName=name=>String(name).toLowerCase().split('.').at(-1).replace(/^(?:batch|bulk)_/,'');
export const serviceVerb=name=>serviceName(name).split('_')[0];
function targetKey(name,input){
  const [, ...parts]=serviceName(name).split('_');
  const subject=parts.join('_').split('_to_').at(-1).replace(/s$/,'');
  const keys=Object.keys(input).filter(key=>idsKey(key)&&Array.isArray(input[key])&&
    (!subject||key==='ids'||key===subject+'_ids'||key===subject+'Ids'||subject==='email'&&key==='message_ids'));
  return keys.length===1?keys[0]:'';
}
export function serviceTargetIds(name,args){
  const input=parse(args)||{};
  const ids=input[targetKey(name,input)];
  return Array.isArray(ids)&&ids.every(validId)?[...new Set(ids.map(String))]:[];
}
function checkBatch(data,ids,key,verb){
  const {complete,count}=batchReceipt(data,ids,key,verb);
  if(complete)return;
  const error=Error('요청한 '+ids.length+'개 중 성공 응답이 확인된 항목은 '+count+'개입니다. 나머지 결과를 확인하기 전에는 같은 변경을 반복하지 마세요.');
  error.confirmedCount=count;
  throw error;
}

function textReceipt(verb,result){
  if(typeof result!=='string')return false;
  const text=result.trim().replace(/[.!]$/,'');
  if(/^(?:ok|success(?:ful)?|done|completed|성공|완료|(?:영수증|receipt)\s+\S+)$/i.test(text))return true;
  if(text.toLowerCase()===receiptFlag(verb))return true;
  if(receiptFlag(verb)==='sent')return /^(?:전송됨|메시지 ID\s+\S+|[가-힣 ]{1,40}(?:전송|발송) 성공, 영수증 [a-z0-9_-]+)$/i.test(text);
  return /^(?:create|update|edit|modify|add)$/.test(verb)&&/^(?:saved|저장됨|[가-힣 ]{1,40}(?:저장|등록) 성공, 영수증 [a-z0-9_-]+)$/i.test(text);
}
function directReceipt(verb,subject,input,data,result){
  if(negativeReceipt(verb,data)||data?.processed_count===0||counts(data).some(n=>!Number.isSafeInteger(n)||n<1))return false;
  if(!object(data))return data===true||textReceipt(verb,result);
  const cancelled=verb==='cancel'&&/^(?:cancelled|canceled)$/i.test(data.status);
  if(!cancelled&&badStatus(data.status))return false;
  for(const rows of [data.responses,data.results]){
    if(rows!=null&&(!Array.isArray(rows)||!rows.length||rows.some(row=>negativeReceipt(verb,row)||badStatus(row?.status))))return false;
  }
  // 생성이나 복사 결과의 ID는 원본이나 상위 폴더의 ID와 다를 수 있습니다.
  const key=subject+'_id',camel=subject+'Id';
  const actual=data[key]??data[camel]??data.id;
  if(/^(?:change|edit|rename|update|modify|move|archive|delete|remove|trash|untrash|restore)$/.test(verb)){
    const requested=input?.[key]??input?.[camel]??input?.id;
    const returned=[data[key],data[camel],data.id,data[subject]?.id];
    if(validId(requested)&&returned.some(id=>validId(id)&&String(id)!==String(requested)))return false;
    if(negativeReceipt(verb,data[subject]))return false;
    if(validId(requested)&&hasReceipts(data))return batchReceipt(data,[requested],key+'s',verb).complete;
  }
  const flag=receiptFlag(verb);
  if(acknowledged(data)||cancelled||validId(actual)||validId(data[subject]?.id)||flag&&data[flag]===true)return true;
  if(flag==='sent'||verb==='post')return validId(data.message_id)||validId(data.ts);
  if(/^(?:delete|remove|trash|untrash|restore|archive)$/.test(verb))return false;
  return ['event_id','file_id','document_id','spreadsheet_id','presentation_id','sha','html_url','url'].some(k=>validId(data[k]));
}

// 조회 결과의 본문, 제목, 개별 문서의 status 값은 호출 자체의 오류가 아닙니다.
export function assertServiceResult(name,result,args={}){
  if(/^local\.[\w-]+\.open$/.test(name)){
    if(!openedServicePage(name,result))throw Error('요청한 서비스 페이지가 열렸는지 확인하지 못했습니다.');
    return result;
  }
  const data=parse(result);
  const [verb,...parts]=serviceName(name).split('_');
  if(verb==='download'&&(result==null||result===''))throw Error('다운로드 결과를 확인하지 못했습니다.');
  if(!reads.has(verb)){
    const input=parse(args)||{};
    const write=Object.hasOwn(serviceVerbs,verb);
    const key=targetKey(name,input);
    if(key&&(write||data?.responses||data?.results)){
      const ids=serviceTargetIds(name,input);
      if(!ids.length)throw Error('요청 대상 ID를 확인하지 못했습니다.');
      checkBatch(data,ids,key,verb);
    }else if(write?!directReceipt(verb,parts.join('_'),input,data,result):data===false||badStatus(data?.status)){
      throw Error('서비스 작업의 성공을 확인하지 못했습니다. 결과를 확인하기 전에는 같은 변경을 반복하지 마세요.');
    }
  }
  if(explicitFailure(data))throw Error('서비스에서 작업 실패를 반환했습니다.');
  return result;
}

const itemList=/^(?:results|items|rows|records|data|entries|emails|messages|events|contacts|files|tasks|issues|pages|documents|threads|users|projects|tickets|objects)$/i;
const pageKeys=['next_page_token','nextPageToken','next_cursor','nextCursor','cursor','page_token'];
export function nextPage(result){
  const value=parse(result);
  if(object(value))for(const key of pageKeys){
    if(typeof value[key]==='string'&&value[key].trim())return {arg:key,token:value[key]};
  }
  return null;
}
function extractIds(data,field,idKey){
  if(field&&!object(data))return null;
  let items=data;
  if(object(data)){
    if(field)items=data[field];
    else{
      const keys=Object.keys(data).filter(k=>Array.isArray(data[k]));
      const ids=keys.filter(idsKey);
      if(idKey&&idKey!=='id'&&ids.length&&!ids.includes(idKey+'s')&&!ids.includes('ids'))return null;
      const options=ids.length?ids:keys.filter(k=>itemList.test(k)||data[k].some(row=>object(row)&&validId(rowId(row,idKey))));
      if(options.length!==1)return null;
      items=data[options[0]];
    }
  }
  if(!Array.isArray(items))return null;
  const ids=items.map(item=>rowId(item,idKey));
  return ids.every(validId)?[...new Set(ids.map(String))]:null;
}
export function pickIds(result,field){
  return extractIds(parse(result),field)||[];
}
function searchPage(name,result,field,idsTo){
  const data=parse(result);
  const ids=gmailSearch(name)?gmailSearchResults(name,data):extractIds(data,field,idsTo.slice(0,-1));
  const next=nextPage(data);
  if(!ids||explicitFailure(data)||badStatus(data?.status)||(!ids.length&&next)||
    ((data.has_more||data.hasMore||data.truncated)&&!next)||
    pageKeys.some(k=>data[k]!=null&&typeof data[k]!=='string'))
    throw Error('검색 결과나 다음 쪽을 확인하지 못했습니다. 남은 항목 수는 알 수 없습니다.');
  return {ids,next};
}

// callService는 실행 후 validate를 통과한 응답만 성공 이벤트로 기록합니다.
export async function repeatService({searchName,actionName,query,params,idsTo,idsFrom='',batch=100,maxItems=10000,deadline=Infinity,
  callService,progress=()=>{},hardStop=()=>false}){
  const label=serviceActivity(actionName,params);
  const submitted=new Set(),tokens=new Set();
  const continued=Boolean(nextPage(query));
  let total=0,searches=0,page=null,emptyResult=false,unchanged=false,complete=false,failure=false,reason='';
  const mailMove=actionName==='gmail.delete_emails'||actionName==='gmail.batch_modify_email'&&isRestore(params);
  try{
    if(!Number.isSafeInteger(batch)||batch<1||!Number.isSafeInteger(maxItems)||maxItems<1)throw Error('반복 작업 크기가 올바르지 않습니다.');
    repeat:for(let round=0;round<300&&submitted.size<maxItems;round++){
      if(Date.now()>=deadline){reason='작업 시간 제한에 걸려 멈췄습니다';break;}
      let current;
      searches++;
      await callService(searchName,{...query,...(page?{[page.arg]:page.token}:{})},
        raw=>{current=searchPage(searchName,raw,idsFrom,idsTo);});
      const {ids,next}=current;
      if(!ids.length){
        emptyResult=!page;
        complete=true;
        reason=page?'마지막 쪽까지 처리했습니다':'검색 결과가 0개입니다 — 남은 항목이 없습니다';
        break;
      }
      const fresh=ids.filter(id=>!submitted.has(id));
      const overlap=ids.length-fresh.length;
      if((mailMove&&overlap>0)||(!fresh.length&&!next)){
        unchanged=true;
        // 새 ID가 섞여 있어도 원래 위치에 다시 나타난 대상만 빼고 다음 변경 전에 멈춥니다.
        if(gmailMoveSource(actionName,params,query))total=Math.max(0,total-overlap);
        reason='작업 뒤에도 같은 항목이 그대로 검색됩니다. 변경 결과를 확인하지 못했습니다.';
        break;
      }
      for(let i=0;i<fresh.length&&submitted.size<maxItems;i+=batch){
        if(Date.now()>=deadline){reason='작업 시간 제한에 걸려 멈췄습니다';break repeat;}
        const chunk=fresh.slice(i,i+Math.min(batch,maxItems-submitted.size));
        for(const id of chunk)submitted.add(id);
        await callService(actionName,{...params,[idsTo]:chunk},raw=>checkBatch(parse(raw),chunk,idsTo,serviceVerb(actionName)));
        total+=chunk.length;
        progress(label+' · '+total+'개 응답 확인');
      }
      if(submitted.size>=maxItems)break;
      if(page||!fresh.length){
        if(!next){complete=true;reason='마지막 쪽까지 처리했습니다';break;}
        if(tokens.has(next.token)){reason='같은 쪽이 반복되어 남은 항목을 확인하지 못했습니다.';break;}
        tokens.add(next.token);page=next;
      }
    }
    if(!reason)reason=submitted.size>=maxItems?'최대 처리 개수에 도달했습니다. 더 남아 있을 수 있습니다.':'반복 횟수 한도에 도달했습니다. 더 남아 있을 수 있습니다.';
  }catch(error){
    if(hardStop(error))throw error;
    failure=true;
    if(Number.isSafeInteger(error?.confirmedCount))total+=Math.min(submitted.size-total,Math.max(0,error.confirmedCount));
    reason=String(error?.message||error).slice(0,500);
  }
  if(complete&&continued){
    emptyResult=false;complete=false;
    reason='중간 페이지부터 조회해 이전 페이지의 처리 여부를 확인하지 못했습니다.';
  }
  const summary='반복 작업 결과\n- 실행 도구: '+actionName+' ('+label+')\n- 검색: '+searchName+
    '\n- 처리한 항목: '+total+'개 (검색 '+searches+'회)\n- '+(failure?'중간에 실패해 멈췄습니다: ':'끝난 이유: ')+reason+
    '\n확인된 응답 수와 실행한 동작만 보고하세요. 검색 결과 0개는 해당 검색 조건에만 적용됩니다.';
  const report=label+' · '+(total?total+'개에 대한 성공 응답을 확인했습니다. ':'성공이 확인된 항목은 0개입니다. ')+
    (failure?'오류 또는 미확인 항목이 있어 중단했습니다.':reason);
  return {total,searches,complete,emptyResult,unchanged,failure,summary,report,reason};
}
