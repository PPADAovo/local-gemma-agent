// 처음 켰을 때 채팅에서 하는 첫 설정 튜토리얼(/첫설정). 모델에게 맡기지 않고 정해진 순서로 진행합니다.
//  0. 시작 전 안내(비밀번호 입력 금지·클라우드 전송 포함)
//  1. 나에 대해(호칭·주 용도·답변 길이)  2. 작업 승인 방식  3. 이 PC 확인(RAM·그래픽카드)
//  4. 로컬 AI 실행기(Ollama)와 모델  5. 연결 상태(계정 로그인은 그 기능을 처음 쓸 때)
//  → 끝나면 주 용도에 맞는 첫 작업을 하나 제안하고 setup-done.json 표시를 남깁니다.
// 개인정보 원칙: 아이디·비밀번호·이메일·카드번호는 묻지 않습니다. 사용자 정보는 이 PC의 USER.md에만 저장합니다.
import fs from 'node:fs/promises';
import path from 'node:path';

const gb=n=>Number.isFinite(n)?n.toFixed(n<10?1:0)+'GB':'알 수 없음';
const TOTAL=5;

// 그래픽카드(없으면 RAM) 크기로 새로 받을 모델을 고릅니다. 이미 설치된 것 중 맞는 게 있으면 그걸 씁니다.
export function recommendModel({vram,ram,installed=[],fitsGPU=()=>null,rank=[]}){
  const have=rank.find(name=>installed.includes(name) && fitsGPU(name)===true);
  if(have)return {name:have,installed:true,why:'그래픽카드에 통째로 들어가는 설치된 모델 중 가장 좋은 모델'};
  const memory=Number.isFinite(vram)&&vram>0?vram:null;
  const pick=memory>=10?{name:'gemma4:12b',size:7.5}:memory>=7?{name:'qwen3.5:9b',size:6.1}:memory>=4||ram>=16?{name:'gemma4:e4b',size:3.3}:{name:'gemma4:e2b',size:1.7};
  const already=installed.includes(pick.name);
  return {...pick,installed:already,why:memory?'그래픽카드 '+gb(memory)+'에 맞는 크기':'그래픽카드가 없어 RAM '+gb(ram)+'에서 돌릴 수 있는 크기'};
}

// 처음 쓰는 사람에게 보여 주는 안내. 첫 설정 맨 앞의 확인 카드와 설정 결과 아래에 같은 글이 나옵니다.
export const FIRST_NOTICE=[
  '로컬 모델은 대형 모델(ChatGPT·Claude·Gemini 등)에 비해 느릴 수 있어요.',
  '답이 부정확할 수 있어요.',
  '작업을 틀리게 할 수 있어요. 중요한 결과는 직접 확인해 주세요.',
  '파일 삭제·수정 권한을 줄 때는 신중해야 해요. 처음에는 "나 대신 승인"이나 "승인 요청"으로 시작하는 것을 권해요.',
  '비밀번호·카드번호·인증번호는 채팅에 적지 마세요. 계정 연결이 필요하면 그 기능을 처음 쓸 때 로그인 창에서 직접 해요.',
  '로컬이 풀지 못한 어려운 작업은 Gemini 같은 클라우드 모델에 도움을 받을 수 있어요. 이때 대화와 관련 파일 내용이 그 서비스로 전송돼요.'
];

