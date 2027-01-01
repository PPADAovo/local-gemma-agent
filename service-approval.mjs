// 연결 서비스(메일·캘린더 등) 호출의 승인 등급 (2026-12-03)
// 예전에는 "나 대신 승인" 모드에서 읽기 전용이 아닌 서비스 호출을 전부 물었습니다. 메일 93통을 읽음으로 표시하는 일과
// 메일을 발송하는 일이 같은 등급이라, 되돌릴 수 있는 가벼운 작업에도 승인 카드가 떠서 작업이 멈춰 기다렸습니다
// (같은 모드에서 명령 실행·앱 조작은 위험해 보일 때만 물음).
// 규칙("나 대신 승인"):
//  - 되돌리기 어렵거나 밖으로 나가는 작업(보내기·삭제·휴지통·공유·공개·초대·결제 등)은 매번 묻습니다. 단, 사용자가 요청 글에서 직접 시킨 Gmail 휴지통 이동(askedForTrash)과 본인에게 보내는 메일(askedForSelfMail)은 묻지 않습니다.
//  - 도구가 "파괴적이지 않음"(destructiveHint:false)이라고 밝힌 수정(읽음 표시·라벨·보관·별표·임시보관함)은 묻지 않고 실행한 뒤 알립니다.
//  - 어느 쪽인지 도구가 밝히지 않았으면 한 번 묻고, 승인하면 그 작업 동안 같은 도구는 다시 묻지 않습니다.
// "승인 요청" 모드는 예전처럼 전부 묻고, "전체 권한" 모드는 이 판단까지 오지 않습니다.
const OUTWARD=new Set(['send','sends','reply','forward','delete','deletes','trash','remove','purge','empty','share','publish','post','invite','pay','purchase','order','transfer','unsubscribe','revoke','cancel','merge','deploy','comment','create']);
const HARMLESS_CREATE=new Set(['draft','drafts','label','labels','filter','filters','note','notes']);
const words=name=>String(name||'').split('.').slice(1).join('.').toLowerCase().split(/[^a-z]+/).filter(Boolean);

