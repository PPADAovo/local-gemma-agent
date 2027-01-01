// 모델의 설명과 별도로, 이번 실행에서 확인한 메일만 셉니다.
import {trashIntent} from './service-approval.mjs';
import {batchReceipt,badStatus,explicitFailure} from './service-receipts.mjs';
import {MAIL} from './request-patterns.mjs';
export function serviceObject(value){
  if(typeof value==='string')try{value=JSON.parse(value);}catch{return null;}
  return value&&typeof value==='object'&&!Array.isArray(value)?value:null;
}
const failed=data=>!data||data.error||data.isError||data.ok===false||data.success===false;
const searchIds='gmail.search_email_ids',searchMail='gmail.search_emails';
export const gmailSearch=name=>name===searchIds||name===searchMail;
const trash='gmail.delete_emails',modify='gmail.batch_modify_email';
export const isRestore=(args={})=>Array.isArray(args.add_labels)&&args.add_labels.includes('INBOX')&&
  Array.isArray(args.remove_labels)&&args.remove_labels.some(label=>['TRASH','SPAM'].includes(label));
// 보낸 사람이나 중요 표시만으로 다시 검색하면 이동을 마친 메일도 나올 수 있습니다.
export function gmailMoveSource(name,args,query={}){
  const labels=new Set(Array.isArray(query.label_ids)?query.label_ids:[]);
  const tokens=String(query.query||'').trim().toLowerCase().split(/\s+/);
  if(!tokens.includes('or'))for(const token of tokens){
    const m=token.match(/^(?:in|label):(inbox|trash|spam)$/);
    if(m)labels.add(m[1].toUpperCase());
  }
  if(name===trash)return ['TRASH','INBOX','SPAM'].find(l=>labels.has(l));
  if(name===modify&&isRestore(args))return ['TRASH','SPAM'].find(l=>labels.has(l)&&args.remove_labels.includes(l));
}
export function operationLabel(name,args){
  if(gmailSearch(name))return 'Gmail 메일 검색';
  if(name===trash)return 'Gmail 휴지통 이동';
  if(name===modify)return isRestore(args)?'Gmail 받은편지함 복구':'Gmail 라벨 변경';
  return name;
}
export function gmailActivity(action){
  if(action?.tool!=='plugin_call'||!action.path?.startsWith('gmail.'))return '';
  const label=operationLabel(action.path,serviceObject(action.text)||action.args||{});
  return label===action.path?'':label;
}

export function checkRepeatInput(search,query,action,params,idsTo){
  if(!query||!params)throw Error('검색 조건과 작업 인수는 올바른 JSON 객체여야 합니다. 조건을 비워서 실행하지 않았습니다.');
  if(search.startsWith('gmail.')&&!gmailSearch(search))throw Error('Gmail 검색에는 메일 검색 도구만 사용할 수 있습니다.');
  if(!action.startsWith('gmail.'))return;
  if(!gmailSearch(search)||idsTo!=='message_ids')throw Error('Gmail의 메일 검색 도구와 message_ids가 필요합니다.');
  const labels=query.label_ids;
  if(!(typeof query.query==='string'&&query.query.trim())&&
    !(Array.isArray(labels)&&labels.length&&labels.every(l=>typeof l==='string'&&l.trim())))
    throw Error('Gmail 반복 작업에 검색 조건이 없어 실행하지 않았습니다.');
}

export function gmailSearchResults(name,data){
  const ids=name===searchIds?data?.message_ids:Array.isArray(data?.emails)?data.emails.map(row=>row?.id):null;
  if(failed(data)||explicitFailure(data)||badStatus(data?.status)||!Array.isArray(ids)||ids.some(id=>typeof id!=='string'||!id.trim())||
      (!ids.length&&(data.next_page_token||data.has_more||data.truncated)))throw Error('Gmail 검색 결과를 확인하지 못했습니다. 남은 메일 수는 알 수 없습니다.');
  return [...new Set(ids)];
}

function checkBatch(ids,confirmed,label){
  if(confirmed!==ids.length){
    const error=Error(label+' 확인 '+confirmed+'통, 실패 또는 미확인 '+(ids.length-confirmed)+'통입니다. 같은 변경을 반복하지 마세요.');
    error.confirmedCount=confirmed;
    throw error;
  }
}

