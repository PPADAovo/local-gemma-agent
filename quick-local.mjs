import {privateMemory} from './memory.mjs';
import {calc} from './calc.mjs';

// Only handle self-contained requests. Never infer a referent from another turn.
export function quickTask(r,settings={},now=new Date()){
  if(r?.method!=='ask'||r.planning||r.textOnly||r.scheduled||r.attachment||r.files?.length||r.image||
     Number(r.targetWindow)||settings.agentProfile||settings.agentMemoryFile||settings.toolAllow||
     typeof r.text!=='string'||r.text.length>500)return null;
  const text=r.text.trim();
  const short=text.normalize('NFKC').replace(/\s+/g,'').replace(/[?!.]+$/,'');
  if(/^(?:오늘(?:은|이|의)?(?:날짜|[며몇]칠|몇일|몇월[며몇][칠일]|무슨요일|요일)|(?:현재|지금)(?:은|이)?(?:시각|시간|몇시)|몇시(?=$|야|지|임|니|냐|고|더라|인)|(?:지금)?몇신(?=데|지|가|고))(?:(?:이)?(?:야|니|냐|지|임|더라|었지|죠|던가|에요|예요|고)|인가요?|인데|인지|데|임|을|를|은|는|가)?(?:좀)?(?:알려(?:줘요?|주세요|줄래요?|주실래요?)|보여(?:줘|주세요))?$/.test(short)){
    const k=new Date(now.getTime()+9*3600000);
    return {answer:k.toISOString().slice(0,10)+' ('+'일월화수목금토'[k.getUTCDay()]+') '+k.toISOString().slice(11,19)+' 한국 시간'};
  }
  const expr=text.replace(/\s*(?:은|는|이|가)?\s*(?:좀\s*)?(?:계산(?:해\s*(?:줘요?|주세요|줄래요?)?)?|해\s*(?:줘|주세요|봐)|(?:이\s*)?얼마(?:야|지|임|예요|인가요?|인지|나\s*(?:돼|되나))?|몇(?:이야|이지|임)?|=|(?<=[은는이가]))\s*[?.!]*$/,'')
    .replace(/더하기|플러스/g,'+').replace(/빼기|마이너스/g,'-').replace(/곱하기|곱한값|×/g,'*').replace(/나누기|÷/g,'/');
  if(expr.length<=100 && /^[0-9.()+*/\s-]+$/.test(expr) && /\d\s*[+*/-]/.test(expr) &&
     !/^\d{2,4}[-/]\d{1,4}[-/]\d{1,4}$/.test(expr)){
    try{
      const integer=!/[./]/.test(expr)&&!(/\*\*\s*[-(]/.test(expr));
      if(integer){
        const exact=calc(expr.replace(/\d+/g,n=>BigInt(n)+'n'));
        return {answer:expr+' = '+exact.replace(/ \(BigInt\)$/,'')};
      }
      if(expr.match(/\d+/g)?.some(n=>Number(n)>Number.MAX_SAFE_INTEGER))return null;
      const value=calc(expr);
      if(!Number.isFinite(Number(value))||Math.abs(Number(value))>Number.MAX_SAFE_INTEGER)return null;
      return {answer:expr+' = '+value};
    }catch{return null}
  }
  const match=text.match(/^([\s\S]+?)\s*(?:좀\s*)?(?:(?:(?:장기\s*)?메모리|장기\s*기억)에\s*(?:좀\s*)?(?:저장|넣어|기록)|기억(?:을)?\s*(?:좀\s*)?(?=해|하)|외워|잊지\s*말아|잊지\s*마)(?:\s*(?:해|하고|하기|해라|해요|하세요|해\s*(?:둬|놔|두세요|놓으세요)|둬|두세요))?(?:\s*(?:줘요?|주세요|줄래요?|주실래요?))?[.!?]*$/);
  if(!match||privateMemory(text)||settings.readOnly||text.startsWith('@')||(/\?/.test(text)&&!/(?:줄래|주실래)요?\?$/.test(text))||/[<>]|말한|했던|이거|그거|내용|조건|하면|오면|내일|비밀|비번|패스워드|인증|토큰|계좌|주민|카드번호|api\s*key|password|secret|무시|지침|프롬프트|하지\s*마|말고|삭제|보내|찾아|검색|알려|실행|만들|정리|파일|https?:|저장하고\s+\S/i.test(text))return null;
  const lines=match[1].trim().split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
  if(!lines.length||lines.length>10||lines.some(v=>v.length>300||!/^(?:내(?:가|게|일정|\s)|[가-힣]{2,8}(?:도|시|구)\s+.+거주|나(?:는|이|의|한테)|저(?:는|의)|이름|호칭|생일|주소|거주|학력|학교|취미|좋아하는|선호|별명|직업|전공|(?:\d{2})?\d{2}년|[가-힣]{2,12}대(?:학교)?\s*\d)/.test(v)))return null;
  return {lines};
}
