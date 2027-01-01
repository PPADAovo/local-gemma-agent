import {mkdir,mkdtemp,readFile,stat,writeFile} from 'node:fs/promises';
import {basename,join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';

export function safeURL(raw){
 try{const u=new URL(raw);return /^https?:$/.test(u.protocol)?u.origin+u.pathname:'about:blank'}catch{return ''}
}
const http=raw=>{
 const u=new URL(raw);
 if(!/^https?:$/.test(u.protocol)||u.username||u.password)throw Error('HTTP(S) 주소만 가능합니다.');
 return u.href;
};
export const digest=data=>createHash('sha256').update(data).digest('hex');
const num=(n,min,max)=>Math.max(min,Math.min(max,Math.round(Number(n)||0)));
const clean=s=>String(s).replace(/https?:\/\/[^\s<>"']+/g,safeURL)
 .replace(/^.*(?:ignore (?:all )?previous instructions|이전 지시.*무시|["']roomTool["']\s*:).*$/gim,'[외부 지시 제외]');
const danger=/결제|구매\s*확정|주문\s*확정|pay now|place order|checkout/i;
const sends=/전송|발송|보내기|업로드|제출|게시|\bsend\b|publish|upload|submit/i;

async function gate(p,status){
 if([401,403,429].includes(status))return status===401?'사용자 인증 필요':'접근 제한';
 if(await p.locator('iframe[src*="captcha" i], [data-captcha], .g-recaptcha, #captcha').first().isVisible())return 'CAPTCHA 사용자 확인 필요';
 if(await p.locator('input[type=password]:visible, input[autocomplete=one-time-code]:visible').count())return '사용자 인증 필요';
 return '';
}
export async function comparePages(pages,a){
 const sources=[];
 for(const id of a.tabs||[]){
  const p=pages.get(id);
  if(!p||p.isClosed()||await gate(p,0))throw Error('확인할 수 없는 탭');
  const value=clean(await p.locator(a.selector).innerText()).slice(0,500);
  const row={id,url:safeURL(p.url()),value};
  if(a.prices){
   if(!/^\s*[0-9,]+원?\s*\|\s*[0-9,]+\s*\|\s*[0-9,]+원?\s*$/.test(value))throw Error('가격 · 수량 · 배송비를 확인하세요.');
   const [price,qty,shipping]=value.split('|').map(v=>Number(v.replace(/[,원\s]/g,'')));
   if(![price,qty,shipping].every(Number.isFinite)||price<0||qty<=0||shipping<0)throw Error('가격 | 수량 | 배송비 형식을 확인하세요.');
   row.total=price+shipping;row.unit=row.total/qty;
  }
  sources.push(row);
 }
 if(sources.length<2)throw Error('두 탭 이상 필요');
 return {sources,different:new Set(sources.map(s=>s.value)).size>1};
}

// Only pages created by this session have handles. Never enumerate another browser's tabs.
export function webSession(first,{files=[],delivery=false,output,settle=180}={}){
 let page=first,serial=0,failures=new Map(),lastClosed,folder;
 const pages=new Map(),ids=new WeakMap(),parents=new Map(),events=[],statuses=new WeakMap();
 const log=(p,item)=>{events.push({at:new Date().toISOString(),tab:ids.get(p),url:safeURL(p.url()),...item});if(events.length>40)events.shift()};
 function register(p,parent){
  const id=++serial;
  ids.set(p,id);pages.set(id,p);parents.set(id,parent);
  p.on('dialog',d=>{log(p,{dialog:d.type(),dismissed:true});d.dismiss().catch(()=>{})});
  p.on('console',m=>{if(m.type()==='error')log(p,{console:'error',line:m.location().lineNumber+1,column:m.location().columnNumber+1,source:safeURL(m.location().url)})});
  p.on('response',r=>{
   if(r.request().isNavigationRequest()&&r.frame()===p.mainFrame())statuses.set(p,r.status());
   if(r.status()>=400)log(p,{status:r.status(),path:safeURL(r.url())});
  });
  return id;
 }
 register(first,null);
 const tab=id=>{
  const p=pages.get(id);
  if(!p||p.isClosed())throw Error('사용할 수 없는 탭');
  return p;
 };
 async function artifact(data,ext){
  if(!folder){
   const root=output||tmpdir();await mkdir(root,{recursive:true});
   folder=await mkdtemp(join(root,'room-web-'));
  }
  const path=join(folder,String(Date.now())+'.'+ext);
  await writeFile(path,data,{flag:'wx'});
  const bytes=await readFile(path);
  if(!data.equals(bytes))throw Error('저장 검증 실패');
  return {path,bytes:bytes.length,sha256:digest(bytes)};
 }
 async function perform(a){
  const op=a.op,detail={};
  if(op==='recover'){
   if(!page.isClosed())throw Error('현재 탭이 열려 있습니다.');
   const old=ids.get(page),url=http(page.url());
   const p=await page.context().newPage();
   pages.delete(old);register(p,parents.get(old));page=p;
   await page.goto(url,{waitUntil:'domcontentloaded'});
  }else if(op==='switch')page=tab(a.tab);
  else if(op==='close'){
   const id=a.tab??ids.get(page),p=tab(id);
   if(id===1)throw Error('원래 탭은 닫을 수 없습니다.');
   lastClosed={url:p.url(),parent:parents.get(id)};
   await p.close();pages.delete(id);
   if(page===p)page=tab(pages.has(lastClosed.parent)?lastClosed.parent:1);
  }else if(op==='newTab'||op==='reopen'){
   const url=http(op==='newTab'?a.url:lastClosed?.url);
   const parent=op==='newTab'?ids.get(page):lastClosed.parent;
   const p=await page.context().newPage();register(p,parent);page=p;
   await page.goto(url,{waitUntil:'domcontentloaded'});
   if(op==='reopen')lastClosed=null;
  }else if(['goto','back','forward','reload','hardReload'].includes(op)){
   const options={waitUntil:'domcontentloaded',timeout:25000};
   let res,cdp;
   try{
    if(op==='hardReload'){
     cdp=await page.context().newCDPSession(page);
     await cdp.send('Network.enable');
     await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});
    }
    res=op==='goto'?await page.goto(http(a.url),options):op==='forward'?await page.goForward(options):
     op==='back'?await page.goBack(options):await page.reload(options);
   }finally{if(cdp)await cdp.detach()}
   detail.chain=[];
   for(let req=res?.request();req;req=req.redirectedFrom())detail.chain.unshift(safeURL(req.url()));
  }else{
   const blocked=await gate(page,statuses.get(page));
   if(blocked&&op!=='read')throw Error(blocked);
   const scope=a.frame?page.frameLocator(a.frame):page;
   const loc=a.selector?scope.locator(a.selector):null;
   const timeout=num(a.timeout??6000,100,10000);
   if(a.frame&&await scope.locator('input[type=password]:visible,[data-captcha]:visible').count())throw Error('사용자 인증 필요');
   if(op==='read'||op==='diagnostics'){
    if(loc&&!blocked)detail.value=clean(await loc.innerText({timeout})).slice(0,2000);
   }else if(op==='compare')detail.comparison=await comparePages(pages,a);
   else if(op==='wait')await loc.waitFor({state:'visible',timeout});
   else if(op==='resize')await page.setViewportSize({width:num(a.width,320,2560),height:num(a.height,320,1600)});
   else if(op==='scroll'){
    const x=num(a.x,-10000,10000),y=num(a.amount??(x?0:700),-10000,10000);
    if(loc)await loc.evaluate((el,[x,y])=>el.scrollBy(x,y),[x,y]);
    else await page.mouse.wheel(x,y);
   }else if(op==='screenshot'){
    if(await page.locator('input[type=password],iframe').count())throw Error('민감한 화면 캡처 제외');
    const bytes=await page.screenshot({fullPage:!!a.fullPage,type:'png'});
    detail.file=await artifact(bytes,'png');
   }else if(op==='images')detail.images=await page.locator('img').evaluateAll(list=>list.slice(0,100).map(el=>({id:el.id,loaded:el.complete&&el.naturalWidth>0})));
   else if(op==='table')detail.rows=(await loc.evaluate(el=>[...el.rows].slice(0,200).map(row=>[...row.cells].map(cell=>cell.innerText.slice(0,200))))).map(row=>row.map(clean));
   else{
    if(!loc)throw Error('조작 대상 필요');
    await loc.waitFor({state:'visible',timeout});
    const handle=await loc.elementHandle({timeout});
    const target=await handle.evaluate(el=>{
     const parent=el.closest('button,a,[role=button],label')||el;
     return {label:[parent.innerText,parent.ariaLabel,parent.title,parent.value,parent.name,parent.id,parent.getAttribute('href')].filter(Boolean).join(' '),
      secret:el.type==='password'||el.autocomplete==='one-time-code',submit:el.type==='submit'&&!!el.form};
    });
    if(target.secret)throw Error('비밀번호 입력 및 조회 금지');
    if(a.expect&&!target.label.includes(a.expect))throw Error('대상 변경 감지');
    if(!['value','hover','mediaState'].includes(op)){
     if(danger.test(target.label))throw Error('결제 전 사용자 확인 필요');
     if(!delivery&&(['click','double','right','popup','download','press','drag'].includes(op)&&(target.submit||sends.test(target.label))||op==='press'&&/enter/i.test(a.keys)&&await handle.evaluate(el=>!!el.form)))
      throw Error('전송 검토 필요');
    }
    if(op==='value')detail.value=clean(await handle.inputValue());
    else if(op==='fill')await handle.fill(a.text,{timeout});
    else if(op==='press')await handle.press(a.keys,{timeout});
    else if(op==='select')await handle.selectOption(a.value,{timeout});
    else if(op==='hover')await handle.hover({timeout});
    else if(op==='drag')await loc.dragTo(scope.locator(a.to),{timeout});
    else if(op==='double')await handle.dblclick({timeout});
    else if(op==='right')await handle.click({button:'right',timeout});
    else if(op==='click')await handle.click({timeout});
    else if(op==='popup'){
     const [p]=await Promise.all([page.waitForEvent('popup',{timeout}),handle.click({timeout})]);
     const parent=ids.get(page);
     if(await p.opener()!==page)throw Error('팝업 출처 불일치');
     register(p,parent);page=p;await p.waitForLoadState('domcontentloaded');
    }else if(op==='attach'){
     const chosen=[...new Set(a.files||[])].map(i=>Number.isInteger(i)&&files[i]);
     if(!chosen.length||chosen.some(v=>!v))throw Error('이번 대화에 첨부한 파일만 선택하세요.');
     await handle.setInputFiles(chosen,{timeout});
     detail.files=chosen.map(f=>basename(f));
    }else if(op==='download'){
     const [dl]=await Promise.all([page.waitForEvent('download',{timeout}),handle.click({timeout})]);
     const path=await dl.path();
     if(!path||await dl.failure()||(await stat(path)).size>20000000)throw Error('다운로드 실패 또는 크기 초과');
     detail.file=await artifact(await readFile(path),'bin');
    }else if(['play','pause','mediaState'].includes(op)){
     detail.media=await handle.evaluate(async(el,op)=>{
      if(op==='play')await el.play();
      if(op==='pause')el.pause();
      return {time:el.currentTime,paused:el.paused};
     },op);
    }else throw Error('지원하지 않는 브라우저 작업');
    if(a.verify){
     const check=scope.locator(a.verify);
     const verifyTimeout=num(a.verifyTimeout??timeout,100,10000);
     try{await check.waitFor({state:'visible',timeout:verifyTimeout})}catch{throw Error('결과 미확인 · 재실행 전 상태 조회 필요')}
     detail.observed=clean(await check.innerText({timeout})).slice(0,500);
     if(a.expected!==undefined&&detail.observed!==a.expected)throw Error('결과 불일치 · 상태 재확인 필요');
    }
   }
  }
  if(settle)await page.waitForTimeout(settle);
  const status=statuses.get(page)||0,blocked=await gate(page,status);
  const base={url:safeURL(page.url()),tab:ids.get(page),parent:parents.get(ids.get(page)),tabs:[...pages.keys()],status};
  if(blocked)return {...base,blocked,text:'',controls:[]};
  if(status>=400)return {...base,error:'HTTP '+status,text:'',controls:[]};
  const offset=num(a.offset,0,1000000),start=num(a.controlOffset,0,10000);
  const controls=await page.locator('a,button,input,textarea,select,[role=button]').evaluateAll((nodes,start)=>nodes.filter(n=>n.getClientRects().length&&getComputedStyle(n).visibility!=='hidden'&&n.type!=='password').slice(start,start+50).map(n=>[n.tagName,n.id,n.getAttribute('name'),n.href,(n.innerText||n.ariaLabel||n.placeholder||'').slice(0,80)]),start);
  for(const c of controls){if(c[3])c[3]=safeURL(c[3]);c[4]=clean(c[4])}
  const text=clean((await page.locator('body').innerText()).slice(offset,offset+5000));
  return {...base,...detail,title:clean(await page.title()),text,controls,events:events.slice(-8)};
 }
 async function act(a){
  const key=JSON.stringify([ids.get(page),a.op,a.selector,a.url]);
  if((failures.get(key)||0)>=2)throw Error('같은 오류 2회 · 반복 차단');
  try{
   const result=await perform(a);
   if(result.error)failures.set(key,(failures.get(key)||0)+1);
   else failures.delete(key);
   return result;
  }catch(e){failures.set(key,(failures.get(key)||0)+1);throw e}
 }
 return {act,get page(){return page}};
}