// 주 용도별 첫 작업 제안(스킬 onboard와 같은 내용)
export const USES={
  '문서 — 보고서·PPT·엑셀 만들기':{key:'문서',first:'회의 내용이나 메모를 붙여 넣고 "PPT로 만들어줘"라고 해 보세요.'},
  '코딩 — 코드 읽기·고치기':{key:'코딩',first:'입력창 아래 📁 프로젝트에서 폴더를 고른 뒤 "이 프로젝트 구조 설명해줘"라고 해 보세요.'},
  '조사 — 검색해서 정리하기':{key:'조사',first:'"요즘 노트북 추천 정리해줘"처럼 궁금한 주제를 말해 보세요.'},
  'PC 조작 — 앱·화면 대신 다루기':{key:'PC 조작',first:'"메모장 열고 오늘 할 일 적어줘"라고 해 보세요.'}
};
const LENGTHS={'짧게 — 핵심만':'짧게 핵심만','자세히 — 이유와 단계까지':'자세히(이유와 단계까지)'};
const MODES={'나 대신 승인 — 위험할 수 있는 작업만 확인 (추천)':'auto','승인 요청 — 파일 변경·명령·앱 조작·인터넷 사용 시 항상 확인':'confirm','모두 승인 — 묻지 않고 실행, 되돌릴 수 없는 삭제만 확인':'full'};
const SKIP='건너뛰기';

// 호칭으로 쓸 수 있는 글인지 확인합니다. 이메일·전화번호·비밀번호처럼 보이면 저장하지 않습니다.
export function cleanNickname(text){
  const nick=String(text||'').replace(/\s+/g,' ').trim();
  if(!nick || nick===SKIP)return {ok:false,reason:'skip'};
  if(nick.length>20)return {ok:false,reason:'호칭은 20자 이내로 적어 주세요.'};
  if(/@|https?:|www\./i.test(nick))return {ok:false,reason:'이메일이나 주소는 호칭으로 저장하지 않아요.'};
  if(/\d{4,}/.test(nick)||/[0-9]/.test(nick)&&/[a-z]/i.test(nick)&&/[^\w\s가-힣]/.test(nick))return {ok:false,reason:'번호나 비밀번호처럼 보이는 글은 저장하지 않아요.'};
  return {ok:true,nick};
}

