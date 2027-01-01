// 로컬 모델이 찾는 일만 나오면 C 드라이브 전체를 훑는 명령을 내서, 한 번에 2~3분씩 서너 번을 기다리게 하던 것(2026-12-23, 초안: 제미나이, 검토·수정: Claude).
// 드라이브나 사용자 폴더 전체를 훑는 명령이면 실행하지 않고, 작업 폴더부터 찾는 명령을 알려 줍니다. 사용자가 전체를 찾으라고 했거나 용량을 재는 일은 막지 않습니다.
const WHOLE=/[A-Za-z]\s*:?\s*드라이브|(?:컴퓨터|피시|PC|노트북|드라이브|하드|디스크)\s*(?:전체|전부|통째|다\s*뒤)|(?:모든|전체|전)\s*(?:드라이브|디스크)/i;
const SIZE=/용량|디스크\s*(?:사용|정리)/;
const CONTENT=/적어\s*둔|적은|적힌|써\s*(?:둔|놓은)|들어\s*있|얘기|이야기|내용|포함|언급/;
const quotePs=text=>"'"+String(text??'').replace(/'/g,"''")+"'";
const bare=token=>{const text=String(token??'').trim();return /^(["'])[\s\S]*\1$/.test(text)&&text.length>1?text.slice(1,-1):text;};
// 따옴표 안을 건드리지 않고 나눕니다. ends에 든 글자에서 끊고, keep에 든 글자는 따로 한 조각으로 남깁니다.
function split(text,ends,keep=''){
  const parts=[];let part='',quote='';
  const push=()=>{if(part.trim())parts.push(part.trim());part='';};
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(quote){part+=ch;if(quote==='"'&&ch==='`'&&i+1<text.length)part+=text[++i];else if(ch===quote){if(quote==="'"&&text[i+1]==="'")part+=text[++i];else quote='';}continue;}
    if(ch==='"'||ch==="'"){quote=ch;part+=ch;continue;}
    if(ends.includes(ch)){push();continue;}
    if(keep.includes(ch)){push();parts.push(ch);continue;}
    part+=ch;
  }
  push();return parts;
}
// 드라이브 뿌리, C:\Users, 사용자 폴더 자체인지. 상대 경로는 지금 자리(here)가 넓을 때만 넓습니다.
function widePath(token,here=false){
  const text=bare(token).trim();
  if(!/^(?:[A-Za-z]:|[\\/]|\$home\b|\$env:|\$\{?env:|~)/i.test(text))return here;
  const name=text.replace(/\//g,'\\').replace(/\\?\*?$/,'').replace(/\\+$/,'').replace(/\$\{(env:\w+)\}/i,'$$$1');
  return !name||/^[A-Za-z]:$|^[A-Za-z]:\\users(?:\\[^\\]+)?$|^\$env:(?:systemdrive|homedrive|userprofile|homepath)$|^\$env:systemdrive\\users$|^\$home$|^~$/i.test(name);
}
function searchesWide(command){
  let here=false;
  for(const statement of split(command,';\r\n|&')){
    const words=split(statement.replace(/^[\s({@]*(?:\$[\w:]+\s*\+?=\s*)?[\s({@&]*/,'').replace(/[)}\s]+$/,''),' \t',','),head=bare(words[0]).toLowerCase().replace(/\.exe$/,'');
    if(/^(?:set-location|cd|sl|chdir|push-location|pushd)$/.test(head)){const target=words.slice(1).find(word=>!/^[-,]/.test(word)&&!/^\/d$/i.test(word));if(target)here=widePath(target,here);continue;}
    if(head==='where'){if(words.some((word,i)=>/^\/r$/i.test(word)&&words[i+1]&&widePath(words[i+1],here)))return true;continue;}
    if(!/^(?:get-childitem|gci|ls|dir)$/.test(head))continue;
    let deep=false;const paths=[];
    for(let i=1;i<words.length;i++){
      const word=words[i];
      if(/^-r(?:e(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?)?(?::\$true)?$/i.test(word)||head==='dir'&&/^\/s$/i.test(word)){deep=true;continue;}
      if(/^-depth$/i.test(word)){if(Number(bare(words[++i]))>=5)deep=true;continue;}
      if(/^-(?:filter|include|exclude|attributes|erroraction|ea|warningaction|wa|outvariable|ov|name)$/i.test(word)){if(!/^-name$/i.test(word)){i++;while(words[i+1]===','){i+=2;}}continue;}
      if(word===','||word.startsWith('-')||head==='dir'&&/^\/\w/.test(word))continue;
      paths.push(word);
    }
    if(deep&&(paths.length?paths.some(item=>widePath(item,here)):here))return true;
  }
  return false;
}
const VALUE=`('(?:''|[^'])*'|"[^"]*"|[^\\s;|)]+)`;
const valueOf=(command,re)=>{const found=re.exec(command);const text=found?bare(found[1]).trim():'';return /^[-$]/.test(text)?'':text;};
export function wideSearch(command,{root='',places=[],request=''}={}){
  try{
    const text=String(command??'').trim(),asked=String(request??'');
    if(!text||WHOLE.test(asked)||SIZE.test(asked)||/\bMeasure-Object\b[^;\r\n]*-Sum\b/i.test(text)||!searchesWide(text))return '';
    const pattern=valueOf(text,new RegExp('\\bSelect-String\\b[^;|\\r\\n]*?-Pattern\\s+'+VALUE,'i'))||valueOf(text,new RegExp('\\bSelect-String\\s+'+VALUE,'i'))||valueOf(text,new RegExp('-(?:like|match)\\s+'+VALUE,'i')).replace(/^\*+|\*+$/g,'');
    const filter=[valueOf(text,new RegExp('-(?:Filter|Include)\\s+'+VALUE,'i')),valueOf(text,new RegExp('\\bwhere(?:\\.exe)?\\s+/r\\s+(?:"[^"]*"|\\S+)\\s+'+VALUE,'i'))].find(value=>value&&!/^\*(?:\.\*)?$/.test(value))||'';
    const inside=/\bSelect-String\b/i.test(text)&&!/\.(?:Name|FullName)\s*\|/i.test(text)&&!filter||CONTENT.test(asked);
    // 내용으로 찾을 때는 큰 파일과 딸린 폴더를 건너뜁니다(동영상·압축 파일까지 읽느라 2분 넘게 걸리던 것).
    const find=(dirs,places=false)=>'Get-ChildItem -LiteralPath '+dirs.map(quotePs).join(',')+(inside?' -Recurse -File -ErrorAction SilentlyContinue | Where-Object {$_.Length -lt 3MB -and $_.FullName -notmatch '+quotePs(places?'\\\\(node_modules|\\.git|AppData)\\\\':'\\\\(node_modules|\\.git)\\\\')+'} | Select-String -Pattern '+quotePs(pattern||filter.replace(/\*/g,'')||'찾을 낱말')+' -List | Select-Object Path,Line | Format-List':
      ' -Recurse -Filter '+quotePs(filter||(pattern?'*'+pattern+'*':'*찾을 이름*'))+' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName');
    const near=root&&!widePath(root)?[root]:[],rest=places.filter(place=>place&&!widePath(place));
    if(!near.length&&!rest.length)return '';
    // 명령을 두 줄 주면 작은 모델이 이어 붙여 한꺼번에 돌리므로, 바로 쓸 명령은 하나만 줍니다.
    return '실행하지 않았습니다. 드라이브나 사용자 폴더 전체를 훑으면 몇 분씩 걸립니다. '+(near.length?'사용자가 말한 파일은 보통 작업 폴더에 있으니 이 명령으로 먼저 찾고, 찾았으면 거기서 끝내세요.\n'+find(near)+(rest.length?'\n결과가 없을 때만 -LiteralPath를 이 폴더들로 바꿔 한 번 더 찾으세요: '+rest.map(quotePs).join(','):''):'바탕화면·문서·다운로드에서 찾으세요.\n'+find(rest,true));
  }catch{return '';}
}

// 찾아서 보여 주기만 하는 명령인지. 이런 명령은 몇 분 만에 끊고 그때까지 찾은 것을 보여 줘도 잃을 것이 없습니다(2026-12-23, 초안: 제미나이).
// 문서 폴더 셋의 내용을 다 읽는 명령 하나가 5분 넘게 돌던 것. 정렬·합계처럼 끝나야 결과가 나오는 것과 큰 파일 찾기는 끝까지 돌리고, 의심스러우면 false입니다.
const FIRST=/^(?:get-childitem|gci|ls|dir)$/,NEXT=/^(?:select-string|sls|where-object|where|\?|select-object|select|format-list|fl|format-table|ft|out-string|foreach-object|foreach|%)$/;
const COMPARE=/^-(?:c|i)?(?:eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|in|notin|is|isnot)$|^-(?:and|or|not|xor)$/i;
const unquoted=text=>text.replace(/'(?:''|[^'])*'|"(?:`[\s\S]|[^"`])*"/g,' ');
// 중괄호 묶음을 한 조각으로 두고 나눕니다. 짝이 안 맞으면 null.
function words(text){
  const parts=[];let part='',quote='',depth=0;
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(quote){part+=ch;if(quote==='"'&&ch==='`'&&i+1<text.length)part+=text[++i];else if(ch===quote)quote='';continue;}
    if(ch==='"'||ch==="'"){quote=ch;part+=ch;continue;}
    if(ch==='{')depth++;else if(ch==='}'&&--depth<0)return null;
    if(!depth&&/\s/.test(ch)){if(part)parts.push(part);part='';continue;}
    part+=ch;
  }
  if(quote||depth)return null;
  if(part)parts.push(part);
  return parts;
}
function plainFilter(block){
  const inside=unquoted(block.slice(1,-1)).trim();
  if(!block.endsWith('}')||!inside||/[>&;=`]|\.\w+\s*\(/.test(inside))return false;
  return (inside.match(/\$[\w.]+|-[A-Za-z]+|[\w.]+|[^\s\w]/g)||[]).every(word=>/^[()!,]$|^\d+(?:\.\d+)?(?:[KMGT]B)?$|^\$(?:_|psitem)(?:\.\w+)*$|^\$(?:true|false|null)$/i.test(word)||COMPARE.test(word));
}
export function searchOnly(command){
  try{
    const text=String(command??'').trim();let deep=false;
    if(!text||/-g[te]\s*\d+(?:\.\d+)?\s*[MGT]B/i.test(text)||/[>&`]|\$[\w:]+\s*\+?=/.test(unquoted(text))||text.replace(/'(?:''|[^'])*'/g,' ').includes('$('))return false;
    for(const statement of split(text,';\r\n')){
      const stages=split(statement,'|');
      for(const [index,stage] of stages.entries()){
        const parts=words(stage),head=String(parts?.[0]||'').toLowerCase(),rest=parts?.slice(1)||[];
        if(!index&&/^(?:set-location|cd|sl)$/.test(head)){if(stages.length>1||rest.some(part=>part.startsWith('{')))return false;break;}
        if(!(index?NEXT:FIRST).test(head))return false;
        const blocks=rest.filter(part=>part.startsWith('{'));
        if(!index){if(blocks.length)return false;if(rest.some(part=>/^-r(?:e(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?)?$/i.test(part)||head==='dir'&&/^\/s$/i.test(part)))deep=true;}
        else if(/^(?:foreach|%)/.test(head)){if(rest.length!==1||!/^\{\s*\$(?:_|psitem)\.\w+\s*\}$/i.test(rest[0]))return false;}
        else if(/^(?:where|\?)/.test(head)){if(!blocks.every(plainFilter))return false;}
        else if(blocks.length)return false;
      }
    }
    return deep;
  }catch{return false;}
}
