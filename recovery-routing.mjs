/** Recovery only changes the next proposed step. The existing executor still checks every permission. */
export const recoveryGuide='실패한 호출은 반복하지 마세요. 현재 상태를 먼저 읽고 같은 요청 범위에서 다른 도구나 조회 방식으로 남은 단계만 처리한 뒤 실제 결과를 검증하세요. 발송·삭제·결제·저장 등 변경 여부가 불명확하면 조회만 하고, 이미 처리된 항목이나 변경 여부가 불명확한 항목에는 다시 쓰지 마세요. 승인·거부·로그인·접근 제한은 우회하지 마세요. 기술적 방법 선택을 사용자에게 넘기지 말고 안전한 대안이 없으면 확인된 결과와 막힌 이유만 보고하세요.';
export function methodQuestion(text){
  const q=String(text).replace(/(?:\s+#[^\s#]+)+\s*$/,'').trim().split(/\n/).filter(Boolean).at(-1)||'';
  if(/허용|동의|승인|권한|로그인|인증|비밀번호|결제|덮어|어느|어떤|받는 사람|누구|선택할|추가 비용|외부 공유|다른 계정/.test(q))return false;
  return /(?:다른\s*(?:방법|도구|경로|방식)|브라우저|다시\s*(?:한번|한 번|시도|실행|진행|확인)|재시도|재실행|직접\s*(?:열|접속)|어떻게\s*(?:할|진행|처리))/.test(q)&&/(?:까요|볼까|할까|해\s*볼|해볼|시도|방법.{0,12}알려|[?？])/.test(q);
}
export function decisionCard(type,question,options=[]){
  let text=String(question).trim();
  if(type==='input')text=text.replace(/(?:\s+#[^\s#]+)+\s*$/,'').replace(/\*\*([^*\n]+)\*\*/g,'$1').trim();
  let picks=[...new Set((Array.isArray(options)?options:[]).filter(o=>typeof o==='string').map(o=>o.trim()).filter(o=>o&&!/^(작업 중지|중지|건너뛰기)$/.test(o)))];
  if(!picks.length&&type==='input'){
    const lines=[...text.matchAll(/^\s*\d+[.)]\s+([^\n]+)/gm)].map(m=>m[1].trim());
    if(lines.length>=2&&lines.length<=6&&lines.every(x=>x.length<=100&&!/[?？]/.test(x)))picks=lines;
  }
  if(type==='approve')return {title:'진행 여부를 선택해 주세요',question:text,options:['네, 진행해 주세요','아니요, 멈춰 주세요'],choicesOnly:true};
  if(type==='manual')return {choicesOnly:true,title:'직접 해 주세요',question:text,options:['완료했어요','작업 중지']};
  if(picks.length)return {title:'선택해 주세요',question:text,options:[...picks.slice(0,8),'작업 중지'],choicesOnly:true};
  if(/(?:까요|맞나요|하시겠어요|할까요|됩니까|해도 되나요)[?？]\s*$/.test(text)&&!/(어느|어떤|누구|무엇|언제|어디|얼마|어떻게|몇 |뭘|주소|파일명|아니면|또는)/.test(text))
    return {title:'진행 여부를 선택해 주세요',question:text,options:['네, 진행해 주세요','아니요, 멈춰 주세요'],choicesOnly:true};
  return {title:'답이 필요해요',question:text,options:[],requiredInput:true};
}
