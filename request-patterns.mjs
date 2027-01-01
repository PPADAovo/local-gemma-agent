// 요청 문장을 보고 판단하는 키워드 규칙을 한곳에 모은 파일입니다.
// 같은 판단을 여러 파일에 복사해 두면 한쪽만 고쳐져 어긋나므로, 모든 파일이 여기 것을 가져다 씁니다.

export const SCREENSHOT=/(?:스크린\s*[샷숏]|스샷|캡[처쳐]|화면.{0,8}찍|screenshot)/i;
export const MAIL=/(?:이메일|메일|지메일|gmail|e-?mail)/i;
export const SEND=/보내|발송|전송|send/i;
export const ATTACHMENT=/(?:첨부|스크린\s*[샷숏]|스샷|캡[처쳐]|screenshot)/i;
// "10초 정도 찍어서", "1분 동안 촬영"처럼 시간을 말하고 찍으라고 하면 사진이 아니라 동영상 녹화입니다.
export const VIDEO_RECORDING=/(?:화면|바탕\s*화면|데스크톱|컴퓨터\s*화면).{0,16}(?:녹화|동영상)|(?:녹화|record(?:ing)?).{0,16}(?:화면|데스크톱|screen|desktop)|(?:record|recording) (?:my |the )?(?:desktop|screen)|\d+\s*(?:초|분)\s*(?:정도|가량|쯤)?\s*(?:간|동안)?\s*(?:찍|촬영|담아|녹화)/i;
export const MANY_SHOTS=/(?:[2-9]|\d{2,}|두|세|네|다섯|여러)\s*(?:장|번|개)/;

import {said} from './request-meaning.mjs';
const text=value=>String(value??'');
export const isScreenshotRequest=value=>SCREENSHOT.test(said(value)) && !VIDEO_RECORDING.test(said(value));
export const isScreenshotMail=value=>isScreenshotRequest(value) && MAIL.test(text(value)) && SEND.test(text(value));
export const isMailAttachmentRequest=value=>MAIL.test(text(value)) && ATTACHMENT.test(text(value));
export const isVideoRecordingRequest=value=>VIDEO_RECORDING.test(said(value));
export const wantsManyShots=value=>MANY_SHOTS.test(text(value));

// 명시적인 공개 검색 명령에서 사용자가 적은 주제만 추출합니다.
// 화면·개인 자료·조건부 요청 등은 자동으로 외부 검색어를 만들지 않습니다.
export function publicSearchQuery(value){
  const input=text(value).trim();
  if(!input||input.length>240||/[\r\n@\\/:=]|하지|지\s*[마말]|말아|말고|말라|마세요|금지|없이|제외|안\s*돼|승인|허락|먼저\s*물어|하면|다면|라면|되면|나중에|방법|예시|대신/.test(input))return '';
  if(/화면|브라우저|탭에서|컴퓨터에서|PC에서|로그인|계정|메일|메시지|대화|파일|폴더|첨부|연락처|휴대폰|전화번호|집\s*주소|우리\s*집|비밀|비번|암호|인증|키값|토큰|주민등록|주민번호|계좌|개인정보|내역|사내|paste|token|secret|password|api[ _-]?key|\d(?:[- ]?\d){6}/i.test(input))return '';
  const match=input.match(/^(?:(?:웹|인터넷)(?:에서|으로)?\s+)?([가-힣A-Za-z0-9 +#·-]{2,90}?)\s*(?:(?:웹|인터넷)(?:에서|으로)?\s*)?검색\s*해(?:\s*(?:봐|보고|서|줘|주세요|줄래|보세요|본\s*뒤))?(?:\s|[.!?]|$)/);
  const query=match?.[1]?.trim()||'';
  if(!/[가-힣A-Za-z]/.test(query)||/^(?:웹|인터넷|그거|이거|그걸|이걸|이것|그것)$|(?:^|\s)(?:내|제|저희|우리|나의|여기|거기)(?:\s|$)/.test(query))return '';
  return query;
}
