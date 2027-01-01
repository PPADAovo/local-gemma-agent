// Keep evidence local to the current request. Plain prose and the address the
// model asked to open are not evidence of the page it actually reached.
const recommendation=/추천|골라|고르[고는면]|목록|리스트|나열|소개|검색|찾아|찾고|비교|선정|공모전|알아봐|\b(?:recommend\w*|suggest\w*|list|find|choose|pick)\b/i;
const noLinks=/(?:하이퍼링크|링크|주소|url)(?:은|는|를|을|로)?\s*(?:없이|제외|빼|말고|생략|금지|제거|걸지|달지|넣지|표시하지|붙이지)|(?:no|without)\s+(?:hyper)?links?/i;
const fullUrls=/(?:링크|주소|url)(?:은|는|를|을)?\s*(?:전체|그대로|전문|원문|생략\s*없이|텍스트로)|(?:전체|원문|풀|full|plain|raw)\s*(?:url|주소)/i;
const guide='추천·목록·비교 답변의 표, 목록, 본문에서 각 항목의 이름을 [항목명](공식 상세 URL) 형식으로 쓰세요. 사이트 주소는 발음으로 만들지 말고 검색 또는 읽기로 이름·회차가 일치하는 공식 상세 페이지를 확인하세요. 검색 결과 주소, 다른 항목의 주소, 추측한 주소는 쓰지 말고 확인할 수 없는 이름은 평문으로 두세요. ↗ 표시는 앱이 붙입니다.';

