import {isRestore} from './gmail-outcome.mjs';

// 모델이 JSON 인자로 검증 표시를 만들어 낼 수 없게 합니다.
export const VERIFIED_RESTORE=Symbol('verified Gmail restore');
const REQUIRE_IMPORTANT=Symbol('Gmail restore requires IMPORTANT');

function resultData(value){
  if(typeof value==='string')try{value=JSON.parse(value);}catch{return null;}
  if(!value||typeof value!=='object'||Array.isArray(value)||value.error||value.isError||value.success===false||value.ok===false)return null;
  return value;
}

// 요청 성공과 실제 위치 확인을 분리합니다. 읽은 메일의 본문과 머리글은 모델·로그로 보내지 않습니다.
export async function verifyGmailRestore(action,args,receipt,call){
  const success=resultData(receipt)?.success===true;
  const verified_inbox_ids=[];
  // 2026-12-19: 실행 뒤 읽어서 확인하는 일은 범위 검증(VERIFIED_RESTORE)과 따로입니다. 복구 방향 호출이면 요청 문장 모양과 상관없이 읽어 확인합니다
  // ("복구하고 정리까지 다시"처럼 범위가 없는 요청은 Gmail이 성공으로 답해도 항상 "확인 0통"이었음).
  if(success&&(action?.[VERIFIED_RESTORE]===true||isRestore(args))){
    const ids=Array.isArray(args?.message_ids)?[...new Set(args.message_ids.filter(id=>typeof id==='string'&&id.trim()))]:[];
    let retries=12;
    for(let offset=0;offset<ids.length;offset+=100){
      const chunk=ids.slice(offset,offset+100);
      async function readBatch(group){
      let data;
      try{data=resultData(await call('',{name:'gmail.batch_read_email',args:{message_ids:group}}));}
      catch(error){
        if(error?.name==='AbortError'||/TASK_DEADLINE|USER_HANDOFF_STOP|CANCEL|EXTERNAL_FAILED|ABORT/.test(String(error?.code||''))||
          /작업을?\s*(?:중지|취소)|작업 시간 제한|승인을 거부|사용자가 작업을 승인하지 않았습니다/.test(String(error?.message||error)))throw error;
        if(/401|403|429|permission|forbidden|인증|권한|로그인/i.test(String(error)))retries=0;
        return new Map();
      }
      if(!Array.isArray(data?.responses))return new Map();
      const observed=new Map();
      for(const row of data.responses){
        const id=row?.id;
        if(typeof id!=='string')continue;
        const labels=resultData(row)?.label_ids;
        observed.set(id,!observed.has(id)&&Array.isArray(labels)&&labels.every(l=>typeof l==='string')&&
          labels.includes('INBOX')&&!labels.includes('TRASH')&&!labels.includes('SPAM')&&
          (!action?.[REQUIRE_IMPORTANT]||labels.includes('IMPORTANT')));
      }
      return observed;
      }
      const observed=await readBatch(chunk);
      const missing=chunk.filter(id=>!observed.has(id));
      const size=Math.min(10,Math.floor(chunk.length/2));
      for(let i=0;size&&i<missing.length&&retries>0;i+=size){
        retries--;
        const group=missing.slice(i,i+size);
        const extra=await readBatch(group);
        for(const id of group)if(extra.get(id))observed.set(id,true);
      }
      for(const id of chunk)if(observed.get(id))verified_inbox_ids.push(id);
    }
  }
  return JSON.stringify({success,verified_inbox_ids});
}

// 차단에만 쓰는 넓은 조건입니다. 문장이 모호하거나 추가 조건이 있어도 삭제를 막되,
// 자동으로 변경할 범위는 아래 gmailRestoreScope가 별도로 엄격하게 판정합니다.
export function isGmailRestoreRequest(request){
  const text=String(request||'').replace(/\s+/g,'').toLowerCase();
  if(!/메일|편지함|휴지통|스팸|mail|inbox|trash|spam/.test(text))return false;
  return /복구|복원|되돌|돌려놔|돌려놓|살려|살리|restore|recover|untrash/.test(text)||
    (/휴지통|스팸|trash|spam/.test(text)&&/받은편지함으로|중요편지함으로|to(?:the)?inbox/.test(text));
}

const readTools=new Set(['search_email_ids','search_emails','batch_read_email','batch_read_email_threads',
  'read_email','read_email_thread','read_attachment','list_labels','list_drafts','list_sending_addresses','get_profile']);
