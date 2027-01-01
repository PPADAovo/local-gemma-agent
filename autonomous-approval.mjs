import {isResumeLike} from './visible-page.mjs';

export function approvalInstruction(mode){
  const rules={
    confirm:'승인 요청. 구체적인 도구를 호출하면 실행기가 작업에 필요한 승인을 묻습니다.',
    auto:'나 대신 승인. 조회·검색·새 파일 생성·되돌릴 수 있는 메일 라벨 변경은 바로 도구를 호출하세요. 이 작업에 대해 user_action 승인이나 질문으로 다시 묻지 마세요.',
    full:'전체 권한. 요청받은 일반 작업은 바로 도구를 호출하세요. 실행기가 요구하는 필수 확인은 유지합니다.'
  };
  return 'APPROVAL MODE: '+mode+' · '+rules[mode]+(mode==='confirm'?' 사용자가 먼저 물으라고 했거나 대상이 불분명하면 확인하세요.':' 스스로 정할 수 있는 것은 묻지 말고 요청에 가장 맞는 쪽으로 정해 끝까지 하고, 정한 내용을 마지막 답에 한 줄로 밝히세요. 여러 개를 처리할 때 하나마다 계속할지 묻지 마세요. 사용자가 먼저 물으라고 했거나, 삭제·전송·결제·공개처럼 되돌리기 어려운 일의 대상이 불분명할 때만 확인하세요.')+' 도구가 거부한 작업을 다른 경로로 우회하지 마세요.';
}

// 이어하기는 사용자 원문만 따라갑니다. 앱의 긴 이어하기 문구나 오타는 정확히 일치할 때만 인정합니다.
export function approvalRequest(input,recent=[]){
  const clean=value=>String(value||'').split(/\r?\n+📎\s*첨부:/)[0].trim();
  const current=clean(input);
  const resume=text=>text==='계속홰'||
    (text.length<=25&&!/이전\s*요청\s*:|^중단된\s*직전/.test(text)&&isResumeLike(text))||
    text==='중단된 직전 작업을 이어서 끝까지 진행해 주세요. 먼저 지금 상태를 확인하고, 이미 끝낸 부분은 반복하지 말고 남은 부분부터 하세요.';
  if(!resume(current))return current;
  const updates=[];
  for(const m of recent.slice().reverse()){
    if(m.role!=='user'||m.untrusted||m.sourceOutput)continue;
    const text=clean(m.content);
    if(!text||resume(text))continue;
    if(text.startsWith('(작업 중 추가)')){
      // 단순 진행 답변은 권한의 근거가 아닙니다. 다른 답은 원래 조건을 바꿨을 수 있어 단독 요청으로 승인하지 않습니다.
      if(text!=='(작업 중 추가) 네, 진행해 주세요')updates.unshift(text);
      continue;
    }
    return [text,...updates].join('\n');
  }
  return current;
}

const consentRequested=/물어|묻고|묻기|허락|동의|승인|확인\s*(?:을\s*)?받|진행하지\s*마|하지\s*말|하지\s*마/;
const choice=/어느|어떤|무엇|어디|누구|어떻게|몇\s*(?:개|통)|아니면|또는|선택|맞나요/;
const risky=/삭제|지우|지워|비우|비워|버려|휴지통(?:으?로|에\s*(?:넣|보내))|스팸(?:으?로|에\s*넣)|제거|덮어|수정|편집|교체|이름\s*변경|전송|보내|발송|전달|답장|제출|공유|초대|공개|등록|신청|게시|배포|결제|구매|주문|송금|설치|업로드|권한|비밀번호|로그인|인증|잠금|스크립트|명령|영구|\b(?:send|delete|remove|publish|install|submit|upload|overwrite)\b/i;
const routine=/(?:조회|검색|열람|읽[어을기]|살펴[볼봐]|찾[아을기]|목록|확인|요약|분석|열어|열까요|접속|새\s*(?:텍스트\s*)?(?:파일|폴더)(?:을|를)?\s*(?:생성|만들)|읽음\s*(?:처리|표시)|별표|라벨\s*(?:적용|추가))[^.?!。？\n]{0,20}[.?!。？\s]*$/;
const permissionQuestion=/(?:[어아해봐려겨여워]도\s*(?:될까요|되나요|괜찮|될지)|[할볼을갈릴]까요|허락|승인|진행해도)/;
const redirect='(앱 안내) 별도 질문 없이 요청 범위의 실제 도구를 호출하세요. 필요한 승인은 실행기가 판단합니다. 이 안내는 사용자 동의가 아닙니다. 이미 실행한 일은 결과만 확인하세요.';

