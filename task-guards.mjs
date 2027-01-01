// 실제 요청 12개 시험(2026-12-22)에서 나온 실패를 막는 순수 함수 모음입니다.
// 제미나이가 초안을 쓰고 Claude가 검토해 고쳤습니다. 화면·모델 없이 시험할 수 있게 부작용을 두지 않습니다.
import fs from 'node:fs/promises';
import path from 'node:path';

// ── 명령이 실제로 바꾼 파일 ─────────────────────────────
// 명령 글자가 아니라 앞뒤 목록의 차이만 근거로 삼습니다. 앱이 스스로 쓰는 폴더는 섞이지 않게 뺍니다.
const APP_NOISE=/^(?:작업로그|대화기록|기억|복구기록|캡처|node_modules|\.git|__pycache__|AppData)$/i;
const WATCH_DEPTH=4,WATCH_LIMIT=3000;
function commandFolders(command){
  const found=new Set();
  for(const m of String(command||'').matchAll(/"([A-Za-z]:[\\/][^"\r\n]+)"|'([A-Za-z]:[\\/][^'\r\n]+)'|([A-Za-z]:[\\/][^\s"'|;&<>()]+)|"(\/[^"\r\n]+)"|'(\/[^'\r\n]+)'/g)){
    const raw=(m[1]||m[2]||m[3]||m[4]||m[5]||'').split(/[*?$`]/)[0].replace(/[\\/,.;:)]+$/,'');
    if(raw)found.add(raw);
  }
  return [...found];
}
// 드라이브나 사용자 폴더 전체처럼 너무 넓은 곳은 보지 않습니다.
const broad=dir=>path.resolve(dir).split(path.sep).filter(Boolean).length<(process.platform==='win32'?4:2);
async function nearestFolder(file){
  let current=path.resolve(file);
  for(let i=0;i<4;i++){
    const stat=await fs.stat(current).catch(()=>null);
    if(stat)return stat.isDirectory()?current:path.dirname(current);
    const parent=path.dirname(current);
    if(parent===current)return null;
    current=parent;
  }
  return null;
}
async function snapshot(root,limit=WATCH_LIMIT){
  const seen=new Map();
  let full=true;
  const walk=async(dir,depth)=>{
    for(const entry of await fs.readdir(dir,{withFileTypes:true}).catch(()=>[])){
      if(seen.size>=limit){full=false;return;}
      if(entry.isSymbolicLink()||APP_NOISE.test(entry.name))continue;
      const file=path.join(dir,entry.name);
      const stat=await fs.lstat(file).catch(()=>null);
      if(!stat)continue;
      seen.set(file,{name:entry.name,folder:entry.isDirectory(),size:entry.isDirectory()?0:stat.size,time:Math.trunc(stat.mtimeMs)});
      if(entry.isDirectory()&&depth<WATCH_DEPTH)await walk(file,depth+1);
    }
  };
  await walk(root,1);
  return full?seen:null;
}
// 폴더 이름이 바뀌면 안의 파일은 모두 옮겨진 것으로 보입니다. 같은 자리에서 내용이 똑같은 폴더가 사라지고 생겼으면 이름을 바꾼 것입니다.
function renamedFolders(before,after){
  const inside=(seen,dir)=>[...seen.keys()].filter(file=>file.startsWith(dir+path.sep)).map(file=>file.slice(dir.length)).sort().join('\n');
  const gone=[...before].filter(([file,old])=>old.folder&&!after.has(file)).map(([file])=>file);
  const made=[...after].filter(([file,now])=>now.folder&&!before.has(file)).map(([file])=>file);
  return gone.flatMap(from=>{
    const same=made.filter(file=>path.dirname(file)===path.dirname(from)&&inside(before,from)===inside(after,file));
    return same.length===1?[{file:same[0],from,folder:true,ops:['move','rename']}]:[];
  });
}
export async function watchPaths(command,root){
  const roots=[];
  for(const candidate of [...commandFolders(command),...(root?[root]:[])]){
    const dir=await nearestFolder(candidate);
    if(dir&&!roots.includes(dir)&&(dir===root||!broad(dir)))roots.push(dir);
  }
  // 폴더마다 따로 봅니다. 작업공간에 파일이 많아 한도를 넘겨도, 명령에 적힌 폴더의 변화는 그대로 알 수 있습니다
  // (2026-12-22: 정리는 끝났는데 작업공간 파일이 3,000개를 넘어 기록이 하나도 남지 않음).
  const first=await Promise.all(roots.map(root=>snapshot(root)));
  return async()=>{
    const second=await Promise.all(roots.map((root,i)=>first[i]&&snapshot(root,WATCH_LIMIT+2000)));
    const before={seen:new Map()},after={seen:new Map()};
    // 한도에 걸려 일부만 본 목록끼리 비교하면 없던 변화가 생깁니다. 그런 폴더는 아무것도 주장하지 않습니다.
    first.forEach((old,i)=>{if(!old||!second[i])return;for(const [k,v] of old)before.seen.set(k,v);for(const [k,v] of second[i])after.seen.set(k,v);});
    const made=[],gone=[],changes=[];
    for(const [file,now] of after.seen){
      const old=before.seen.get(file);
      if(!old)made.push({file,...now});
      else if(!now.folder&&(old.size!==now.size||old.time!==now.time))changes.push({file,ops:['edit','save']});
    }
    for(const [file,old] of before.seen)if(!after.seen.has(file))gone.push({file,...old});
    const used=new Set();
    for(const old of gone.filter(g=>!g.folder)){
      // 옮기거나 이름을 바꾸면 크기와 수정 시각이 그대로 남습니다.
      const at=made.findIndex((m,i)=>!used.has(i)&&!m.folder&&m.size===old.size&&(m.time===old.time||m.name===old.name));
      if(at<0){changes.push({file:old.file,ops:['delete']});continue;}
      used.add(at);
      changes.push({file:made[at].file,from:old.file,ops:made[at].name===old.name?['move']:['move','rename']});
    }
    const renamed=renamedFolders(before.seen,after.seen);changes.push(...renamed);
    made.forEach((m,i)=>{if(!used.has(i)&&!renamed.some(r=>r.file===m.file))changes.push({file:m.file,folder:m.folder,ops:m.folder?['create']:['create','save']});});
    return changes;
  };
}

// ── 답 폭주 ──────────────────────────────────────
export function looksRunaway(text){
  const source=String(text||'');
  if(source.length<240)return false;
  const tail=source.slice(-1600);
  const lines=tail.split(/\r?\n|\\n/).map(l=>l.trim()).filter(l=>l.length>=8);
  if(lines.length>=6){
    const counts=new Map();
    for(const line of lines)counts.set(line,(counts.get(line)||0)+1);
    const most=Math.max(...counts.values());
    if(most>=4&&most/lines.length>=0.35)return true;
  }
  for(let size=4;size<=200&&tail.length>=size*4;size++){
    const unit=tail.slice(-size);
    if(!/[^\s|:=_.-]/.test(unit))continue; // 표 구분선·빈칸은 정상적으로 반복됩니다.
    if(tail.endsWith(unit.repeat(4)))return true;
  }
  const seen=new Set();let total=0;
  for(let i=0;i+20<=tail.length;i+=7){seen.add(tail.slice(i,i+20));total++;}
  // 번호만 바뀌는 반복("12. 확인", "13. 확인")은 숫자를 지우고 다시 봅니다.
  const plain=tail.replace(/\d+/g,'#').split(/\r?\n|\\n|","/).map(l=>l.trim()).filter(l=>l.length>=6&&(l.match(/[,|\t]/g)||[]).length<2);
  if(plain.length>=12&&new Set(plain).size/plain.length<0.3)return true;
  return total>=30&&seen.size/total<0.35;
}

// ── 닫는 괄호가 빠진 JSON ─────────────────────────────
const literals=text=>String(text).match(/"(?:\\[\s\S]|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b/g)||[];
export function repairJson(text){
  const source=String(text||'').trim().replace(/^```(?:json)?\s*|\s*```$/g,'');
  if(!source)throw Error('JSON이 비어 있습니다.');
  try{JSON.parse(source);return source;}catch{}
  const where=i=>'위치 '+i+' 앞뒤: …'+source.slice(Math.max(0,i-30),i+20)+'…';
  const stack=[];let out='',quoted=false,escaped=false;
  for(let i=0;i<source.length;i++){
    const ch=source[i];
    if(quoted){out+=ch;if(escaped)escaped=false;else if(ch==='\\')escaped=true;else if(ch==='"')quoted=false;continue;}
    if(ch==='"'){quoted=true;out+=ch;continue;}
    if(ch==='{'||ch==='['){stack.push(ch);out+=ch;continue;}
    if(ch==='}'||ch===']'){
      const open=ch==='}'?'{':'[';
      if(!stack.includes(open)){
        // 다 닫힌 뒤에 남은 괄호는 값이 없으므로 버립니다. 그 밖은 추측하지 않습니다.
        if(!stack.length&&/^[\s\]}]*$/.test(source.slice(i)))break;
        throw Error('짝이 없는 "'+ch+'"가 있습니다. '+where(i));
      }
      while(stack.at(-1)!==open)out+=stack.pop()==='{'?'}':']';
      stack.pop();out+=ch;continue;
    }
    out+=ch;
  }
  if(quoted)throw Error('따옴표가 닫히지 않았습니다. '+where(source.length));
  while(stack.length)out+=stack.pop()==='{'?'}':']';
  // 닫는 괄호 바로 앞의 남은 쉼표만 지웁니다(글자 안의 쉼표는 건드리지 않음).
  out=out.replace(/"(?:\\[\s\S]|[^"\\])*"|,(?=\s*[\]}])/g,m=>m===','?'':m);
  try{JSON.parse(out);}
  catch(error){
    const at=Number(/position (\d+)/.exec(error.message)?.[1]);
    throw Error('JSON 형식이 맞지 않습니다. '+(Number.isFinite(at)?'위치 '+at+' 앞뒤: …'+out.slice(Math.max(0,at-30),at+20)+'…':error.message));
  }
  const before=literals(source),after=literals(out);
  if(before.length!==after.length||before.some((v,i)=>v!==after[i]))throw Error('괄호를 고치는 중 값이 달라져 사용하지 않았습니다.');
  return out;
}

// ── 표 계산 ──────────────────────────────────────
export function parseTable(raw){
  const text=String(raw||'').replace(/^\uFEFF/,'');
  const head=text.split(/\r?\n/,1)[0];
  const mark=[',','\t',';'].map(m=>[m,head.split(m).length]).sort((a,b)=>b[1]-a[1])[0][0];
  const rows=[];let row=[],field='',quoted=false,line=1,start=1;
  const push=()=>{row.push(field);field='';if(row.some(c=>c!==''))rows.push({line:start,cells:row});row=[];};
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(ch==='\n')line++;
    if(quoted){
      if(ch==='"'&&text[i+1]==='"'){field+='"';i++;}
      else if(ch==='"')quoted=false;else field+=ch;
      continue;
    }
    if(ch==='"'&&!field.trim()){quoted=true;field='';}
    else if(ch===mark){row.push(field);field='';}
    else if(ch==='\n'){push();start=line;}
    else if(ch!=='\r')field+=ch;
  }
  push();
  return rows;
}
const exact=n=>Number(n.toFixed(6));
// 묶을 열을 안 적었으면 요청의 "지점별, 상품별"에서 찾고, 그것도 없으면 종류가 몇 개뿐인 글자 열로 묶습니다.
function guessGroups(rows,heads,request){
  const asked=heads.filter(h=>h&&new RegExp(h.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*(?:별|마다)').test(String(request||'')));
  if(asked.length)return asked;
  return heads.filter((h,i)=>{
    const values=rows.slice(1).map(r=>String(r.cells[i]??'').trim()).filter(Boolean),kinds=new Set(values);
    return h&&kinds.size>=2&&kinds.size<=20&&kinds.size<=values.length/2&&!values.some(v=>/^[₩$]?[\d,.\s-]+원?$/.test(v));
  }).slice(0,3);
}
export function analyzeTable({text,groupBy=[],value,request=''}){
  const rows=parseTable(text);
  if(rows.length<2)throw Error('제목 줄과 자료 줄이 필요합니다.');
  const heads=rows[0].cells.map(h=>h.trim());
  const column=name=>{
    const key=String(name).trim();
    const at=heads.indexOf(key);
    if(at<0)throw Error('"'+key+'" 열이 없습니다. 있는 열: '+heads.join(', '));
    return at;
  };
  if(!String(groupBy||'').trim())groupBy=guessGroups(rows,heads,request);
  const groups=(Array.isArray(groupBy)?groupBy:String(groupBy).split(/[,/|]/)).map(g=>String(g).trim()).filter(Boolean).map(name=>({name,at:column(name)}));
  // "매출"처럼 표에 없는 금액 이름을 적었는데 수량·단가 열이 하나씩 있으면 둘을 곱한 값으로 봅니다(계산식은 결과에 밝힘).
  let wanted=String(value||'').trim();
  if(!heads.includes(wanted)&&/^(?:총?\s*)?(?:매출|금액|합계|판매|지출|비용|가격|총액|매출액|판매액)(?:액|금액|합계)?$/.test(wanted)){
    const amount=heads.filter(h=>/^(?:판매)?(?:수량|개수|갯수)$|^(?:qty|quantity)$/i.test(h)),price=heads.filter(h=>/^(?:판매)?(?:단가|가격)$|^(?:unit\s*)?price$/i.test(h));
    if(amount.length===1&&price.length===1)wanted=amount[0]+'*'+price[0];
  }
  const factors=wanted.split(/[*×]/).map(v=>v.trim()).filter(Boolean).map(name=>({name,at:column(name)}));
  if(!factors.length)throw Error('value에 더할 열 이름을 적으세요. 곱해서 더하려면 "수량*단가"처럼 적습니다. 있는 열: '+heads.join(', '));
  const issues=[],first=new Map(),records=[];
  const note=(line,kind,column,found)=>issues.push({line,kind,column,found});
  for(const {line,cells} of rows.slice(1)){
    const same=JSON.stringify(cells),earlier=first.get(same);
    if(earlier)note(line,'완전히 같은 행','',earlier+'행과 같음');else first.set(same,line);
    cells.forEach((cell,i)=>{
      if(cell!==cell.trim())note(line,'앞뒤 공백',heads[i]||'',JSON.stringify(cell));
      if(!cell.trim()&&heads[i])note(line,'빈 값',heads[i],'');
    });
    let amount=1;
    for(const f of factors){
      const plain=String(cells[f.at]??'').trim();
      if(!plain){amount=null;continue;}
      const money=plain.replace(/[₩$원\s]/g,'');
      if(/,/.test(money))note(line,'쉼표가 든 숫자',f.name,plain+' → 숫자로 읽음');
      const number=/^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(money)?Number(money.replaceAll(',','')):NaN;
      if(!Number.isFinite(number)){note(line,'숫자가 아닌 값',f.name,plain);amount=null;}
      else if(amount!==null)amount*=number;
    }
    records.push({line,keys:groups.map(g=>String(cells[g.at]??'').trim()||'(빈 값)'),amount,duplicate:Boolean(earlier),outlier:false,cells});
  }
  // 한 줄 금액이나 곱하는 열 하나가 가운데 값의 10배 이상이면 큰 값으로 표시만 합니다. 빼는 판단은 사용자가 합니다.
  const flagBig=(name,pick)=>{
    const values=records.map(pick).filter(v=>v!==null&&v>0).sort((a,b)=>a-b);
    if(values.length<5)return;
    const middle=values[Math.floor(values.length/2)];
    for(const r of records){const v=pick(r);if(v!==null&&v>=middle*10&&!r.outlier){r.outlier=true;note(r.line,'다른 값보다 10배 이상 큼',name,v.toLocaleString('ko-KR')+' (가운데 값 '+middle.toLocaleString('ko-KR')+')');}}
  };
  const numberAt=at=>r=>{const v=Number(String(r.cells[at]??'').replace(/[₩$원,\s]/g,''));return String(r.cells[at]??'').trim()&&Number.isFinite(v)?v:null;};
  if(factors.length>1)for(const f of factors)flagBig(f.name,numberAt(f.at));
  flagBig(factors.map(f=>f.name).join('×'),r=>r.amount);
  const views=[['그대로',()=>true],['중복 제외',r=>!r.duplicate],['중복·큰 값 제외',r=>!r.duplicate&&!r.outlier]];
  const sums=views.map(([name,keep])=>{
    const used=records.filter(r=>r.amount!==null&&keep(r));
    return {name,rows:used.length,total:exact(used.reduce((a,r)=>a+r.amount,0)),
      by:groups.map((g,i)=>{const map=new Map();for(const r of used)map.set(r.keys[i],exact((map.get(r.keys[i])||0)+r.amount));return {column:g.name,values:[...map].sort((a,b)=>b[1]-a[1])};})};
  });
  return {columns:heads,rows:records.length,uncounted:records.filter(r=>r.amount===null).map(r=>r.line),formula:factors.map(f=>f.name).join('×'),sums,issues:issues.sort((a,b)=>a.line-b.line)};
}
export function tableSheets(result){
  const names=result.sums.map(s=>s.name+' 합계');
  const sheets=result.sums[0].by.map((group,i)=>{
    const keys=[...new Set(result.sums.flatMap(s=>s.by[i].values.map(v=>v[0])))];
    const rows=keys.map(key=>[key,...result.sums.map(s=>s.by[i].values.find(v=>v[0]===key)?.[1]??0)]);
    const last=rows.length+1;
    return {name:group.column+'별',rows:[[group.column,...names],...rows,['합계',...names.map((_,c)=>{const l=String.fromCharCode(66+c);return '=SUM('+l+'2:'+l+last+')';})]]};
  });
  if(!sheets.length)sheets.push({name:'합계',rows:[['구분','합계'],...result.sums.map(s=>[s.name,s.total])]});
  sheets.push({name:'이상한 값',rows:[['행','종류','열','내용'],...(result.issues.length?result.issues.map(i=>[i.line,i.kind,i.column,i.found]):[['','없음','','']])]});
  return {sheets};
}
export function tableReport(result){
  const won=n=>n.toLocaleString('ko-KR');
  return ['자료 '+result.rows+'행 · 계산식 '+result.formula+(result.uncounted.length?' · 값이 비거나 숫자가 아니어서 합계에 못 넣은 행: '+result.uncounted.join(', '):''),
    ...result.sums.map(s=>'['+s.name+'] 전체 '+won(s.total)+' ('+s.rows+'행)'+s.by.map(g=>'\n  '+g.column+'별: '+g.values.map(([k,v])=>k+' '+won(v)).join(' / ')).join('')),
    '이상한 값 '+result.issues.length+'건:',...result.issues.slice(0,60).map(i=>'- '+i.line+'행 '+i.kind+(i.column?' · '+i.column:'')+(i.found?' · '+i.found:'')),
    '(이 숫자는 앱이 직접 계산했습니다. 답과 문서에는 이 값을 그대로 쓰고, 어느 합계인지 함께 적으세요.)'].join('\n');
}

// ── 근거 없는 숫자 ─────────────────────────────────
const DATES=/\d{4}\s*[-/.년]\s*\d{1,2}\s*[-/.월]\s*\d{1,2}\s*일?|\d{4}\s*[-/.년]\s*\d{1,2}\s*월?|\d{1,2}\s*월\s*\d{1,2}\s*일|\d{1,2}:\d{2}(?::\d{2})?|https?:\/\/\S+/g;
export function numbersIn(text){
  const plain=String(text||'').replace(/\\n/g,'\n').replace(DATES,' ');
  const out=[...plain.matchAll(/(?<![A-Za-z0-9_.])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?![A-Za-z0-9_])/g)].map(m=>({raw:m[0],value:Number(m[0].replaceAll(',',''))}));
  for(const m of plain.matchAll(/(\d+(?:\.\d+)?)\s*만\s*(?:(\d{1,4})\s*)?원?/g))out.push({raw:m[0].trim(),value:Number(m[1])*10000+Number(m[2]||0),unit:true});
  return out;
}
export function ungroundedNumbers(content,seenTexts=[]){
  const seen=new Set(seenTexts.flatMap(t=>numbersIn(t).map(n=>n.value)));
  const list=[...seen].filter(n=>n>=100).slice(-250);
  const near=(a,b)=>Math.abs(a-b)<0.51;
  const own=numbersIn(content);
  const derived=v=>list.some(a=>near(a*1.1,v)||near(a/1.1,v)||near(a*0.1,v)||near(a/11,v)||
    // 요청이나 자료에 나온 작은 개수(2~31)를 곱한 값과, 두 값의 합·차이는 정상적인 계산입니다.
    v%a===0&&v/a>1&&v/a<=31&&seen.has(v/a)||list.some(b=>a+b===v||a-b===v));
  const summed=v=>{
    // 앞에 나온 값을 이어서 더한 합계(표의 합계 줄)
    for(let end=0;end<own.length;end++){
      if(own[end].value!==v)continue;
      let total=0;for(let i=end-1;i>=0&&total<v;i--){if(own[i].value===v)break;if(own[i].value>=100)total+=own[i].value;if(total===v)return true;}
    }
    return false;
  };
  const flagged=[],done=new Set();
  for(const {raw,value} of own){
    if(value<100||done.has(value)||value>=1900&&value<=2100&&/^\d{4}$/.test(raw))continue;
    done.add(value);
    if(seen.has(value)||derived(value)||summed(value))continue;
    flagged.push(raw);
  }
  return flagged;
}

// 답에 적은 금액 가운데 자료에 없는 것. "2만원대"를 "20만원대"로 옮겨 적는 실수를 잡습니다(2026-12-22 마우스 추천).
const moneyIn=text=>[...String(text||'').replace(DATES,' ').matchAll(/(\d{1,4}(?:\.\d+)?)\s*만\s*(?:(\d{1,4}|\d,\d{3})\s*)?원|(\d{1,3}(?:,\d{3})+|\d{3,9})\s*원|(?:₩|￦)\s*(\d{1,3}(?:,\d{3})+|\d{3,9})/g)]
  .map(m=>({raw:m[0].trim(),value:m[1]?Number(m[1])*10000+Number(String(m[2]||0).replace(',','')):Number(String(m[3]||m[4]).replaceAll(',',''))}));
export function ungroundedMoney(answer,seenTexts=[]){
  const seen=new Set(seenTexts.flatMap(t=>[...moneyIn(t),...numbersIn(t)].map(n=>n.value)));
  const own=moneyIn(answer),rest=new Set(ungroundedNumbers(answer,seenTexts).map(v=>Number(String(v).replace(/[^\d]/g,''))));
  // "3만원대"는 38,440원처럼 그 구간의 값이 자료에 있으면 맞는 말입니다.
  const rounded=v=>[...seen].some(n=>n>=v&&n<v+(v>=100000?100000:10000)&&v%10000===0);
  return [...new Set(own.filter(({raw,value})=>!seen.has(value)&&!rounded(value)&&(/만/.test(raw)||rest.has(value))).map(n=>n.raw))];
}
// "5만원 이하"처럼 정해 준 한도를 넘는 추천 줄을 찾습니다.
export function overBudget(answer,input){
  const m=/(\d{1,4}(?:\.\d+)?)\s*(만|천)?\s*원\s*(?:이하|이내|미만|아래|안쪽|까지|안으로)|(\d{1,3}(?:,\d{3})+)\s*원\s*(?:이하|이내|미만|아래|까지)/.exec(String(input||''));
  if(!m)return [];
  const limit=m[3]?Number(m[3].replaceAll(',','')):Number(m[1])*(m[2]==='만'?10000:m[2]==='천'?1000:1);
  return String(answer||'').split('\n').filter(line=>/^\s*\|/.test(line)&&!/[-:]{3}/.test(line)).filter(line=>{const price=moneyIn(line)[0];return price&&price.value>limit;}).map(line=>line.replace(/\s+/g,' ').trim().slice(0,120));
}

// ── 출처 주소 ─────────────────────────────────────
const cleanUrl=raw=>{
  const text=String(raw||'').replace(/[.,;:!?'"\]*…]+$/,'').replace(/\)+$/,m=>(String(raw).match(/\(/g)||[]).length>=m.length?m:'');
  try{const u=new URL(text);u.hash='';for(const key of [...u.searchParams.keys()])if(/^(?:utm_|fbclid|gclid)/i.test(key))u.searchParams.delete(key);
    return decodeURI(u.protocol.replace('http:','https:')+'//'+u.host.replace(/^www\./,'')+(u.pathname.replace(/\/+$/,'')||'')+u.search);}catch{return '';}
};
export const urlsIn=text=>[...new Set([...String(text||'').replaceAll('\\/','/').matchAll(/https?:\/\/[^\s<>"'`\]|\\]+/gi)].map(m=>m[0].replace(/[.,;:!?*…]+$/,'').replace(/\)$/,s=>m[0].includes('(')?s:'')))];
// %EB%8C%80… 로 풀린 한글 주소는 한 글자가 아홉 글자로 늘어나 작은 모델의 답이 중간에 잘립니다. 모델에게는 한글로 보여 줍니다.
export const readableUrls=text=>String(text??'').replace(/(?:%[89A-Fa-f][0-9A-Fa-f]){3,}/g,run=>{try{const plain=decodeURIComponent(run);return /^[가-힣]+$/.test(plain)?plain:run;}catch{return run;}});
// 끝내 확인하지 못한 채 저장할 때: 본 적 없는 주소는 빼고, 본문을 안 연 출처에는 그렇다고 적습니다.
export function markSources(text,{unseen=[],opened=[]}={}){
  let out=String(text||'');
  for(const url of unseen)out=out.split(url).join('(주소 확인 필요)');
  const known=opened.map(cleanUrl).filter(Boolean);
  for(const url of urlsIn(out).sort((a,b)=>b.length-a.length))if(!known.includes(cleanUrl(url))){
    const line=out.split('\n').findIndex(l=>l.includes(url)&&!l.includes('본문 확인 못 함'));
    if(line>=0){const rows=out.split('\n');rows[line]=rows[line].trimEnd()+' (본문 확인 못 함)';out=rows.join('\n');}
  }
  return out;
}
export function checkUrls(content,seenUrls=[]){
  const seen=new Map(seenUrls.map(u=>[cleanUrl(u),String(u)]).filter(([k])=>k));
  const cut=[],unseen=[];
  for(const url of urlsIn(content)){
    const key=cleanUrl(url);
    if(!key||seen.has(key))continue;
    const longer=[...seen].filter(([k])=>k.length>key.length&&k.startsWith(key)&&/[?&/=]/.test(k[key.length])).map(([,v])=>v);
    if(longer.length&&new URL(url).pathname.length>1)cut.push({url,candidates:longer.slice(0,4)});
    else unseen.push(url);
  }
  return {cut,unseen};
}