export function gmailOutcome(request,initialScope,hints={}){
  const moved=new Set(),attempted=new Set(),restored=new Set(),submitted=new Set();
  const reappearedMoves=new Set(),reappearedRestores=new Set();
  let lastSearch,modifyArgs,movedSince=null,trashChecks=0;
  const sameSearch=(a,b)=>String(a?.query||'').trim()===String(b?.query||'').trim()&&JSON.stringify(a?.label_ids||[])===JSON.stringify(b?.label_ids||[]);
  function reappeared(name,found){
    const [confirmed,conflicts]=name===trash?[moved,reappearedMoves]:[restored,reappearedRestores];
    for(const id of found)if(confirmed.has(id))conflicts.add(id);
  }
  const target=initialScope?.target||'메일';
  const wantsAll=/모두|전부|전체|모든|비워|비우|\ball\b|(?:^|\s)(?:싹\s*)?다(?=[\s.,!~]|$)|싹/i.test(request);
  // 조회만 요청했거나 삭제를 금지한 문장에는 휴지통 이동을 제안하지 않습니다.
  const finalClause=String(request).trim().split(/[.!?。]\s+|\n+|(?:그리고|한\s*다음|하고)\s+/).at(-1);
  const shortTrash=()=>hints.mailContext===true&&trashIntent(request,{mailContext:true});
  const wantsTrash=MAIL.test(finalClause)&&/(?:삭제해|지워|휴지통(?:으로|에)\s*(?:옮겨|보내|넣어))\s*(?:줘|주세요)?[.!\s]*$/.test(finalClause)&&
    !/삭제하지|지우지|말고|금지|방법|어떻게/.test(request);
  let empty=false,lastFilter=null,needsCheck=false,seen=false,problem=false,exhausted=false,stuck=false,rejected=false,otherWrite=false;
  async function run(action,execute,scope){
    const name=action.path;
    if(!name?.startsWith('gmail.'))return execute(action);
    seen=true;
    const args=JSON.parse(action.text||'{}');
    const recovering=name===modify&&isRestore(args);
    if(name===modify)modifyArgs=args;
    const ids=Array.isArray(args.message_ids)?[...new Set(args.message_ids)]:[];
    const exact=scope&&name===searchIds&&scope.matchesSearch(args);
    if(exact){empty=false;needsCheck=false;lastFilter=args;}
    if(recovering||name===trash){
      const targetSet=recovering?submitted:attempted;
      if(!ids.length||ids.some(id=>targetSet.has(id)))throw Error('이미 요청한 메일이 있거나 대상이 비어 있어 변경을 반복하지 않았습니다.');
      for(const id of ids)targetSet.add(id);
      empty=false;exhausted=false;
    }
    if(recovering)needsCheck=true;
    const result=await execute(action);
    const data=serviceObject(result);
    if(gmailSearch(name)){
      const found=gmailSearchResults(name,data);
      // 휴지통으로 옮긴 뒤 같은 조건으로 다시 찾아 0통이면 "모두"가 끝난 것입니다. 옮긴 메일이 또 나오면 불확실로 남깁니다.
      if(movedSince&&sameSearch(args,movedSince)){
        if(!found.length)exhausted=true;else reappeared(trash,found);
      }
      lastSearch={args,found};
      if(exact){
        empty=found.length===0;
        if(empty)reappearedRestores.clear();
        else reappeared(modify,found);
      }
    }else if(name===trash){
      // Gmail 휴지통 이동에는 각 message_id에 대한 명시적 성공 응답이 필요합니다.
      const responses=Array.isArray(data?.responses)?data.responses.map(row=>
        typeof row?.message_id==='string'&&row.success===true?row:{message_id:row?.message_id,success:false}):[];
      const confirmed=failed(data)?[]:batchReceipt({...data,responses},ids,'message_ids','delete').confirmed;
      for(const id of confirmed)moved.add(id);
      if(confirmed.length&&lastSearch)movedSince=lastSearch.args;
      checkBatch(ids,confirmed.length,operationLabel(name,args));
    }else if(recovering){
      const confirmed=!failed(data)&&data.success===true&&Array.isArray(data.verified_inbox_ids)?
        batchReceipt(data,ids,'message_ids','restore').confirmed:[];
      for(const id of confirmed)restored.add(id);
      needsCheck=true;
      checkBatch(ids,confirmed.length,operationLabel(name,args));
    }else if(name===modify&&(failed(data)||data.success!==true||!ids.length||!batchReceipt(data,ids,'message_ids','modify').complete)){
      problem=true;
      throw Error('Gmail 라벨 변경 결과를 확인하지 못했습니다.');
    }else if(name===modify||name==='gmail.apply_labels_to_emails'||(name==='gmail.inbox_cleanup'&&args.mode==='apply')){
      otherWrite=true;
    }
    return result;
  }
  function report(answer,scope){
    const plain=String(answer).replace(/[\s*:_]/g,'');
    const claim=/(?:복구|복원)(?:를|가|이|는)?(?:했|됐|되었|완료(?!알림|안내|메일을찾)|마쳤|끝났)|받은편지함(?:으로|에).{0,25}(?:이동했|이동되|옮겼|돌아왔|돌려놨|복구|복원)/.test(plain);
    const mailClaim=claim&&(seen||/메일|편지함|gmail/i.test(answer));
    let trashReport='';
    if(attempted.size){
      const uncertain=attempted.size-moved.size;
      const current=moved.size-reappearedMoves.size;
      const incomplete=problem||reappearedMoves.size>0||(wantsAll&&!exhausted);
      trashReport=(current?'Gmail에서 메일 '+current+'통의 휴지통 이동 요청이 성공했습니다.':'Gmail에서 휴지통 이동이 확인된 메일은 0통입니다.')+
        (reappearedMoves.size?' '+reappearedMoves.size+'통은 요청에 성공 응답을 받았지만 같은 조건으로 다시 검색되어 이동 결과가 불확실합니다.':'')+
        (uncertain?' 나머지 '+uncertain+'통은 실패했거나 결과를 확인하지 못했습니다.':'')+
        (stuck?' 이 도구로는 휴지통을 비울 수 없습니다.':
          incomplete?' 전체 대상 중 남은 메일이 있는지 확인하지 못했습니다.':'')+
        (current&&hints.kept?' '+hints.kept:'')+(current?' 옮긴 메일은 30일 안에 휴지통에서 되돌릴 수 있습니다.':'');
      if(!submitted.size)return {text:trashReport+(mailClaim?' 받은편지함으로 복구된 기록은 없습니다.':''),
        complete:!uncertain&&!incomplete&&!initialScope};
    }
    if(submitted.size){
      const missing=submitted.size-restored.size;
      const current=restored.size-reappearedRestores.size;
      const scopedDone=Boolean(!attempted.size&&scope&&empty&&!missing&&!problem&&!reappearedRestores.size&&scope.knownCount===restored.size);
      const unscopedDone=Boolean(!attempted.size&&!scope&&!initialScope&&!wantsAll&&current>0&&!missing&&!problem&&!reappearedRestores.size);
      const done=scopedDone||unscopedDone;
      return {text:[trashReport,
        unscopedDone?'요청한 '+current+'통이 모두 받은편지함으로 돌아온 것을 확인했습니다.':
          current?target+' '+current+'통이 받은편지함으로 돌아온 것을 확인했습니다.':'',
        reappearedRestores.size?reappearedRestores.size+'통은 이동 직후 받은편지함에서 확인했지만 원래 조건으로 다시 검색되어 현재 위치가 불확실합니다.':'',
        missing?'복구를 요청한 '+submitted.size+'통 중 '+missing+'통은 이동 결과를 확인하지 못했습니다.':'',
        scopedDone?'같은 조건으로 다시 검색한 결과 남은 대상은 0통입니다.':unscopedDone?'':'전체 복구 여부는 확인되지 않았습니다.'
      ].filter(Boolean).join(' '),complete:done};
    }
    if(scope&&empty&&!scope.knownCount&&!problem)return {text:'현재 '+target+' 중 복구 대상은 0통입니다. 이번에 변경한 메일은 없습니다.',complete:true};
    if(initialScope||mailClaim)return {text:(rejected?'복구 조건과 맞지 않는 반복 작업을 차단했습니다. ':'')+
      '이번 실행에서 Gmail 메일이 받은편지함으로 복구된 것을 확인하지 못했습니다.',complete:false};
    if(rejected&&!otherWrite)return {text:'조회 조건이나 실행 도구가 맞지 않아 Gmail 반복 작업을 실행하지 않았습니다.',complete:false};
    if((seen&&!otherWrite&&/삭제(?:를|가)?(?:했|됐|되었|완료)|휴지통으로(?:이동했|옮겼)/.test(plain))||problem)
      return {text:'Gmail 작업 결과를 확인하지 못했습니다. 전체 처리 여부는 미확인 상태입니다.',complete:false};
    return null;
  }
  return {run,report,markProblem:()=>{problem=true;},rejectInput:()=>{rejected=true;},
    repeatEnd(name,emptyResult,unchanged){
      const source=unchanged&&lastSearch&&gmailMoveSource(name,modifyArgs,lastSearch.args);
      if(source)reappeared(name,lastSearch.found);
      if(name===trash){exhausted=emptyResult;stuck=source==='TRASH';}
      if(!emptyResult&&(name===trash||unchanged))problem=true;
    },
    get needsWork(){return !empty&&!submitted.size&&!attempted.size;},
    get pendingTrashSearch(){
      if(!(wantsTrash||shortTrash())||!lastSearch||attempted.size||submitted.size||otherWrite||problem||rejected)return null;
      if(lastSearch.found.length)return 'matches';
      return exhausted?null:'empty';
    },
    // "모두 옮겨 줘"를 끝냈는지 앱이 같은 조건으로 한 번 더 찾아보게 합니다. 남은 것이 있으면 모델이 이어서 옮깁니다
    // (2026-12-22: 8통을 옮기고도 "남은 메일이 있는지 확인하지 못했습니다"로 미완료 처리됨).
    trashRecheck(){
      if(!wantsAll||!movedSince||exhausted||problem||stuck||rejected||initialScope||submitted.size||attempted.size!==moved.size||reappearedMoves.size||trashChecks>=8)return null;
      if(gmailMoveSource(trash,{},movedSince)==='TRASH'||!String(movedSince.query||'').trim()&&!movedSince.label_ids?.length)return null;
      if(lastSearch.args!==movedSince)return null;
      trashChecks++;
      return {name:searchIds,args:{...movedSince,page_token:undefined,next_page_token:undefined}};
    },
    get recheck(){return needsCheck&&lastFilter;}};
}
