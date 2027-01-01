// 교대 반복 감지 (2026-12-22, 초안: 제미나이, 보완: Claude)
// 오늘 16:41~16:45 프리미어 작업에서 windows → run → windows → run … 을 12번 되풀이했지만,
// "같은 호출 연속"만 보던 장치로는 잡지 못했습니다.
// history 항목: {name, sig, digest}. 화면·파일이 바뀌면 호출하는 쪽에서 history를 비웁니다.
// digest 'blocked': 이미 한 확인이라 실행하지 않고 막은 호출입니다.
const WAITING=/^(?:browser_)?wait_for$/;
export function detectCycle(history,{maxPeriod=3,times=3}={}){
  if(!Array.isArray(history)||maxPeriod<2||times<2)return null;
  const rows=history.filter(x=>x&&typeof x.name==='string'&&!WAITING.test(x.name));
  for(let period=2;period<=maxPeriod;period++){
    const need=period*times;
    if(rows.length<need)continue;
    const tail=rows.slice(-need),base=tail.slice(0,period);
    // 한 도구만 연속으로 부르는 것은 다른 장치가 맡습니다.
    if(new Set(base.map(x=>x.name)).size<2)continue;
    // 도구 순서가 같고, 그중 하나 이상은 입력과 결과까지 매번 똑같아야 맴도는 것으로 봅니다.
    // (명령 글자가 조금씩 다른 run은 이름만 같아도 되지만, 파일을 차례로 읽고 시험하는 정상 조사는 걸리지 않습니다.)
    const sameOrder=tail.every((x,i)=>x.name===base[i%period].name);
    const column=i=>Array.from({length:times},(_,k)=>tail[k*period+i]);
    const observed=i=>column(i).filter(y=>y.digest!=='blocked').map(y=>y.digest);
    // 나머지 도구가 매번 새 결과를 얻고 있으면(정상 조사) 막힌 호출만으로 맴돈다고 보지 않습니다. (AI 회의실의 GPT가 찾은 오탐)
    const fresh=i=>base.some((_,j)=>{if(j===i)return false;const seen=observed(j);return seen.length===times&&new Set(seen).size===times;});
    const stuck=base.some((x,i)=>{
      if(!column(i).every(y=>y.sig===x.sig))return false;
      const seen=observed(i);
      return new Set(seen).size<=1&&(seen.length>=2||!fresh(i));
    });
    if(sameOrder&&stuck)return {period,times,pattern:base.map(x=>x.name)};
  }
  return null;
}