// ── 메모장에 열려 있던 사용자 문서 ────────────────────────
const NOTEPAD=/^notepad(?:\.exe)?$/i;
export function notepadDocument(title){
  const plain=String(title||'').replace(/\s*[-–—]\s*(?:Windows\s*)?(?:메모장|Notepad)\s*$/i,'').trim();
  return {name:plain.replace(/^[*●•]\s*/,'').trim(),unsaved:/^[*●•]/.test(plain)};
}
const EMPTY_NAME=/^(?:제목\s*없음|untitled)(?:\.txt)?$/i;
export function openDocumentBlock({title,process:program,input='',owned=[]}){
  if(!NOTEPAD.test(String(program||''))||!/(?:메모장|Notepad)\s*$/i.test(String(title||'')))return '';
  const {name,unsaved}=notepadDocument(title);
  if(!name||EMPTY_NAME.test(name)&&!unsaved)return '';
  if([...owned].some(o=>String(o).toLowerCase()===name.toLowerCase()))return '';
  const stem=name.replace(/\.[^.]+$/,'');
  const asked=String(input).toLowerCase();
  if(!EMPTY_NAME.test(name)&&/\.[a-z0-9]{1,8}$/i.test(name)&&(asked.includes(name.toLowerCase())||stem.length>=3&&asked.includes(stem.toLowerCase())))return '';
  return '이 메모장 탭에는 사용자가 전에 열어 둔 글("'+name.slice(0,60)+'")이 있어 입력하지 않았습니다. key ctrl+n으로 새 탭을 연 뒤, look으로 "제목 없음"인지 확인하고 적으세요.';
}

