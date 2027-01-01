export function mailboxOnly(text){
 const input=String(text??'');
 return /(?:AI|에이아이|로컬)\s*우편함/iu.test(input);
}
export function guardMailboxDestination(input,tool){
 if(mailboxOnly(input)&&/^gmail\.(?:send|forward|reply|create_draft|update_draft)/i.test(tool))
  throw Error('요청한 목적지는 로컬 AI 우편함입니다. 이메일을 전송하거나 작성할 수 없습니다.');
}