const addsTrashOrSpam=args=>{
  if(!args||typeof args!=='object')return false;
  for(const key of ['add_labels','add_label_ids'])
    if(Array.isArray(args[key])&&args[key].some(l=>l==='TRASH'||l==='SPAM'))return true;
  return false;
};
const cleanupTool=name=>/(?:^|_)(?:delete|trash|modify|labels?|archive|cleanup|remove|move)(?:_|$)/.test(name);
// 2026-12-19: 범위가 인정되지 않은 복구 요청("휴지통에 있는 메일 3통 복구해줘" 등)은 조회만 허용돼 어떤 길로도 끝나지 않았습니다.
// 복구 요청 문장 안에 별도의 정리·삭제 지시가 있는지 판별합니다.
// "어제 지운 메일", "삭제된 메일", "정리하다가 지운 메일"처럼 과거 상태 수식어는 제외합니다.
export function hasGmailCleanupIntent(request){
  const text=String(request||'').replace(/[ \t\r]+/g,' ').trim();
  if(!text)return false;
  return /(?:정리)(?:\s*(?:해(?!서\s*(?:지운|지워|없어|사라|삭제|빠진|날아))|하(?:고|기|세|시|자|라)|할|부탁|까지|도|다시|진행|시작|처리|작업|좀)|(?=[.!?,~ ]*(?:$|\n)))/.test(text)||
    /(?:삭제|제거)(?:\s*(?:해|하(?:고|기|세|시|자|라)|할|부탁|까지|도|다시|처리|좀)|(?=[.!?,~ ]*(?:$|\n)))/.test(text)||
    /(?:지워(?!진|버린|졌)|지우(?:고|기|세|시|자|라|려)|지울|비워(?!진|졌)|비우(?:고|기|세|시|자|라)|비울|버려(?!진|졌)|버리(?:고|기|세|시|자|라)|버릴)/.test(text)||
    /(?:휴지통|스팸함?)(?:\s*(?:으로|에)\s*(?:보내(?!진|졌)|옮겨(?!진|졌)|옮기(?:고|기|세|시|자|라)|넣어(?!진|졌)|넣(?:고|기|세|시|자|라)|이동(?:해|하(?:고|기|세|시|자|라)|시켜)|처리)|\s*처리)/.test(text)||
    /\b(?:clean\s*up|cleanup|purge|empty|delete|remove)\b|(?:move|send)\s+(?:\w+\s+){0,3}to\s+(?:the\s+)?(?:trash|spam)\b/i.test(text);
}
export function assertGmailRestoreRead(action,hint,request=''){
  if(action.tool!=='plugin_call'||!action.path?.startsWith('gmail.'))return;
  if(readTools.has(action.path.slice('gmail.'.length)))return;
  let args=null;
  try{const parsed=JSON.parse(action.text||'{}');if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))args=parsed;}catch{}
  if(action.path==='gmail.inbox_cleanup'&&args?.mode==='preview')return;
  const req=String(request||'').trim();
  if(req){
    const negatedRestore=/(?:복구|복원|되돌|살려|살리)\s*(?:하지\s*말|말고|안\s*하|않고|금지)/.test(req);
    if(action.path==='gmail.batch_modify_email'&&args&&isRestore(args)&&!addsTrashOrSpam(args)&&!negatedRestore)return;
    // 정리·삭제를 함께 요청했더라도 여는 것은 정리·삭제 계열 도구뿐입니다. 발송·초안 같은 다른 변경은 계속 막습니다.
    if(hasGmailCleanupIntent(req)&&cleanupTool(action.path.slice('gmail.'.length)))return;
  }
  const fallback=req
    ?'복구만 요청한 경우에는 gmail.batch_modify_email(add_labels=["INBOX"], remove_labels=["TRASH"] 또는 ["SPAM"]) 복구 호출과 조회만 허용합니다.'
    :'복구할 메일의 범위가 확실하지 않아 조회만 허용합니다.';
  throw Error('메일 복구 요청이므로 삭제나 다른 변경을 실행하지 않았습니다. '+(hint||fallback));
}

