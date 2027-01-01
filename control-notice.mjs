// 앱 화면에 "지금 AI가 무엇을 조작하는지" 알리는 신호(stderr 한 줄)를 보냅니다.
// 2026-12-09: 조작 종류를 나눕니다.
//  - 'computer': 진짜 마우스·키보드를 움직임(클릭·입력·키·스크롤·드래그) → 화면 전체 표시 + 검은 커서
//  - 'window'  : 특정 창만 앞으로 가져오거나 다룸(창 전환·창 확인·앱 열기) → 그 창 테두리만 표시
//  - 화면만 읽는 동작(뒤에서 보기)은 이 함수를 쓰지 않습니다 → 표시 없음
// 신호: "@control computer" / "@control window <창핸들>" / "@control idle"
let computer = 0, windowCount = 0, lastHandle = '0', sent = 'idle';
function emit() {
  const state = computer > 0 ? 'computer' : windowCount > 0 ? 'window ' + lastHandle : 'idle';
  if (state === sent) return;
  sent = state;
  process.stderr.write('@control ' + state + '\n');
}
export async function withControlNotice(operation, kind = 'computer', handle = '') {
  const isComputer = kind !== 'window';
  if (isComputer) computer++;
  else {
    windowCount++;
    // 핸들이 없으면(앱 열기 등) 이전 창의 핸들을 다시 쓰지 않습니다(제미나이 2차 검토 반영).
    lastHandle = handle && /^\d+$/.test(String(handle)) ? String(handle) : '0';
  }
  emit();
  try {
    return await operation();
  } finally {
    if (isComputer) computer--;
    else if (--windowCount <= 0) { windowCount = 0; lastHandle = '0'; }
    emit();
  }
}
