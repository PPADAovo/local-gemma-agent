import {quota,transient} from './cli-policy.mjs';
const route=p=>p.cli?'CLI':p.native?'앱':'웹';
function failure(error,payload){
 const detail=[error?.code,error?.message].join(' ');
 if(error?.sent||error?.name==='AbortError'||quota(error)||/AUTH_REQUIRED|UNAUTHORIZED|UNAUTHENTICATED|MODEL_UNAVAILABLE|QUOTA|BILLING|CLI_LIMIT|ABORT_ERR|TASK_DEADLINE|로그인|인증|한도|사용량|모델.{0,25}(불가|확인 실패|사용할 수 없|이름)|rate.?limit|too many requests|resource.exhausted|사용자 취소|취소됨|\b(401|403|429)\b|sign.?in|not logged|invalid.credentials|model.{0,40}(not found|unavailable)/i.test(detail))return;
 if(payload.cli&&['ROOM_EMPTY','ROOM_DENIED'].includes(error.code))return '도구 없이';
 if(error.beforeSend!==true)return;
 if(transient(error)||/EAI_AGAIN|ENOTFOUND|일시|\b50[0234]\b/.test(detail))return '일시 오류';
 return '전송 전 실패';
}

// Only an explicit negative acknowledgement is safe to route elsewhere.
// A timeout or a broken transport after submit is never evidence of non-delivery.
export async function recoverRoom(payload,send,report){
 const allowed=!payload.api&&!payload.structured&&payload.roomComputer!=='work'&&
  ['review','summary'].includes(payload.roomStage)&&['Gemini','ChatGPT','Claude'].includes(payload.name);
 let p={...payload,report},retried=false;
 for(;;){
  try{
   const answer=await send(p);
   if(p.cli&&typeof answer==='string'&&!answer.trim())throw Object.assign(Error('CLI 빈 답변'),{code:'ROOM_EMPTY'});
   return answer;
  }catch(error){
   const reason=allowed&&failure(error,p);
   if(!reason)throw error;
   if(!retried&&!error.roomRetried&&reason!=='전송 전 실패'){
    retried=true;
    report(route(p)+' · '+reason+' · 같은 경로 1회 재시도');
    p={...p,retried:true,noTools:reason==='도구 없이'||p.noTools};
    continue;
   }
   if(p.roomProfile!==undefined||p.roomGoogle!==undefined||p.roomModel||p.roomEffort)throw error;
   const next={...p,api:false,apiApproved:false,native:false,cli:!p.cli,roomModel:'',roomEffort:'',roomAll:false,
    relayQuestions:false,noTools:!p.cli,roomProject:'',roomToolGuide:''};
   if(p.cli){
    // The CLI prompt is a file reference, never expose the local path to the site.
    next.prompt=p.prompt+'\n도구를 사용하지 말고 제공된 자료만 읽어 답하세요.';
   }
   report(route(p)+' → '+route(next)+' 전환 · 같은 서비스 · '+reason);
   return send(next);
  }
 }
}
