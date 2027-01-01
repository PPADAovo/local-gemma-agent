// [다시 생각하기](글만 다시 쓰는 모드)에서 모델이 이전에 실제로 실행한 일을 "안 했다"고 뒤집지 않게, 저장된 실행 기록을 대화에 붙입니다 (2026-12-13).
// 06:46 "컴퓨터 알람 한번 띄워봐"로 알람 창이 실제로 떴는데(작업로그\alarm-log.txt: shown → closed-ok),
// 06:48 [다시 생각하기]의 답은 "저는 도구 없이 대화만 하는 AI라 알람을 띄울 수 없습니다 · 이미 실행된 작업: 없음"이었습니다.
// 원인: 글만 모드는 지난 답의 글만 넘기고 실행 기록(events)은 넘기지 않으면서 "직접 실행한 일이 있다고 주장하지 마세요"라고만 지시했습니다.
const LABEL={schedule_add:'알람·예약',run_command:'명령 실행',write_file:'파일 쓰기',edit_file:'파일 고치기',open_app:'앱 열기',open_url:'주소 열기',browser_open:'웹 페이지 열기',browser_click:'웹 클릭',click:'화면 클릭',type:'글자 입력',key:'키 입력',memory:'메모리 저장'};
const clean=v=>String(v??'').replace(/\s+/g,' ').trim().slice(0,80);
const line=e=>{const name=clean(e.tool);const label=LABEL[name]?LABEL[name]+'('+name+')':name;const what=clean(e.path);return '- '+label+(what?' · '+what:'')+' → '+(e.ok?'성공':'실패');};
// 그 답에서 앱이 실제로 실행한 도구 목록. 실행 기록이 없으면 빈 글.
export function executedNote(turn){
  if(turn?.role!=='assistant'||!Array.isArray(turn.events))return '';
  const events=turn.events.filter(e=>e&&typeof e.tool==='string'&&e.tool.trim());
  if(!events.length)return '';
  const shown=events.slice(-20);
  return '[실행 기록 · 앱이 남긴 사실] 이 답을 쓰는 동안 아래 도구가 사용자 컴퓨터에서 실제로 실행되었습니다.\n'+shown.map(line).join('\n')+(events.length>shown.length?'\n- (앞선 '+(events.length-shown.length)+'개 생략)':'');
}
// 모델에게 보낼 대화: 실행 기록이 있는 답 뒤에 그 기록을 붙입니다. 저장된 대화는 바꾸지 않습니다.
export function turnsWithExecution(turns){
  return (turns||[]).map(turn=>{
    const content=typeof turn?.content==='string'?turn.content:String(turn?.content??'');
    const note=executedNote(turn);
    return {role:turn.role,content:note?content+'\n\n'+note:content};
  });
}
export const reviewRequest='직전 사용자 요청과 방금 답변을 다시 검토해 주세요. 누락이나 오류를 바로잡아 새 답변을 작성하고, 이미 실행한 작업과 아직 확인이 필요한 부분을 구분해 주세요. 이미 실행한 작업은 반복하지 마세요.';
// 진단 재검토는 저장된 적용 결과와 실제 도구 기록을 분리해 보여 준다.
export function reviewDiagnosis(turns,input){
  const last=turns.at(-1);
  if(input!==reviewRequest||last?.role!=='assistant'||last.diagnosis!==true||last.untrusted||last.sourceOutput||last.scheduled)return null;
  const prior=turns.at(-3);
  const events=prior?.role==='assistant'&&!prior.untrusted&&!prior.sourceOutput&&Array.isArray(prior.events)?prior.events:[];
  const counts=new Map();
  for(const e of events){
    if(!/^[a-z][a-z0-9_]{0,50}$/i.test(e?.tool||'')||typeof e.ok!=='boolean'||e.automatic)continue;
    const c=counts.get(e.tool)||[0,0];c[e.ok?0:1]++;counts.set(e.tool,c);
  }
  const summary=Array.from(counts,([tool,[ok,fail]])=>tool+' 성공 '+ok+'회, 실패 '+fail+'회').join(' / ');
  const applied=last.repairApplied===true;
  const reason=String(last.content||'').split(/\r?\n/).find(s=>/^· (?:수정 제안|고친 결함|이유|검토한 코드|원인)/.test(s));
  return [applied?'이전 진단에서 코드 변경이 적용됐습니다.':'이전 진단에는 코드 수정이 적용됐다는 기록이 없습니다.',
    summary?'진단 대상의 도구 기록 — '+summary+'\n도구 호출 성공만으로 요청 전체의 완료를 판단할 수 없습니다.':'진단 대상의 성공·실패를 대조할 도구 기록이 없습니다.',
    reason?'이전 진단의 설명\n> '+reason.slice(2,402):'',
    '이번에는 저장된 내역만 검토했습니다. 원래 작업을 다시 실행하지 않았으며, 실제 동작은 별도로 확인해야 합니다.'].filter(Boolean).join('\n\n');
}
// 검증되지 않은 모델 답변 대신 저장된 직전 턴의 도구 상태만 별도로 표시한다.
export function checkedReview(checked,turns,input){
  const previous=turns.at(-1);
  if(checked.complete||input!==reviewRequest||previous?.role!=='assistant'||previous.untrusted||previous.sourceOutput||previous.scheduled)return checked;
  const rows=Array.isArray(previous.events)?previous.events.filter(e=>e&&!e.automatic&&typeof e.ok==='boolean'&&/^[a-z][a-z0-9_]{0,50}$/i.test(e.tool)):[];
  if(!rows.length)return checked;
  const summary=rows.slice(-20).map(e=>'• '+e.tool+' — '+(e.ok?'성공':'실패')).join('\n');
  return {complete:false,answer:'직전 답변에서 확인할 수 있는 도구 기록입니다. 이번 검토에서 새로 실행한 작업은 없습니다.\n\n'+summary+'\n\n도구 기록만으로는 최종 결과까지 확인되지 않아 완료 판단을 보류했습니다.'};
}
export const hasExecution=turns=>(turns||[]).some(turn=>Boolean(executedNote(turn)));
// 글만 모드 지시문. "이번 답"에서 새로 한 일을 지어내지 말라는 것과, 이전에 실제로 한 일을 부정하지 말라는 것을 나눠 적습니다.
export function rethinkInstruction(turns){
  const base='대화 문맥에 맞춰 질문에 직접 답하세요. 이번 답은 도구 없이 글만 씁니다. 이번 답에서 새로 실행한 일이 있다고 주장하지 마세요.';
  if(!hasExecution(turns))return base;
  return base+' 다만 당신은 이 앱에서 사용자의 Windows 컴퓨터를 도구로 다루는 에이전트이며, 이전 답에 붙은 [실행 기록]은 앱이 남긴 사실입니다. 거기서 "성공"한 일은 이미 실행한 작업으로 그대로 인정하고, "도구가 없다"·"실행할 수 없다"·"실행된 작업이 없다"고 뒤집지 마세요. "실패"한 일만 안 된 것으로 말하세요. 이미 된 일을 사용자에게 직접 하라고 다시 안내하지 마세요.';
}