// ── 저장 위치 ─────────────────────────────────────
// 위치를 말하지 않은 저장은 작업공간에 합니다. 작은 모델이 "장보기.txt로 저장해"를 내 문서 폴더에 저장한 일이 있어(2026-12-23),
// 사용자가 말한 적 없는 폴더일 때만 작업공간으로 돌립니다. 초안: 제미나이, 보완: Claude.
const PLACE=/바탕\s*화면|데스크\s*탑|데스크\s*톱|다운로드|다운\s*(?:폴더|받은)|내\s*(?:문서|사진|음악|컴퓨터|pc)|(?:문서|사진|음악|비디오|동영상)\s*폴더|(?<!(?:새|이|그|저|한글|워드|엑셀|같은)\s?)문서에|폴더|디렉토리|경로|드라이브|usb|외장|클라우드|드롭박스|원드라이브|onedrive|desktop|documents|downloads|[a-z]:[\\/]|[~%]|\\\\/i;
const HOME_NAMES={'바탕화면':'Desktop','바탕 화면':'Desktop','문서':'Documents','다운로드':'Downloads','사진':'Pictures'}; // agent.mjs의 aliases와 같음
export function placeFile({file,request='',said=[],shown=[],root='',home=''}){
  const original=String(file||''),short=original.match(/^(~|바탕 ?화면|문서|다운로드|사진)[\\/](.+)$/);
  const name=short&&home?(/^[a-z]:/i.test(home)?path.win32:path.posix).join(home,HOME_NAMES[short[1]]||'',short[2]):original;
  const place=placeFull({name,request,said,shown,root,home});
  return place===name?original:place;
}
function placeFull({name,request,said,shown,root,home}){
  const windows=/^[a-z]:[\\/]/i.test(name)||/^\\\\/.test(name),p=windows?path.win32:path.posix;
  if(!root||!p.isAbsolute(name))return name;
  const full=p.resolve(name),dir=p.dirname(full),low=text=>String(text||'').replaceAll('\\','/').replace(/\/+/g,'/').toLowerCase();
  const rel=p.relative(p.resolve(root),full);
  if(!rel.startsWith('..')&&!p.isAbsolute(rel))return name;
  // 이번 요청이나 앞서 한 말에 위치가 있으면 그대로 둡니다. 어디인지 애매해도 사용자가 위치를 말한 것이므로 건드리지 않습니다.
  const words=[request,...said].map(String);
  if(words.some(text=>PLACE.test(text)))return name;
  // 폴더 이름만 말한 것("과제에 넣어줘")도 위치입니다. 홈 폴더까지의 이름(Users, 계정 이름)은 세지 않습니다.
  const homeParts=low(home).split('/').filter(Boolean),parts=low(dir).split('/').filter(Boolean).filter((part,i)=>part!==homeParts[i]&&!/^(?:[a-z]:|users|home)$/.test(part)&&part.length>1);
  if(words.some(text=>parts.some(part=>low(text).includes(part))))return name;
  // 앞에서 읽었거나 찾은 폴더, 지난 답이나 지침에 적힌 폴더도 근거가 있는 위치입니다.
  if(shown.some(text=>low(text).includes(low(dir)+'/')||low(text).includes(low(full))))return name;
  return p.join(root,p.basename(full));
}
