// 모델이 정상 종료(stop)를 보내도 한국어 문장 중간에서 끊길 수 있습니다.
// 마침표가 없는 제목, 단답, 목록은 허용하고 잘린 어미와 문장 도중의 뚜렷한 단서만 봅니다.
export function interruptedReply(value){
  const tail=String(value??'').trim().slice(-240).split(/[.!?。！？\n]/).at(-1).trim();
  if(!tail||/^(?:[-*#>]|[0-9]+[)])\s/.test(tail)||/(?:^|\s)(?:#\S+|https?:\/\/\S+)$/i.test(tail))return '';
  const next=/^(?:이제|이어서|그\s*다음(?:으로|에는)?|다음(?:으로|은| 단계에서)|계속해서|마지막으로)[,\s]/.test(tail);
  const verb=/(?:[가-힣](?:습니|입니|합니|됩니|립니)|(?:했|겠|었|았|있|없|같|않)습|(?:하|되|드리)겠)$/.test(tail);
  const fragment=/(?:으로|[가-힣'’"”](?:을|를|에서|에게|로))\s+[가-힣]$/.test(tail);
  const dangling=tail.length>=8&&/(?:을|를|으로|해서|켜서|쳐서|한 뒤|하기 위해|하려면|하려고|하신 후|하고|하면|,)$/.test(tail);
  if(next&&(verb||fragment||dangling))return 'step';
  if(verb||fragment&&tail.length>=10&&/(?:하고|해서|쳐서|열고|누르고|기 위해),?\s/.test(tail))return 'sentence';
  return '';
}

// Detect a request to repeat the prompt, not a genuine missing value or login action.
export function asksToRepeatRequest(value){
  const text=String(value??'');
  return /(?:다시|한\s*번\s*더|재차)[^\n.!?。]{0,100}(?:지시|명령|요청)(?:을|를)?\s*(?:해\s*주|하셔|하시|해줘)/i.test(text)
    || /(?:명령|요청|프롬프트)[^\n.!?。]{0,60}(?:다시|재입력|한\s*번\s*더)[^\n.!?。]{0,35}(?:입력|보내|작성|적어|말씀)(?:해)?\s*(?:주|하셔|하시)/i.test(text);
}
export const REPROMPT_CORRECTION='이미 받은 요청을 사용자에게 다시 지시하거나 재입력하라고 요구하지 마세요. 현재 요청과 실행 기록을 사용하세요. 사용자가 실행을 요청했다면 확인된 결과 다음의 남은 작업을 도구로 진행하고, 설명만 요청했다면 설명만 답하세요. 사용자에게는 실제로 누락된 필수 정보나 로그인·잠금 해제 등 직접 해야 하는 조치만 구체적으로 물으세요. 도구 오류가 해결되지 않으면 확인된 실패와 남은 작업을 사실대로 보고하고, 성공했다고 하지 마세요.';
export const REPROMPT_FAILURE='작업 완료를 확인하지 못했습니다. 기존 요청을 활용해 다음 동작을 결정하지 못해 중단했습니다. 같은 명령을 다시 입력하실 필요는 없습니다. 실행된 내용은 작업 기록에서 확인할 수 있습니다.';