// 이 분기는 질문을 실행기로 돌려보낼 뿐, 권한을 부여하거나 도구를 대신 실행하지 않습니다.
export function approvalRedirect({mode,request,question,type,options,restore}){
  if(mode==='confirm'||!request||consentRequested.test(request)||options?.length)return '';
  if(type!=='approve'&&(type!=='input'||!permissionQuestion.test(question)))return '';
  if(choice.test(question)||risky.test(question)||/실행|(?:하고|한\s*후|한\s*뒤|해서)\s*.+/.test(question))return '';
  if(/복구|복원/.test(question))return restore?redirect+' '+restore.hint:'';
  if(routine.test(question)||(/^(?:계속\s*|바로\s*)?진행/.test(question)&&routine.test(request)&&!risky.test(request)))return redirect;
  return '';
}

// 스스로 정하기 (2026-12-22, 사용자: "자꾸 나한테 물어보는 거는 없애야 돼. 최대한 얘 혼자 할 수 있게끔"):
// 되돌리기 어려운 일과 사용자만 아는 정보가 아니면 질문 카드를 띄우지 않고, 모델이 무난한 쪽으로 정해 끝까지 하게 돌려보냅니다.
// 이 안내는 동의가 아닙니다. 삭제·전송·결제 같은 일의 승인은 실행기가 그대로 따로 받습니다.
const askFirst=/(?:먼저|전에|하나씩|단계마다|매번)[^.?!\n]{0,20}(?:물어|묻|확인\s*받|허락|보여)|(?:물어보고|묻고|허락\s*받고|확인\s*받고|승인\s*받고)/;
const userOnly=/비밀번호|암호|인증\s*(?:번호|코드)|로그인|계정|계좌|카드\s*번호|주민|생년월일|전화번호|연락처|(?:집|배송|이메일|메일)\s*주소|받는\s*사람|수신자|API\s*키|토큰|성함|본인|번호[를가]?\s*(?:알려|입력|말씀|적어)|(?:화면|버튼|단추|카드|창|메뉴|아이콘|소리)[^.?!\n]{0,16}(?:보이|뜨|나오|들리|없|있)(?:시)?나요/i;
const hardToUndo=/삭제|지우|지워|지울|비우|비워|비울|버릴|버려|없애|없앨|보낼|올릴까|올려도|업로드|휴지통|스팸|덮어|전송|보내|발송|답장|회신|(?:메일|메시지|파일|자료|외부)[^.?!\n]{0,12}전달|전달해도|등록(?:할|해도)|제출|공유|초대|공개|게시|배포|결제|구매|구입|주문|송금|이체|예약|신청|탈퇴|해지|설치|권한|잠금|초기화|포맷|\b(?:send|delete|remove|publish|install|pay|buy|submit)\b/i;
export function decideAlone({mode,request,question,type}){
  if(mode==='confirm'||type==='manual'||!String(question||'').trim())return '';
  if(askFirst.test(String(request||'')))return '';
  // 앞에 적은 결과 목록이 아니라 실제로 묻는 끝부분만 봅니다("광고: 할인 구매 안내" 같은 자료 때문에 막히지 않게).
  const asked=String(question).trim().split(/\n\s*\n/).at(-1).slice(-400);
  if(userOnly.test(asked)||hardToUndo.test(asked))return '';
  return '(앱 안내) 사용자에게 묻지 말고 스스로 정해 끝까지 진행하세요. 남은 항목이 있으면 하나씩 확인받지 말고 이어서 모두 처리하세요. 고를 것이 있으면 요청과 지금까지 확인한 자료에 가장 잘 맞는 쪽을 고르고, 무엇을 왜 골랐는지 마지막 답에 한 줄로 밝히세요. 자료에 없는 사실은 지어내지 말고 "확인 필요"로 적으세요. 이미 결과가 다 나왔으면 질문 없이 결과만 답하세요. 이 안내는 삭제·전송·결제에 대한 동의가 아닙니다.';
}