export async function runFirstSetup({progress=()=>{},ask,emit=()=>{},endpoint='http://127.0.0.1:11434',probe,listInstalled,fitsGPU,rank=[],checks={},saveNickname,saveProfile,dataDir,fetchImpl=fetch}){
  const lines=[];const step=(n,t)=>progress(n+'/'+TOTAL+' '+t);
  const remember=async line=>{try{await saveProfile?.(line);}catch{}};
  // 0. 처음 쓰는 사람에게 먼저 알려 둘 것. 읽었다는 확인만 받고, 답과 상관없이 설정을 이어 갑니다.
  await ask({kind:'question',title:'시작하기 전에 알아 두세요',question:FIRST_NOTICE.map((line,i)=>(i+1)+'. '+line).join('\n'),options:['확인했어요'],choicesOnly:true});

  // 1. 나에 대해 — 호칭·주 용도·답변 길이. 모두 건너뛸 수 있고, 이 PC에만 저장합니다.
  step(1,'나에 대해 알려 주세요.');
  let nick=null,tries=0,hint='';
  while(tries++<2){
    const answer=await ask({kind:'question',title:'어떻게 불러 드릴까요?',question:hint+'답변할 때 부를 호칭을 적어 주세요. (예: 길동님)\n이름 대신 별명도 괜찮아요. 이메일·전화번호는 적지 마세요.',options:[SKIP]});
    const checked=cleanNickname(answer);
    if(checked.ok){nick=checked.nick;break;}
    if(checked.reason==='skip')break;
    hint=checked.reason+'\n';
  }
  if(nick){await saveNickname?.(nick);emit('@prefs '+JSON.stringify({nickname:nick}));lines.push('| 호칭 | '+nick+' |');}
  else lines.push('| 호칭 | ⬜ 정하지 않음 — 설정 → 개인 맞춤 설정에서 적을 수 있어요 |');

  const usePicked=await ask({kind:'question',title:'주로 어떤 일에 쓰실 건가요?',question:'가장 많이 할 일 하나를 골라 주세요. 첫 작업 추천에 써요.',options:[...Object.keys(USES),SKIP],choicesOnly:true});
  const use=USES[usePicked];
  if(use){await remember('주 용도: '+use.key);lines.push('| 주 용도 | '+use.key+' |');}

  const lenPicked=await ask({kind:'question',title:'답변은 어떻게 드릴까요?',question:'언제든 "더 자세히" 또는 "짧게"라고 하면 바뀌어요.',options:[...Object.keys(LENGTHS),SKIP],choicesOnly:true});
  const len=LENGTHS[lenPicked];
  if(len){await remember('답변 선호: '+len);lines.push('| 답변 길이 | '+lenPicked.split(' — ')[0]+' |');}

  // 2. 작업 승인 방식
  step(2,'작업 승인 방식을 정합니다.');
  const picked=await ask({kind:'question',title:'작업 승인 방식',question:'에이전트가 컴퓨터에서 일할 때 언제 확인을 받을까요?\n어떤 방식이든 메일·메시지 보내기, 결제, 비밀번호 입력은 하지 않거나 먼저 물어봐요.\n로컬 모델은 틀릴 수 있으니 파일 삭제·수정 권한은 신중하게 주세요. 입력창 왼쪽 아래 버튼으로 언제든 바꿀 수 있어요.',options:Object.keys(MODES),choicesOnly:true});
  const mode=MODES[picked];
  if(mode){emit('@prefs '+JSON.stringify({approval:mode}));lines.push('| 승인 방식 | '+picked.split(' — ')[0]+' |');}

  // 3. RAM과 그래픽카드
  step(3,'이 PC의 RAM과 그래픽카드를 확인합니다.');
  const cap=await probe().catch(()=>null);
  const ram=cap?.ramTotal,vram=cap?.vramTotal;
  lines.push('| RAM | '+gb(ram)+' |','| 그래픽카드 메모리 | '+(vram?gb(vram):'없음 (CPU로 실행)')+' |');

  // 4. Ollama와 모델
  step(4,'로컬 AI 실행기(Ollama)와 모델을 확인합니다.');
  const ollamaUp=async()=>fetchImpl(endpoint+'/api/tags',{signal:AbortSignal.timeout(2500)}).then(r=>r.ok).catch(()=>false);
  if(!await ollamaUp()){
    const answer=await ask({kind:'question',title:'Ollama 설치가 필요해요',question:'이 앱은 이 PC 안에서 AI 모델을 돌리는 "Ollama"가 필요합니다.\n1. https://ollama.com/download 에서 Windows용을 내려받아 설치하세요.\n2. 설치가 끝나면 자동으로 알아채고 다음 단계로 넘어갑니다.',
      options:['설치했어요','나중에 할게요'],until:ollamaUp,untilAnswer:'설치했어요'});
    if(answer!=='설치했어요' || !await ollamaUp()){
      lines.push('| Ollama | ⬜ 설치 필요 — https://ollama.com/download |');
      return finish(lines,'Ollama가 없어 모델 설정은 건너뛰었습니다. 앞에서 정한 호칭·승인 방식은 저장됐어요. 설치한 뒤 "/첫설정"을 다시 입력하면 이어서 진행합니다.',false);
    }
  }
  lines.push('| Ollama | ✅ 실행 중 |');
  let installed=await listInstalled().catch(()=>[]);
  const rec=recommendModel({vram,ram,installed,fitsGPU,rank});
  let modelLine;
  if(rec.installed)modelLine='✅ '+rec.name+' ('+rec.why+')';
  else{
    const answer=await ask({kind:'question',title:'모델 내려받기',question:'이 PC에는 '+rec.name+' 모델('+gb(rec.size)+')이 알맞습니다 — '+rec.why+'.\n내려받을까요? 인터넷으로 약 '+gb(rec.size)+'를 받으며, 몇 분 걸릴 수 있습니다.',options:['내려받기','나중에']});
    if(answer==='내려받기'){
      const ok=await pullModel(rec.name,{endpoint,progress,fetchImpl}).catch(e=>{progress('내려받기 실패: '+e.message);return false;});
      modelLine=ok?'✅ '+rec.name+' 내려받음':'⬜ '+rec.name+' 내려받기 실패 — 모델 메뉴에서 다시 받을 수 있어요';
    }else modelLine='⬜ '+rec.name+' 추천 (아직 안 받음 — 입력창 오른쪽 아래 모델 메뉴에서 받을 수 있어요)';
  }
  lines.push('| 모델 | '+modelLine+' |','| 모델 선택 | 자동 — 평소엔 빠른 모델, 어려운 작업에서 막히면 더 큰 모델로 바꿉니다 |');

  // 5. 연결 상태 — 여기서는 확인만 하고 로그인은 묻지 않습니다. 필요한 기능을 처음 쓸 때 연결합니다.
  step(5,'연결 상태를 확인합니다. (로그인은 필요할 때 따로 해요)');
  for(const [label,check,how] of [
    ['Codex(ChatGPT) 계정',checks.codex,'설정 → 계정에서 로그인'],
    ['Gmail',checks.gmail,'메일 작업을 처음 시킬 때 연결'],
    ['Notion',checks.notion,'Notion 작업을 처음 시킬 때 연결'],
    ['GitHub',checks.github,'GitHub 작업을 처음 시킬 때 연결'],
    ['Gemini(로컬이 막힐 때 도움)',checks.gemini,'앱 폴더의 "제미나이-연결.cmd" 실행'],
    ['Chrome 작업 탭 확장',checks.workTab,'설정 → 브라우저에서 확장 설치']]){
    if(!check)continue;
    progress('연결 확인 · '+label);
    const ok=await Promise.race([check().catch(()=>false),new Promise(r=>setTimeout(()=>r(null),20000))]);
    lines.push('| '+label+' | '+(ok===true?'✅ 연결됨':ok===null?'⬜ 확인 시간 초과 — '+how:'⬜ 필요할 때 — '+how)+' |');
  }

  if(dataDir){await fs.mkdir(dataDir,{recursive:true});await fs.writeFile(path.join(dataDir,'setup-done.json'),JSON.stringify({at:new Date().toISOString()}));}
  const hello=nick?nick+', ':'';
  const first=use?'\n\n**첫 작업 추천**: '+use.first:'\n\n이제 "바탕화면 스크린샷 찍어줘", "메모장에 할 일 적어줘"처럼 편하게 요청해 보세요.';
  return finish(lines,hello+'설정을 마쳤어요.'+first+'\n\n"/첫설정"을 입력하면 언제든 다시 할 수 있어요. 작업 중에는 Esc로 멈출 수 있어요.',true);
}