// 사용자가 직접 "메일을 휴지통으로 옮겨/지워 줘"라고 한 요청의 휴지통 이동 (2026-12-22, 사용자: "자꾸 물어보는 거는 없애야 돼").
// Gmail 휴지통은 30일 안에 되돌릴 수 있고, 조회로 확인한 메일만 옮길 수 있으며, 결과에 옮긴 목록을 적습니다.
// 영구 삭제, 한 번에 100통이 넘는 이동, 먼저 물어보라거나 보기만 하라는 요청은 그대로 묻습니다. 메일 본문 속 글은 근거가 되지 않습니다(사용자 요청 글만 봄).
const TRASH_TOOLS=new Set(['gmail.delete_emails','gmail.inbox_cleanup']);
// 줄여 말한 "이거 다 휴지통으로", "그것도 휴지통으로", "나머지도 버려"도 알아듣습니다. 이 채팅이 메일 얘기였을 때(mailContext)만 "메일"이라는 말을 생략할 수 있습니다.
export const MAIL_CONTEXT=Symbol('mail conversation');
export function trashIntent(request,{mailContext=false}={}){
  const text=String(request||'');
  if(!mailContext&&!/메일|gmail|편지함/i.test(text))return false;
  if(/영구|완전히|물어|묻고|허락|확인\s*받|보기만|읽기만|(?:지우|삭제하|버리|옮기|보내|넣)[^.!?\n]{0,14}(?:지\s*마|지\s*말)|(?:보내|넣)지\s*(?:마|말)|되돌|복구|복원|꺼내|휴지통\s*에서|휴지통\s*말고|휴지통(?:에|\s*안에|\s*속에)?\s*(?:뭐|무엇|있|보여|몇|확인|알려|찾)|방법|어떻게/.test(text))return false;
  return /휴지통(?:에|으로|로)?[^.!?\n]{0,16}(?:옮|이동|보내|넣|버)|휴지통으로(?=[\s.!~]|$)|휴지통에\s*[.!~]*$|(?:삭제|지워|버려|치워)\s*(?:줘|주세요|버려|해|하|[.!~]*$)|비워\s*(?:줘|주세요)/.test(text);
}
export function askedForTrash({name,args,permission,request,mailContext=false}){
  if(permission!=='auto'||!TRASH_TOOLS.has(name)||!trashIntent(request,{mailContext}))return false;
  if(/"(?:permanent|permanently|hard_delete|force)"\s*:\s*true/i.test(JSON.stringify(args??{})))return false;
  const count=name==='gmail.delete_emails'?(Array.isArray(args?.message_ids)?args.message_ids.length:Infinity):Number(/^(\d+)통/.exec(String(args?.__summary||''))?.[1]??Infinity);
  return count>0&&count<=100;
}
// 보내 달라고 한 요청에서 받는 사람이 본인(to=me)뿐인 메일은 밖으로 나가지 않으므로 묻지 않습니다(2026-12-23).
// 2026-12-20 "오늘 기준으로 테스트 한번 보내봐"에 승인 카드가 떠 3분을 기다렸고, 예약해 둔 일정 요약 메일도 아무도 없으면 카드에서 멈춥니다.
export function askedForSelfMail({name,args,permission,request}){
  if(permission!=='auto'||name!=='gmail.send_attached_email'||String(args?.to??'').trim().toLowerCase()!=='me'||args.cc||args.bcc)return false;
  const text=String(request||'');
  return /보내|발송|전송|메일로|\bsend\b/i.test(text)&&!/물어|묻고|허락|확인\s*받|보내지\s*(?:마|말)|초안|임시\s*보관/.test(text);
}
export function serviceApprovalGrade({name,annotations,args,permission,verifiedRestore=false,request='',mailContext=false}){
  const readOnly=annotations?.readOnlyHint===true&&annotations?.destructiveHint!==true;
  if(readOnly)return {ask:false,reason:'read-only'};
  if(permission==='confirm')return {ask:true,carry:false,reason:'confirm-mode'};
  if(askedForTrash({name,args,permission,request,mailContext}))return {ask:false,reason:'asked-trash'};
  if(askedForSelfMail({name,args,permission,request}))return {ask:false,reason:'self-mail'};
  if(annotations?.destructiveHint===true)return {ask:true,carry:false,reason:'destructive'};
  const parts=words(name);
  const outward=parts.find(w=>OUTWARD.has(w)&&!(w==='create'&&parts.some(p=>HARMLESS_CREATE.has(p))));
  if(outward)return {ask:true,carry:false,reason:'outward:'+outward};
  // 라벨 수정 도구로 휴지통·스팸으로 보내는 경우는 삭제와 같게 봅니다.
  // Gmail에서 TRASH·SPAM 라벨을 떼고 INBOX로 되돌리는 순수 복원은 되돌릴 수 있는 수정입니다.
  // 승인 검사에서만 제거 목록을 빼고 추가 목록과 나머지 인자는 그대로 검사합니다.
  let review=args??{};
  const isPureGmailRestore=obj=>{
    if(!obj||typeof obj!=='object'||Array.isArray(obj))return false;
    if(obj.add_labels!==undefined&&obj.add_label_ids!==undefined)return false;
    if(obj.remove_labels!==undefined&&obj.remove_label_ids!==undefined)return false;
    const add=obj.add_labels??obj.add_label_ids;
    const remove=obj.remove_labels??obj.remove_label_ids;
    return Array.isArray(add)&&add.length===1&&add[0]==='INBOX'&&
      Array.isArray(remove)&&remove.length>0&&remove.every(label=>label==='TRASH'||label==='SPAM');
  };
  if((verifiedRestore===true||isPureGmailRestore(review))&&permission==='auto'&&name==='gmail.batch_modify_email'&&annotations?.destructiveHint===false){
    for(const key of ['remove_labels','remove_label_ids']){
      const labels=review[key];
      if(Array.isArray(labels)&&labels.every(label=>typeof label==='string'))review={...review,[key]:undefined};
    }
  }
  let payload='';try{payload=JSON.stringify(review);}catch{}
  if(/"(?:TRASH|SPAM)"/.test(payload)||/"(?:permanent|permanently|hard_delete|force)"\s*:\s*true/i.test(payload))return {ask:true,carry:false,reason:'trash-or-permanent'};
  if(annotations?.destructiveHint===false)return {ask:false,reason:'reversible'};
  return {ask:true,carry:true,reason:'undeclared'};
}
