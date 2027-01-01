import {forecast} from './weather.mjs';
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',middot:'·',hellip:'…',ndash:'–',mdash:'—',lsquo:'‘',rsquo:'’',ldquo:'“',rdquo:'”',deg:'°',times:'×',copy:'©',bull:'•'};
const decode=source=>source.replace(/&#x([0-9a-f]{1,6});/gi,(m,h)=>{const c=parseInt(h,16);return c>0&&c<0x110000?String.fromCodePoint(c):m;})
    .replace(/&#(\d{1,7});/g,(m,d)=>{const c=Number(d);return c>0&&c<0x110000?String.fromCodePoint(c):m;})
    .replace(/&([a-z]+);/gi,(m,s)=>entities[s.toLowerCase()]??m);
function plain(source){
  return decode(source.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ')
    .replace(/<[^>]*>/g,' '))
    .replace(/\s+/g,' ').trim();
}
// 제목·목록·표·문단을 줄로 나눠 남깁니다(클라우드 두뇌용, 2026-12-23). 한 줄로 이어 붙이면 표와 목록의 뜻이 사라져 긴 글을 제대로 못 읽었습니다.
export function structured(html){
  const code=[];
  const lines=decode(html
    .replace(/<(nav|footer|svg|iframe|select|button)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ')
    .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi,(m,body)=>{code.push(decode(body.replace(/<br\b[^>]*>/gi,'\n').replace(/<[^>]*>/g,'')).trimEnd());return '\n\u0001'+(code.length-1)+'\u0001\n';})
    .replace(/\s+/g,' ')
    .replace(/<h([1-6])\b[^>]*>/gi,(m,n)=>'\n\n'+'#'.repeat(Number(n))+' ').replace(/<\/h[1-6]\s*>/gi,'\n')
    .replace(/<li\b[^>]*>/gi,'\n- ')
    .replace(/<\/t[dh]\s*>\s*(?=<t[dh]\b)/gi,' | ')
    .replace(/<\/?(?:p|div|section|article|header|main|aside|ul|ol|table|caption|thead|tbody|tr|dl|dt|dd|blockquote|figure|figcaption|address|details|summary)\b[^>]*>|<[bh]r\b[^>]*>/gi,'\n')
    .replace(/<[^>]*>/g,' ')).split('\n').map(line=>line.replace(/[ \t\u00a0]+/g,' ').trim()).filter((line,index,all)=>!/^(?:#+|-|\|)$/.test(line)&&(line||all[index-1]));
  return lines.join('\n').replace(/\n{3,}/g,'\n\n').replace(/\u0001(\d+)\u0001/g,(m,n)=>'```\n'+code[Number(n)]+'\n```').trim();
}
// 리디렉션: 승인받은 주소와 사실상 같은 주소(http→https, www 유무, 끝의 / 차이)만 자동으로 따라갑니다.
// 다른 경로·사이트로 넘기면 따라가지 않고 새 주소를 알려 줍니다(그 주소는 따로 요청·승인받아 읽음).
// 예전에는 모든 리디렉션이 "fetch failed"라는 알 수 없는 오류로 끝나서 모델이 원인을 몰랐습니다.
const sameTarget=(a,b)=>{const h=u=>u.hostname.replace(/^www\./,'').toLowerCase(),p=u=>(u.pathname.replace(/\/+$/,'')||'/')+u.search;return h(a)===h(b)&&p(a)===p(b)&&(a.port||'')===(b.port||'');};
export const isLoginPage=u=>/^(accounts\.google\.com|login\.microsoftonline\.com|login\.live\.com|nid\.naver\.com|accounts\.kakao\.com|github\.com)$/i.test(u.hostname)&&
  (u.hostname!=='github.com'||/^\/(login|session)/i.test(u.pathname)) || /\/(login|signin|sign-in|servicelogin)(\/|$|\?)/i.test(u.pathname);
const HEADERS={'user-agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36','accept':'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8','accept-language':'ko-KR,ko;q=0.9,en;q=0.8'};
async function download(url,{pdf=false,image=false,signal}={}){
  let r;
  for(let hop=0;;hop++){
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('HTTP(S) 주소가 필요합니다.');
    const timeout=AbortSignal.timeout(pdf?45000:15000);
    try{r=await fetch(url,{redirect:'manual',headers:HEADERS,signal:signal?AbortSignal.any([signal,timeout]):timeout});}
    catch(e){throw Error('웹 페이지에 연결하지 못했습니다: '+(e.cause?.code||e.cause?.message||e.message)+' ('+url.hostname+')');}
    const next=r.status>=300 && r.status<400 && r.headers.get('location');
    if(!next)break;
    if(hop>=5)throw Error('리디렉션이 너무 많습니다: '+url.href);
    const target=new URL(next,url);
    if(url.protocol==='https:'&&target.protocol!=='https:'&&(image||publicPin(url.href)))
      throw Error('Insecure pin redirect');
    // 로그인 페이지로 넘기면 web_read(쿠키 없는 단순 요청)로는 절대 읽을 수 없습니다. 사용자에게 로그인을 부탁해도 소용없으므로
    // 사용자의 로그인 상태가 있는 브라우저 창(browser_open)이나 연결된 서비스로 가라고 알려 줍니다.
    if(isLoginPage(target)){
      const original=new URL(target.searchParams.get('continue')||url.href);
      throw Object.assign(Error('로그인이 필요한 개인 페이지입니다: '+original.href+' — web_read는 로그인 상태를 쓸 수 없어 사용자가 로그인해도 읽지 못합니다. '+
        '사용자에게 로그인을 부탁하지 말고, 연결된 서비스 도구가 있으면 그것을 쓰고(plugin_search), 없으면 browser_open으로 이 주소를 여세요(사용자 브라우저의 로그인 상태를 쓰고 화면에 보입니다).'),
        {code:'LOGIN_REQUIRED',url:original.href});
    }
    if(!sameTarget(url,target))throw Error('이 주소는 다른 주소로 넘겨 줍니다: '+target.href+' — 그 페이지가 필요하면 web_read로 그 주소를 다시 요청하세요.');
    url=target;
  }
  if(!r.ok)throw Error('웹 요청 실패 '+r.status+' ('+url.hostname+')');
  const type=r.headers.get('content-type')||'';
  if(image){
    if(!/^image\/(?:jpeg|png)(?:;|$)/i.test(type)){await r.body?.cancel();throw Error('Unsupported pin image type');}
    const chunks=[];let size=0;
    for await(const chunk of r.body){
      size+=chunk.length;
      if(size>2_000_000)throw Error('Pin image exceeds size limit');
      chunks.push(chunk);
    }
    const bytes=Buffer.concat(chunks);
    if(!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))&&
      !bytes.subarray(0,3).equals(Buffer.from('ffd8ff','hex')))throw Error('Invalid pin image');
    return bytes.toString('base64');
  }
  // PDF 보고서도 글자를 뽑아 읽습니다. 예전에는 "텍스트 페이지가 아닙니다"로 끝나, 자료 조사 중에 PDF를 명령으로 내려받으려다 승인을 물었습니다(2026-12-23).
  if(pdf&&(/application\/pdf/i.test(type)||/octet-stream/i.test(type)&&/\.pdf$/i.test(url.pathname))){
    const parts=[];let size=0;
    for await(const chunk of r.body){size+=chunk.length;if(size>30_000_000)throw Error('PDF가 30MB를 넘어 읽지 않았습니다.');parts.push(chunk);}
    return {url:url.href,pdf:Buffer.concat(parts)};
  }
  if(!/text|html|xml|json/i.test(type))throw Error('텍스트 페이지가 아닙니다.');
  const chunks=[];
  let length=0;
  for await(const chunk of r.body){length+=chunk.length;if(length>3000000)throw Error('페이지 크기 한도 초과');chunks.push(chunk);}
  const bytes=Buffer.concat(chunks);
  // 한국 사이트에 남아 있는 EUC-KR 페이지도 글자가 깨지지 않게 문자셋을 따릅니다.
  const charset=(type.match(/charset=([\w-]+)/i)?.[1]||bytes.subarray(0,2048).toString('latin1').match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1]||'utf-8').toLowerCase();
  let body;try{body=new TextDecoder(charset).decode(bytes);}catch{body=bytes.toString('utf8');}
  return {url:url.href,body,html:/^(?:text\/html|application\/xhtml\+xml)\b/i.test(type)};
}

// Parse complete attributes so data-href or a quoted string containing "href=" cannot supply a destination.
function attributes(source){
  const values=Object.create(null);
  for(const [,name,dq,sq,bare] of source.matchAll(/(?:^|\s)([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g)){
    values[name.toLowerCase()]??=plain(dq??sq??bare??'');
  }
  return values;
}

export function publicLink(href,base){
  if(!href||href.length>1200||/^(?:#|javascript&|data&)|[\\\x00-\x1f]/i.test(href))return;
  let dest;
  try{dest=new URL(href,base);}catch{return;}
  if(!/^https?:$/.test(dest.protocol)||dest.username||dest.password||isLoginPage(dest))return;
  // Do not promote private hosts, session URLs or signed links from untrusted markup.
  const host=dest.hostname.replace(/\.$/,'');
  if(!host.includes('.')||/^\[|^\d+\.\d+\.\d+\.\d+$|\.(?:localhost|local|internal|lan)$/i.test(host))return;
  const sensitive=/(?:token|session|password|secret|signature|api[_-]?key|^(?:sig|auth|jwt|key|sid)$|^oauth|^x-amz-)/i;
  const params=dest.searchParams;
  if([...params.keys()].some(k=>sensitive.test(k))||(params.has('code')&&params.has('state')))return;
  if(/(?:;|%3b)[a-z]*sessionid(?:=|%3d)|#.*(?:token|session|auth|secret|signature|code|key|jwt)=/i.test(dest.href))return;
  return dest;
}

export function publicPin(href){
  const url=publicLink(href);
  if(url?.protocol==='https:'&&!url.port&&/^(?:[a-z]{2,3}\.)?pinterest\.com$/i.test(url.hostname)&&
    /^\/pin\/\d+\/?$/.test(url.pathname)){
    url.search='';url.hash='';
    return url.href;
  }
}

export async function readPublicPinImage(href,{signal}={}){
  const pin=publicPin(href);
  if(!pin)throw Error('Expected a public Pinterest pin');
  const page=await download(new URL(pin),{signal});
  for(const [,tag] of page.body.matchAll(/<meta\b([^<>]{0,4096})>/gi)){
    const {property,content}=attributes(tag);
    if(property!=='og:image'&&property!=='og:image:secure_url')continue;
    const image=publicLink(content);
    if(image?.origin==='https://i.pinimg.com')return download(image,{image:true,signal});
  }
  throw Error('Public pin image unavailable');
}

function pageLinks(main,url,base){
  const found=new Map(),term=(new URL(url).searchParams.get('sw')||'').trim().toLowerCase();
  let open;
  for(const tag of main.matchAll(/<a(?=\s|>)([^<>]{0,4096})>|<\/a\s*>/gi)){
    if(tag[1]!==undefined){open=tag;continue;}
    if(!open)continue;
    const start=open;open=null;
    if(tag.index-start.index>8192)continue;
    const attrs=attributes(start[1]);
    if('hidden' in attrs||attrs['aria-hidden']==='true'||/display\s*:\s*none/i.test(attrs.style))continue;
    const dest=publicLink(attrs.href,base);
    if(!dest||dest.href===url)continue;
    const inside=main.slice(start.index+start[0].length,tag.index);
    const label=plain(inside.replace(/<span\b[^>]*class=["'][^"']*\bstat\b[^"']*["'][^>]*>[^<]*<\/span>/gi,''));
    const title=label||attributes(inside.match(/<img\b([^<>]+)>/i)?.[1]||'').alt||attrs['aria-label']||attrs.title;
    if(!title||title.length>240||/^(?:\d+|더보기|이전|다음|로그인|로그아웃|회원가입)$/i.test(title))continue;
    const prior=found.get(dest.href);
    if(prior&&(prior.label||!label))continue;
    // Keep actual detail pages ahead of badges, navigation and other links on long listings.
    const detail=/[?&](?:ix|id|no|nttId|articleId)=[^&]+|[?&](?:gbn|mode)=view\b|\/(?:view|detail|contest|article)\//i.test(dest.href);
    const score=(detail?2:0)+(term&&title.toLowerCase().includes(term)?1:0);
    found.set(dest.href,{link:{title,url:dest.href},label,score});
    if(found.size>=1500)break;
  }
  const links=[];
  let available=4998;
  for(const {link} of [...found.values()].sort((a,b)=>b.score-a.score)){
    const size=JSON.stringify(link).length+1;
    if(size>available)continue;
    links.push(link);available-=size;
    if(links.length>=40)break;
  }
  return links;
}

async function readPdf(bytes){
  const [{pdfText},fs,os,path]=await Promise.all([import('./attachments.mjs'),import('node:fs/promises'),import('node:os'),import('node:path')]);
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'gemma-web-pdf-')),file=path.join(dir,'page.pdf'),flags=[];
  try{await fs.writeFile(file,bytes);const text=await pdfText(file,flags);return (flags.length?'[주의: 숨은 글자 감지 — '+[...new Set(flags)].join(', ')+']\n':'')+text;}
  finally{await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});}
}
// rich: 클라우드 두뇌가 읽을 때. 글을 넉넉히(예전 10,000자 → 200,000자), 구조를 살려 넘기고 검색 결과도 설명과 함께 더 많이 줍니다.
// Read only the public results page. Never evaluate page scripts or follow a continuation token.
export function videoResultRows(html){
  const marker='var ytInitialData = ';
  const start=html.indexOf(marker),end=html.indexOf('</script>',start);
  if(start<0||end<0)return [];
  let data;
  try{data=JSON.parse(html.slice(start+marker.length,end).trim().replace(/;$/,''));}catch{return [];}
  const sections=data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents;
  if(!Array.isArray(sections))return [];
  const rows=new Map();
  for(const section of sections){
    const items=section?.itemSectionRenderer?.contents;
    if(!Array.isArray(items))continue;
    for(const item of items){
      const card=item?.videoRenderer,box=item?.lockupViewModel;
      if(!card&&box?.contentType!=='LOCKUP_CONTENT_TYPE_VIDEO')continue;
      const id=card?card.videoId:box.contentId;
      if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{11}$/.test(id)||rows.has(id))continue;
      const title=card?(card.title?.simpleText||(Array.isArray(card.title?.runs)?card.title.runs.map(r=>r?.text).join(''):'')):box.metadata?.lockupMetadataViewModel?.title?.content;
      if(typeof title==='string'&&title.trim())rows.set(id,{id,title:title.trim().slice(0,180)});
    }
  }
  return [...rows.values()];
}

export async function readRoomVideos(query,{signal}={}){
  const url=new URL('https://www.youtube.com/results');
  url.searchParams.set('search_query',query);
  const page=await download(url,{signal});
  signal?.throwIfAborted();
  const videos=page.html?videoResultRows(page.body):[];
  if(!videos.length)throw Error('공개 영상 검색 목록을 읽지 못했습니다.');
  return [{url:page.url,title:'YouTube 공개 검색 · 첫 화면의 일반 영상 '+videos.length+'건',
    text:JSON.stringify({query,checkedAt:new Date().toISOString(),coverage:'Initial results only. Not exhaustive. No video playback or scene verification.',videos})}];
}

export async function research(action){
  if(action.tool==='web_search'&&action.provider==='both'&&!action.plain){
    // 날씨를 찾는 검색이면 실제 예보를 맨 앞에 붙입니다(weather.mjs). 검색이 안 되는 날에도 예보만으로 답할 수 있습니다.
    const [weather,found]=await Promise.allSettled([forecast(action.text),research({...action,plain:true})]);
    if(weather.status==='fulfilled'&&weather.value)return [weather.value,...(found.status==='fulfilled'?found.value.slice(0,4):[])];
    if(found.status==='rejected')throw found.reason;
    return found.value;
  }
  if(action.tool==='web_read'){
    const limit=action.rich?200000:10000,page=await download(new URL(action.path),{pdf:true,signal:action.signal});
    if(page.pdf)return {url:page.url,title:decodeURIComponent(new URL(page.url).pathname.split('/').pop()||'PDF'),text:(await readPdf(page.pdf)).slice(0,limit)};
    if(!page.html)return {url:page.url,text:action.rich?page.body.slice(0,limit):plain(page.body).slice(0,limit)};
    const body=page.body.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|template|noscript|textarea)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,' ');
    const main=body.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1]??body;
    const title=plain(body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]??main.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]??'').slice(0,240);
    const base=attributes(body.match(/<base\b([^<>]{0,4096})>/i)?.[1]||'').href;
    const links=pageLinks(main,page.url,base?publicLink(base,page.url)?.href:page.url);
    if(!action.rich)return {url:page.url,title,links,text:plain(main).slice(0,limit)};
    // <main> 표시가 본문을 다 담지 않은 사이트가 있어, 너무 짧으면 페이지 전체에서 읽습니다.
    const own=structured(main),text=own.length<400&&main!==body?structured(body):own;
    return {url:page.url,title,links,text:text.slice(0,limit)};
  }
  if(action.provider==='both'){
    // Bing RSS는 긴 한국어 검색어를 받으면 단어 대부분을 버리고 엉뚱한 결과(예: "OO대 비교과포털 … 참여 현황" → 같은 이름의 지역 문서)를 돌려줍니다.
    // 그래서 DuckDuckGo와 Bing을 함께 검색해 합치고, 검색어 단어가 많이 들어간 결과를 앞에 둡니다.
    const settled=await Promise.allSettled(['duckduckgo','bing'].map(provider=>research({...action,provider:provider==='bing'?'bing-only':provider})));
    const merged=[],seen=new Set();
    for(const r of settled)if(r.status==='fulfilled')for(const item of r.value){
      const key=String(item.url).replace(/^https?:\/\/(www\.)?/,'').replace(/\/$/,'');
      if(!seen.has(key)){seen.add(key);merged.push(item);}
    }
    if(!merged.length)throw Error('검색 결과를 읽지 못했습니다.');
    const terms=String(action.text||'').toLowerCase().split(/\s+/).filter(w=>w.length>=2);
    const score=item=>{const hay=(item.title+' '+(item.snippet||'')+' '+decodeURIComponent(item.url)).toLowerCase();return terms.filter(t=>hay.includes(t)).length;};
    return merged.map((item,i)=>({item,i,s:score(item)})).sort((a,b)=>b.s-a.s||a.i-b.i).slice(0,action.rich?16:8).map(x=>x.item);
  }
  if(action.provider==='duckduckgo'){
    const query=new URL('https://html.duckduckgo.com/html/');
    query.search=new URLSearchParams({q:action.text});
    try {
      const {body}=await download(query,{signal:action.signal});
      const results=[];
      for(const match of body.matchAll(/<a\b[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)){
        const link=new URL(plain(match[1]),query);
        const url=link.hostname==='duckduckgo.com'?link.searchParams.get('uddg'):link.href;
        const snippet=action.rich&&/^\s*[\s\S]{0,1500}?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/i.exec(body.slice(match.index+match[0].length).split('class="result__a"')[0])?.[1];
        if(url && /^https?:\/\//i.test(url))results.push({title:plain(match[2]),url,...(snippet?{snippet:plain(snippet)}:{})});
        if(results.length===(action.rich?12:6))break;
      }
      if(results.length)return results;
    } catch { /* Fall back to the RSS provider when HTML search is unavailable. */ }
  }
  const url=new URL('https://www.bing.com/search');
  url.search=new URLSearchParams({format:'rss',q:action.text});
  const {body}=await download(url,{signal:action.signal});
  const results=[...body.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0,action.rich?10:6).map(([,item])=>{
    const field=name=>plain(item.match(new RegExp('<'+name+'>([\\s\\S]*?)</'+name+'>','i'))?.[1]??'');
    return {title:field('title'),url:field('link'),snippet:field('description')};
  }).filter(item=>/^https?:\/\//.test(item.url));
  if(!results.length)throw Error('검색 결과를 읽지 못했습니다.');
  return results;
}