// 복구 요청에서는 삭제 도구와 복구 도구를 바꿔 쓰면 안 됩니다. 잘못 고른 호출은
// 고쳐서 대신 실행하지 않고, 정확한 조회 조건과 도구를 모델에 다시 알려 줍니다.
export function gmailRestoreScope(request){
  const task=String(request||'').replace(/\s+/g,'');
  const command=/(?:복구|복원)(?:해|시켜|해주세요|해줘|시켜줘|시켜주세요|부탁해|부탁합니다|바람)?[.!;~]*$/;
  if(!/메일|편지함|gmail/i.test(task)||!command.test(task))return null;
  // 일반·중요 메일 외에 더 제한하는 조건이 남으면 자동 복구로 해석하지 않습니다.
  const target=task.replace(command,'').replace(/^아니[,，]?/,'');
  const extra=target.replace(/gmail|이메일|지메일|메일|받은편지함|편지함|휴지통|trash|스팸함?|spam|중요한?|important|들어간|있는|있던|모든|모두|전부|전체|다시|원래|으로|에서|것|거|[의에로만을를은는다]/gi,'');
  if(extra)return null;
  const labels=[];
  if(/휴지통|trash/i.test(request))labels.push('TRASH');
  if(/스팸|spam/i.test(request))labels.push('SPAM');
  if(labels.length!==1)return null;
  const from=labels[0];
  if(/중요|important/i.test(task))labels.push('IMPORTANT');
  const verified=new Set(),pages=new Set(),observed=new Set();
  const matchesFilters=args=>{
    if(!args||typeof args!=='object'||Object.keys(args).some(k=>!['label_ids','query','max_results','next_page_token'].includes(k))||
      (args.label_ids!=null&&!Array.isArray(args.label_ids))||(args.query!=null&&typeof args.query!=='string')||
      (args.max_results!=null&&(!Number.isInteger(args.max_results)||args.max_results<1)))return false;
    const filter=new Set(args.label_ids??[]);
    for(const token of (args.query??'').trim().toLowerCase().split(/\s+/).filter(Boolean)){
      if(!/^(?:in:trash|in:spam|is:important|label:(?:trash|spam|important))$/.test(token))return false;
      filter.add(token.split(':')[1].toUpperCase());
    }
    return filter.size===labels.length&&labels.every(l=>filter.has(l));
  };
  // 뒤쪽 결과가 비었다고 해서 앞쪽까지 비었다고 단정할 수 없습니다.
  const matchesSearch=args=>matchesFilters(args)&&!args.next_page_token;
  const hint='gmail.search_email_ids의 label_ids='+JSON.stringify(labels)+'로 요청 범위만 조회하고, 그 결과의 ID로 gmail.batch_modify_email을 사용하세요. remove_labels=["'+from+'"], add_labels=["INBOX"]입니다. 삭제 도구는 복구할 수 없습니다. 다른 조건도 유지하고 작업 뒤 같은 조건으로 다시 조회하세요.';
  return {
    hint,matchesSearch,
    target:(from==='TRASH'?'휴지통':'스팸함')+'의 '+(labels.includes('IMPORTANT')?'중요 ':'')+'메일',
    get knownCount(){return observed.size;},
    async run(action,execute){
      const {path:name}=action;
      if(action.tool!=='plugin_call'||!name?.startsWith('gmail.'))return execute(action);
      const args=JSON.parse(action.text||'{}');
      if(name==='gmail.batch_modify_email'){
        const add=args.add_labels;
        const remove=args.remove_labels;
        if(Object.keys(args).some(key=>!['message_ids','add_labels','remove_labels'].includes(key))||
          !Array.isArray(add)||add.length!==1||add[0]!=='INBOX'||
          !Array.isArray(remove)||remove.length!==1||remove[0]!==from||
          !Array.isArray(args.message_ids)||!args.message_ids.length||args.message_ids.some(id=>!verified.has(id)))
          throw Error('복구 방향이나 조회한 메일 범위가 맞지 않아 변경하지 않았습니다. '+hint);
        return execute({...action,[VERIFIED_RESTORE]:true,[REQUIRE_IMPORTANT]:labels.includes('IMPORTANT')});
      }
      assertGmailRestoreRead(action,hint);
      // 새 검색으로 범위를 갱신하면 이전 결과에만 있던 ID는 변경할 수 없습니다.
      if(name==='gmail.search_email_ids'&&matchesSearch(args)){verified.clear();pages.clear();}
      const result=await execute(action);
      if(name==='gmail.search_email_ids'&&matchesFilters(args)&&(!args.next_page_token||pages.has(args.next_page_token))){
        const data=resultData(result);
        if(!Array.isArray(data?.message_ids)||data.message_ids.some(id=>typeof id!=='string'||!id.trim()))return result;
        for(const id of data.message_ids){verified.add(id);observed.add(id);}
        if(typeof data.next_page_token==='string'&&data.next_page_token)pages.add(data.next_page_token);
      }
      return result;
    }
  };
}
