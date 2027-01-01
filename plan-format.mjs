const clean=value=>typeof value==='string'?value.replace(/\s+/g,' ').trim():'';

export function normalizeBrief(brief){
  if(!brief||typeof brief!=='object'||Array.isArray(brief))return null;
  const items=Array.isArray(brief.items)?brief.items.map(clean).filter(Boolean):[];
  const steps=Array.isArray(brief.steps)?brief.steps.map(step=>({
    do:clean(step?.do),how:clean(step?.how),check:clean(step?.check)
  })).filter(step=>step.do):[];
  // wanted: 작업 전에 풀어 쓴 "사용자가 원하는 작업". 줄바꿈은 살리고 길이만 줄입니다.
  const wanted=typeof brief.wanted==='string'?brief.wanted.split(/\r?\n/).map(clean).filter(Boolean).join('\n').slice(0,900):'';
  return {...brief,...(wanted?{wanted}:{wanted:undefined}),items,steps,changes:typeof brief.changes==='boolean'?brief.changes:undefined};
}

// 요약 한 문장(gist)과 눌러서 펼치는 상세(detail)로 나눕니다. "a.txt 파일", "1.5배"처럼 문장 가운데 있는 점에서는 나누지 않습니다.
export function wishParts(text){
  const rows=String(text||'').replace(/^\s*이렇게\s*이해했습니다[.:]?\s*/,'').split(/\r?\n/)
    .flatMap(row=>row.replace(/^\s*(?:[-*•·]|\d+[.)])\s+/,'').replace(/\*\*/g,'').split(/(?<=[가-힣)"'”’][.!?])\s+/)).map(clean).filter(Boolean);
  return {gist:rows[0]||'',detail:rows.slice(1).map(row=>'· '+row).join('\n')};
}

export function planLines(brief){
  const {items=[],steps=[],goal,target,recovery,result}=normalizeBrief(brief)??{};
  const lines=['작업 계획','목표 · '+(clean(goal)||items[0]||'요청 내용 확인'),
    '대상 · '+(clean(target)||'확인 필요')];
  if(items.length)lines.push('요청 조건',...items.map((v,i)=>'  '+(i+1)+') '+v));
  lines.push('실행 순서');
  for(const [i,s] of steps.entries()){
    lines.push((i+1)+'. '+s.do,
      '    방법 · '+(s.how||'확인 필요'),
      '    완료 기준 · '+(s.check||'확인 필요'));
  }
  if(!steps.length)lines.push('  세부 단계 확인 필요');
  lines.push('오류 대응 · '+(clean(recovery)||'실패한 단계와 원인을 확인하고 재시도 전 중복 실행 여부를 점검합니다.'),
    '결과물 · '+(clean(result)||'요청 항목별 처리 결과'));
  return lines.join('\n');
}
