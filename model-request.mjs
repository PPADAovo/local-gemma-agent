// 로컬 모델(Ollama) 요청을 오래 기다릴 수 있게 보내는 fetch (2026-12-13).
// Node의 기본 fetch는 응답이 시작되기까지 5분(300초)을 넘기면, 따로 준 제한 시간과 상관없이 "fetch failed"(TypeError)로 끊습니다.
// 화면 사진이 붙어 요청이 커지면 로컬 모델이 답을 시작하는 데 5분을 넘길 수 있어, 제한 시간(예: 311초·420초)이 남았는데도
// 작업이 "fetch failed"로 중단됐습니다(06:22:56 시작 → 06:28:02 실패, 305초).
// 여기서는 그 5분 제한만 없앤 연결로 보냅니다. 기다리는 한도는 호출한 쪽이 넘긴 signal(제한 시간·중지)이 정합니다.
// fetch를 그대로 쓰므로 응답·오류 모양이 같고, 시험에서 fetch를 바꿔 끼우는 방식도 그대로 통합니다.
let patient;
function patientDispatcher(){
  if(patient)return patient;
  try{
    // Node에 들어 있는 fetch 엔진(undici)의 기본 연결 관리자와 같은 종류를, 기다림 제한 없이 하나 더 만듭니다.
    const base=globalThis[Symbol.for('undici.globalDispatcher.1')];
    if(base&&typeof base.constructor==='function')patient=new base.constructor({headersTimeout:0,bodyTimeout:0});
  }catch{patient=null;}
  return patient||null;
}
function ready(){
  let dispatcher=patientDispatcher();
  if(!dispatcher){
    // fetch 엔진은 처음 쓸 때 준비됩니다. 아직 준비 전이면 한 번 깨운 뒤 다시 찾습니다.
    try{Promise.resolve(fetch('data:,')).catch(()=>{});}catch{}
    dispatcher=patientDispatcher();
  }
  return dispatcher;
}
export function patientFetch(url,options={}){
  const dispatcher=ready();
  return fetch(url,dispatcher?{...options,dispatcher}:options);
}
// 이 Node에서 5분 제한을 풀 수 있는지. false면 예전처럼 5분에 끊기므로, 부르는 쪽이 작업 기록에 남깁니다(Node가 바뀌어 조용히 되돌아가는 것을 놓치지 않게, 제미나이 검수).
export const hasPatientDispatcher=()=>Boolean(ready());