function finish(lines,tail,complete){
  return {answer:'## 첫 설정\n\n| 항목 | 결과 |\n|---|---|\n'+lines.join('\n')+'\n\n'+tail+'\n\n**알아 두세요**\n'+FIRST_NOTICE.map(line=>'- '+line).join('\n'),complete};
}

// Ollama로 모델 내려받기(진행률 표시)
export async function pullModel(name,{endpoint,progress=()=>{},fetchImpl=fetch}){
  const r=await fetchImpl(endpoint+'/api/pull',{method:'POST',body:JSON.stringify({model:name,stream:true})});
  if(!r.ok)throw Error('Ollama 응답 '+r.status);
  let buf='',last=-1,ok=false;
  for await(const chunk of r.body){
    buf+=Buffer.from(chunk).toString('utf8');let i;
    while((i=buf.indexOf('\n'))>=0){
      const line=buf.slice(0,i);buf=buf.slice(i+1);
      let j;try{j=JSON.parse(line);}catch{continue;}
      if(j.error)throw Error(j.error);
      if(j.total&&j.completed){const pct=Math.floor(j.completed/j.total*100);if(pct!==last&&pct%5===0){last=pct;progress('모델 내려받는 중 · '+name+' '+pct+'%');}}
      if(j.status==='success')ok=true;
    }
  }
  return ok;
}
