// 새로 만들어 달라는 작업에서 사용자가 쓰던 작업 파일을 고치지 못하게 막습니다. (초안: 제미나이, 검토·수정: Claude)
// 2026-12-24 회의실 098: 새 영상을 만들어 달라고 했는데 프리미어 최근 목록에서 기존 프로젝트를 열고 그 안에 시퀀스를 만들려 했습니다.
const WORK='prproj|aepx?|ps[db]|ai|indd|idml|veg|drp|xls[xm]?|pptx?|docx?|hwpx?|blend|c4d|flp|als|rpp|clip|capcut';
const WORK_FILE=new RegExp('\\.(?:'+WORK+')$','i');
const TITLE_PATH=new RegExp('([A-Za-z]:\\\\[^*?"<>|\\r\\n]+?\\.(?:'+WORK+'))(?![A-Za-z0-9])','i');
// 창 제목에는 폴더가 한글로 나와도 실제 이름은 영어일 때가 많습니다.
const REAL={'사용자':'Users','문서':'Documents','내 문서':'Documents','동영상':'Videos','비디오':'Videos','바탕 화면':'Desktop','사진':'Pictures','음악':'Music','다운로드':'Downloads'};
const START_WINDOW=240000;
const base=file=>String(file||'').split(/[\\/]/).at(-1);
const flat=text=>String(text||'').toLowerCase().replace(/\s+/g,'');

function places(file){
  let list=[''];
  for(const [i,part] of file.split('\\').entries()){
    const names=REAL[part]?[part,REAL[part]]:[part];
    list=list.flatMap(head=>names.map(name=>i?head+'\\'+name:name)).slice(0,64);
  }
  // OneDrive로 옮긴 바탕 화면·문서·사진 폴더
  return [...list,...list.map(p=>p.replace(/^([A-Za-z]:\\(?:Users|사용자)\\[^\\]+)\\/i,'$1\\OneDrive\\')).filter(p=>!list.includes(p))];
}
// 못 찾은 파일은 기존 것으로 봅니다. 새로 만든 프로젝트는 만드는 즉시 파일이 생기므로 여기서 찾아집니다.
function older(file,since,stat){
  for(const place of places(file)){
    const info=stat(place);
    if(info)return Number(info.birthtimeMs||info.mtimeMs)<since;
  }
  return true;
}
const named=(input,file)=>{const name=flat(base(file).replace(/\.[^.]+$/,''));return name.length>1&&flat(input).includes(name);};
const creates=text=>/새\s*(?:프로젝트|문서|통합\s*문서|파일|프레젠테이션|컴포지션)|new\s*(?:project|document|file|workbook|presentation)/i.test(String(text||''));
const menu=text=>/^\s*(?:E\d+\s*)?(?:파일|file|새로\s*만들기|new)\s*(?:\([A-Z]\))?\s*$/i.test(String(text||''));
const createKey=keys=>/^ctrl\+(?:alt|shift)\+n$/.test(flat(keys));
const saves=keys=>/^ctrl\+(?:shift\+|alt\+)*s$/.test(flat(keys));
const words=step=>[step?.name,step?.text,step?.elementName].filter(x=>typeof x==='string'&&x.trim());
// 메뉴를 한 줄로 적은 "파일 > 새로 만들기 > 프로젝트"도 새로 만드는 동작입니다. 시퀀스처럼 기존 프로젝트 안에 넣는 것은 아닙니다.
const makes=text=>creates(text)||/(?:새로\s*만들기|new)\s*[>→]\s*(?:프로젝트|문서|project|document)/i.test(text);

export function keptDocumentBlock({action,windows=[],handle='',since,input='',stat=()=>null,now=Date.now(),state={}}){
  if(!action||!Number.isFinite(since))return '';
  const tool=action.tool;
  if(tool==='open_file'){
    const file=String(action.path||action.text||'').trim().replace(/^["']|["']$/g,'').replaceAll('/','\\');
    return WORK_FILE.test(file)&&/^[A-Za-z]:\\/.test(file)&&!named(input,file)&&older(file,since,stat)?
      '새로 만들어 달라는 작업이라 사용자가 쓰던 파일("'+base(file)+'")은 열지 않습니다. 프로그램에서 새 프로젝트(새 문서)를 만들어 하세요.':'';
  }
  const target=windows.find(w=>String(w.handle)===String(handle));
  if(!target)return '';
  // 대화상자가 떠 있어도 그 프로그램이 무엇을 열어 두었는지 봅니다.
  const near=[target,...windows.filter(w=>w!==target&&w.pid&&w.pid===target.pid)];
  const open=near.map(w=>String(w.title||'').match(TITLE_PATH)?.[1]).filter(Boolean);
  if(!open.length)return '';
  const kept=open.find(file=>!named(input,file)&&older(file,since,stat));
  if(!kept||open.some(file=>file!==kept&&!older(file,since,stat)))return '';
  const steps=tool==='ui_steps'?(Array.isArray(action.steps)?action.steps:[]):[{do:tool==='key'?'key':tool,name:action.elementName,text:action.text}];
  const isKey=step=>/^(?:key|keys|hotkey)$/i.test(String(step?.do||''));
  const keys=steps.filter(isKey).map(step=>String(step.text||step.name||step.keys||''));
  const others=steps.filter(step=>!isKey(step));
  const starts=keys.some(createKey)||others.some(step=>words(step).some(makes));
  const only=keys.every(k=>createKey(k)||/^esc(?:ape)?$/.test(flat(k)))&&others.every(step=>words(step).length>0&&words(step).every(x=>makes(x)||menu(x)));
  if(steps.length&&only){if(starts)state.startedAt=now;return '';}
  const name='"'+base(kept)+'"';
  const stop='지금 사용자가 쓰던 작업 파일 '+name+'이(가) 열려 있어 조작하지 않았습니다. 이 파일은 고치거나 저장하면 안 됩니다. ';
  // "새 프로젝트"를 누른 뒤에는 이름을 넣고 확인을 눌러야 합니다. 그동안에도 기존 파일에 저장하거나 시퀀스를 넣는 키는 막습니다.
  if(state.startedAt&&now-state.startedAt<=START_WINDOW&&!keys.some(k=>saves(k)||flat(k)==='ctrl+n')&&
     !others.some(step=>!/^type$/i.test(String(step?.do||''))&&words(step).some(x=>/^(?:E\d+\s*)?(?:저장|모두\s*저장|save(?:\s*all)?)\s*(?:\([A-Z]\))?$/i.test(x.trim())||/시퀀스|sequence/i.test(x))))return '';
  return stop+'먼저 새 프로젝트(새 문서)를 만드세요. 프리미어는 key ctrl+alt+n, 다른 프로그램은 새 문서 메뉴입니다. 새 것이 앞에 열린 뒤에 이어서 하세요.';
}