function detailUrl(raw){
  if(typeof raw!=='string'||raw.length>2000||!/^https?:\/\/[^/]/i.test(raw)||
     /[\s\\<>"`|…\u0000-\u001f\u007f]|\.\.\.$|%(?![\da-f]{2})|%0[ad]/i.test(raw))return;
  let url;
  try{url=new URL(raw);}catch{return;}
  const host=url.hostname.replace(/\.$/,'');
  if(url.username||url.password||!host.includes('.')||/^\[|^\d+\.\d+\.\d+\.\d+$|\.(?:local|localhost|internal|lan)$/i.test(host))return;
  if(host.split('.').some(part=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)))return;
  if(/^(?:search\.|(?:www\.)?(?:google\.[a-z.]+|bing\.com|duckduckgo\.com)$)/i.test(host))return;
  if(/\/(?:search|results?|redirect|url|login|signin|oauth|logout|checkout|payment)(?:[./_-]|$)/i.test(url.pathname))return;
  for(const key of url.searchParams.keys()){
    if(/token|session|secret|password|signature|api[_-]?key|^x-amz-|^oauth|^(?:q|query|search|keyword|url|redirect|redirect_uri|returnurl|sig|auth|jwt|key|sid|code)$/i.test(key))return;
  }
  if(/(?:;|%3b)[a-z]*sessionid(?:=|%3d)|#.*(?:token|session|auth|secret|signature|code|key|jwt)=/i.test(url.href))return;
  const detail=/[?&](?:ix|id|no|idx|num|seq|wr_id|nttId|articleId|boardSeq|postId)=[^&#]+/i.test(url.search);
  const path=url.pathname.replace(/\/+$/,'');
  if(!detail&&(!path||/\/(?:home|main|index|list|board|notice|contest|category)(?:\.\w+)?$/i.test(path)))return;
  return url.href.replaceAll('(','%28').replaceAll(')','%29');
}

function label(raw){
  if(typeof raw!=='string'||raw.length>220||/[\n\r`*<>\[\]\\]|https?:\/\/|비공식|블로그|검색\s*결과|참가\s*후기/i.test(raw))return;
  const name=raw.trim().replace(/\s+\|\s+[^|\d]{1,35}$/,'').trim();
  if(name.length<2||name.length>130||name.includes('|')||!/\p{L}/u.test(name))return;
  if(/^(?:공모전|공모|이름|제목|행사|대회|추천|분야|공고|안내|홈페이지|공식\s*사이트|링크|공지사항|상세\s*보기|자세히\s*보기|바로가기|더보기|신청하기|로그인|회원가입|목록|문의|접수중)$/i.test(name))return;
  return name;
}

const qualifier=/(?:\b(?:19|20)\d{2}\s*(?:년(?:도)?)?|제?\s*\d+\s*(?:회|차|기|시즌))[\s)'’"”]*$/u;
function wholeName(line,start,end){
  const left=line.slice(Math.max(0,start-48),start).replace(/\*\*/g,'');
  const right=line.slice(end,end+48).replace(/\*\*/g,'');
  if(qualifier.test(left)||/^[\s('"‘“]*(?:(?:19|20)\d{2}|제?\s*\d+\s*(?:회|차|기|시즌))/.test(right))return false;
  if(/[\p{L}\p{N}_]$/u.test(left))return false;
  // A longer title may end in exactly the same words. Accept a list boundary,
  // or ordinary particles/conjunctions surrounding names in running text.
  if(/[\p{L}\p{N}]\s+$/u.test(left)&&!/(?:은|는|과|와|도|에|로|중|및|또는|그리고|추천|and|or)\s+$/i.test(left))return false;
  if(/^\s+[\p{L}\p{N}]/u.test(right)&&!/^\s+(?:및|또는|등|추천|그리고|and|or)(?![\p{L}\p{N}])/iu.test(right))return false;
  return !/^[\p{L}\p{N}_]/u.test(right)||/^(?:이|가|은|는|도|을|를|과|와|의|에|에서|로|으로|까지|부터|입니다|이에요|예요)(?![\p{L}\p{N}_])/u.test(right);
}

function formatNames(text,candidates){
  const names=[...candidates.keys()].sort((a,b)=>b.length-a.length);
  if(!names.length)return text;
  const escaped=names.map(name=>name.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&')).join('|');
  const preserve=/`+[^`]*`+|!?\[[^\]\n]{0,300}\](?:\([^\n)]*\))?|<[^>]*>|https?:\/\/\S+/;
  const token=new RegExp(preserve.source+'|('+escaped+')','gu');
  let fence='';
  return text.split('\n').map(line=>{
    const marker=line.match(/^\s*(`{3,}|~{3,})/);
    if(marker){
      if(!fence)fence=marker[1];
      else if(marker[1].startsWith(fence))fence='';
      return line;
    }
    if(fence||/^(?:\t| {4})|<a\s/i.test(line))return line;
    const seen=new Set();
    return line.replace(token,(match,name,start)=>{
      if(!name)return match;
      const url=candidates.get(name);
      if(!url||seen.has(url)||line.includes(url)||!wholeName(line,start,start+name.length))return match;
      seen.add(url);
      return '['+name+']('+url+')';
    });
  }).join('\n');
}

export function createRecommendationLinks(input){
  const request=String(input||'');
  const full=fullUrls.test(request),omit=noLinks.test(request);
  const active=!full&&!omit&&recommendation.test(request);
  const years=text=>String(text||'').match(/(?<!\d)(?:19|20)\d{2}(?!\d)/g)||[];
  const requestedYears=new Set(years(request));
  const candidates=new Map();
  function add(item){
    const name=label(item?.title),url=detailUrl(item?.url);
    if(!name||!url||item?.official===false||/비공식|사칭|unofficial/i.test(item.snippet||''))return;
    if(requestedYears.size){
      const titleYears=years(name);
      const observed=titleYears.length?titleYears:years(item.snippet);
      if(observed.length&&!observed.some(year=>requestedYears.has(year)))return;
    }
    // Same name on different pages is ambiguous. Never choose by ordering.
    if(candidates.has(name))candidates.set(name,candidates.get(name)===url?url:null);
    else if(candidates.size<200)candidates.set(name,url);
  }
  return {
    guide:active?guide:full?'사용자가 요청한 전체 URL을 생략하거나 이름으로 대체하지 말고 평문으로 쓰세요.':omit?'사용자 요청에 따라 링크를 넣지 마세요.':'',
    observe(action,out){
      if(!active||!out||out.ok===false||out.error)return;
      const tool=action?.tool;
      if(tool==='web_search'&&Array.isArray(out))out.forEach(add);
      if(tool==='web_read'){
        add(out);
        if(Array.isArray(out.links))out.links.forEach(add);
      }
      if(/^browser_(?:open|read|click|scroll|key|back|type)$/.test(tool)){
        const page=typeof out==='string'?out:out.report;
        if(typeof page!=='string')return;
        const header=page.match(/^(?:[^\r\n]*\r?\n\r?\n)?페이지: ([^\r\n]+)\r?\n주소: (https?:\/\/[^\r\n]+)(?:\r?\n|$)/);
        if(header)add({title:header[1],url:header[2]});
      }
    },
    format(answer){return active&&typeof answer==='string'?formatNames(answer,candidates):answer;}
  };
}
