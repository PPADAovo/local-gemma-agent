// 대충 말한 요청과 캡처를 알아듣고, 빈 검색에서 맴돌지 않게 하는 순수 함수 모음 (2026-12-23, 초안: 제미나이 / 검토·수정: Claude)
// 계기: 캡처를 붙이고 "이거 다 휴지통으로 핸드폰 알람"이라고 했는데, 캡처와 라벨은 보지 않고 본문에서 "핸드폰 알람"만 16번 되풀이해 찾음.
// 특정 낱말이나 사용자에게 맞춘 규칙은 두지 않습니다.
const key=s=>String(s||'').normalize('NFC').toLowerCase().replace(/[\s\-_/"'“”‘’]+/g,'');
const squeeze=s=>String(s||'').replace(/\s+/g,' ').trim();
const QUALIFIER=/(?:^|\s)(-?(?:is|in|from|to|cc|bcc|has|after|before|older_than|newer_than|older|newer|larger|smaller|size|filename|category|deliveredto|list|label|subject):(?:"[^"]*"|\([^)]*\)|\S+))/gi;
const SYSTEM_LABEL=/^(?:inbox|sent|trash|spam|unread|important|starred|drafts?|chats?|category_\w+|받은편지함|보낸편지함|휴지통|스팸함?|중요|별표)$/i;

export function splitQuery(raw){
  const qualifiers=[],text=squeeze(raw).replace(QUALIFIER,(_,token)=>{qualifiers.push(token);return ' ';});
  return {qualifiers,core:squeeze(text)};
}
// 도구마다 응답 모양이 달라, 이름이 적힌 항목을 모두 모읍니다.
export function labelNames(data){
  let value=data;if(typeof value==='string')try{value=JSON.parse(value);}catch{return [];}
  const names=new Set(),walk=(v,depth)=>{
    if(depth>5||!v||typeof v!=='object')return;
    if(Array.isArray(v)){for(const x of v)walk(x,depth+1);return;}
    const name=v.name??v.display_name??v.displayName;
    if(typeof name==='string'&&name.trim())names.add(name.trim());
    for(const x of Object.values(v))walk(x,depth+1);
  };
  walk(value,0);
  return [...names].filter(n=>!SYSTEM_LABEL.test(n));
}
// 요청에 이름이 그대로 나오는 라벨. 두 개 이상 겹치면 더 긴 이름에 포함된 것은 뺍니다("알람"과 "핸드폰 알람").
export function namedLabels(text,labels=[]){
  const flat=key(text);
  const hit=[...new Set(labels.map(l=>typeof l==='string'?l:l?.name).filter(n=>key(n).length>=3&&flat.includes(key(n))))].sort((a,b)=>key(b).length-key(a).length);
  return hit.filter((n,i)=>!hit.slice(0,i).some(longer=>key(longer).includes(key(n))));
}
export const labelQuery=name=>'label:'+(/["()]/.test(name)?'"'+name.replace(/"/g,'')+'"':name.trim().replace(/[\s/]+/g,'-'));
const near=(a,b)=>{if(a===b||a.length!==b.length||a.length<2)return false;let d=0;for(let i=0;i<a.length;i++)if(a[i]!==b[i]&&++d>1)return false;return true;};
// 캡처의 여러 줄에 되풀이되는 말 묶음. 목록 캡처는 줄이 보낸 사람 이름으로 시작하므로 줄 앞부분만 비교하면 안 됩니다.
// 칸이 붙어 읽힌 말("알람 핸드폰 알림")은 한 제목이 아니므로 같은 말이나 거의 같은 말이 두 번 든 묶음은 버립니다.
export function repeatedPhrases(text,{request='',max=2}={}){
  const lines=String(text||'').split(/\r?\n/).map(l=>squeeze(l.replace(/[^0-9A-Za-z가-힣\s]/g,' '))).filter(l=>l.length>=4);
  const asked=(String(request).match(/[가-힣A-Za-z]{2,}/g)||[]),counts=new Map();
  const related=phrase=>phrase.split(' ').filter(w=>asked.some(a=>a===w||near(a,w)||w.length>=2&&a.startsWith(w))).length;
  for(const line of lines){
    const words=line.split(' '),seen=new Set();
    for(let size=2;size<=3;size++)for(let i=0;i+size<=words.length;i++){
      const part=words.slice(i,i+size);if(part.some((w,n)=>part.slice(n+1).some(v=>v===w||near(v,w)))||part.some(w=>w.length<2))continue;
      const phrase=part.join(' ');if(phrase.length>=5&&!/^[\d\s]+$/.test(phrase)&&!seen.has(phrase)){seen.add(phrase);counts.set(phrase,(counts.get(phrase)||0)+1);}
    }
  }
  const need=Math.max(3,Math.ceil(lines.length*0.3)),picked=[];
  for(const [phrase] of [...counts].filter(([,n])=>n>=need).sort((a,b)=>related(b[0])-related(a[0])||b[0].length-a[0].length||b[1]-a[1])){
    if(picked.some(p=>p.includes(phrase)||phrase.includes(p)))continue;
    picked.push(phrase);if(picked.length>=max)break;
  }
  return picked;
}
// 첫 검색이 0건일 때 차례로 시도할 검색. sure는 라벨 이름이 요청이나 검색어와 정확히 같을 때만 true입니다.
export function searchVariants({query='',request='',labels=[],imageText=''}={}){
  const original=squeeze(query),{qualifiers,core}=splitQuery(original),bare=squeeze(core.replace(/["“”]/g,' ').replace(/\b(?:OR|AND)\b/g,' '));
  const keep=qualifiers.filter(q=>!/^-?(?:label|subject):/i.test(q)),out=[],seen=new Set([original.toLowerCase()]);
  const add=(body,why,sure=false)=>{const q=squeeze([...keep,body].join(' '));if(!body||seen.has(q.toLowerCase())||out.length>=6)return;seen.add(q.toLowerCase());out.push({query:q,why,sure});};
  const exact=labels.map(l=>typeof l==='string'?l:l?.name).filter(n=>n&&key(n)===key(bare)&&key(n).length>=2);
  for(const name of new Set([...exact,...namedLabels(request,labels)]))add(labelQuery(name),'이름이 같은 라벨 "'+name+'"',true);
  for(const phrase of repeatedPhrases(imageText,{request:request+' '+bare}))add('"'+phrase+'"','사진에 되풀이해 나오는 말');
  if(/["“”]/.test(core))add(bare,'따옴표를 뺀 검색');
  // 사진에 한두 번만 나온 비슷한 말은 잘못 읽은 글자일 때가 많아(핸드폰 → 현드폰) 많이 나온 말부터 봅니다.
  const words=(imageText.match(/[가-힣A-Za-z]{2,}/g)||[]),often=new Map();for(const w of words)often.set(w,(often.get(w)||0)+1);
  const top=Math.max(0,...often.values()),named=labels.map(l=>typeof l==='string'?l:l?.name||'').join(' ').match(/[가-힣A-Za-z]{2,}/g)||[];
  const pool=[...new Set([...named,...[...often].filter(([,n])=>n>=top*0.5).sort((x,y)=>y[1]-x[1]).map(([w])=>w)])];
  for(const word of bare.match(/[가-힣A-Za-z]{2,}/g)||[])for(const other of pool)if(near(word.toLowerCase(),other.toLowerCase()))add(bare.replace(word,other),'한 글자 다른 말 '+word+' → '+other);
  return out;
}
// 결과 목록이 비었는지. 목록이 하나도 없거나 오류면 판단하지 않습니다(false).
export function emptySearch(name,result){
  if(!/(?:^|[._])(?:search|find|query)/i.test(String(name||'')))return false;
  let data=result;if(typeof data==='string')try{data=JSON.parse(data);}catch{return false;}
  if(!data||typeof data!=='object'||data.error||data.success===false)return false;
  if(Array.isArray(data))return data.length===0;
  const lists=Object.values(data).filter(Array.isArray);
  return lists.length>0&&lists.every(l=>!l.length);
}
// 사진이 요청의 대상을 가리키는 경우. 사진 자체를 고치거나 설명해 달라는 요청은 아닙니다.
export function needsImageText({input='',imageCount=0}={}){
  if(!(imageCount>0))return false;
  const text=squeeze(input);
  if(/(?:사진|이미지|그림|배경|화질|색감|로고|워터마크|얼굴)[^.!?\n]{0,14}(?:편집|보정|합성|지워|제거|바꿔|수정|잘라|크롭|설명|묘사|그려|만들)|누끼|그려\s*(?:줘|주세요)|스타일로|무슨\s*(?:사진|그림)|어떻게\s*생겼|처럼\s*(?:만들|그려|꾸며)/.test(text))return false;
  if(/이거|이것|이걸|이런\s*거|그거|그것|저거|이\s*(?:메일|목록|화면|창|글|내용|페이지|파일|일정|문서|표|오류|에러)|여기\s*(?:있|나온|보이|적)|위에|캡처|캡쳐|스크린샷|스샷/.test(text))return true;
  return text.replace(/\s/g,'').length<=24&&/휴지통|삭제|지워|버려|옮겨|정리|찾아|확인|답장|등록|추가|저장|적어|해\s*줘|해결|고쳐/.test(text);
}
// 앱이 라벨 전체를 한 번에 처리해도 되는 요청인지. 날짜·보낸 사람·제외 같은 조건이 붙으면 모델이 조건을 따져야 합니다.
export const plainAll=text=>/(?:^|[\s,])(?:싹\s*)?(?:다|모두|전부|전체|모든|싹)(?=[\s.,!~]|$)/.test(text)&&
  !/말고|빼고|빼\s*줘|제외|남기|남겨|아닌|만\s*(?:골라|빼|남|휴지|삭제|지워|옮)|이후|이전|부터|까지|지난|어제|오늘|그제|이번|저번|최근|오래된|\d+\s*(?:월|일|주|년|개|통|건|시)|안\s*읽|읽은|중에|중\s*에서|보낸|에서\s*온|(?:이|가)\s*있는|없는/.test(text);
// 묶음의 대다수가 함께 쓰는 제목 말. 라벨로 한꺼번에 버릴 때, 그 라벨에 섞여 든 다른 메일을 가려내는 데 씁니다
// (2026-12-23: "핸드폰 알람" 라벨에 교수님께 보낸 메일 1통이 섞여 있었음). 80%가 넘게 함께 쓰는 말이 없으면 ''.
export function commonSubject(subjects,request=''){
  const list=(subjects||[]).map(s=>squeeze(String(s||'').replace(/["()]/g,' '))).filter(Boolean);
  if(list.length<5)return '';
  const phrase=repeatedPhrases(list.join('\n'),{request,max:1})[0]||'';
  return phrase&&list.filter(s=>squeeze(s.replace(/[^0-9A-Za-z가-힣\s]/g,' ')).includes(phrase)).length/list.length>=0.8?phrase:'';
}
