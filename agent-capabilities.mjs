const SUBJECT = /^(?:이거\s+)?(?:(?:이\s*)?(?:로컬\s*)?(?:에이전트|젬마|PPADA)(?:가|는|를)?|너(?:는|가)?|당신(?:은|이)?)\s*/iu;
const LIST_TOPIC = /^(?:(?:할\s*(?:수|줄)\s*(?:있|아)는|가능한|되는|지원(?:하는|되는))\s*(?:작업|기능|업무|도구|일|거|것|게)(?:들|이)?(?:을|를|의)?(?:\s*(?:목록|리스트)(?:을|를)?)?|기능\s*(?:목록|리스트)(?:을|를)?)(?:\s*만)?/u;
const LIST_END = /^(?:(?:나열|정리)\s*해|알려|보여|말해|읊어)\s*(?:줘(?:요)?|봐|주세요|줄래(?:요)?)?$|^(?:뭐야|뭐임|뭐지|뭐냐|뭔데|뭐예요|뭐\s*있(?:어|냐|음|지)|뭐가\s*있(?:어|나요|지|냐)|어떤\s*게\s*있(?:어|나요))$/u;
const QUESTION = /^(?:(?:어떤|무슨)\s*(?:작업|일|업무)(?:을|를)?|뭘|무엇을|뭐(?:를)?)\s*할\s*(?:수\s*있(?:어(?:요)?|냐|니|지|음|나요|습니까)|줄\s*알(?:아(?:요)?|지|냐|아\?))$/u;

function asksForList(input) {
  const text = String(input).trim().replace(/^(?:근데|그럼|그래서|혹시)\s*/u, '').replace(/[?!.。！？]+$/u, '').trim()
    .replace(/^(?:지금|현재)\s*/u, '').replace(SUBJECT, '').replace(/^(?:지금|현재)\s*/u, '');
  if (QUESTION.test(text)) return true;
  const topic = LIST_TOPIC.exec(text);
  if (!topic) return false;
  const rest = text.slice(topic[0].length).trim();
  return !rest || LIST_END.test(rest);
}

const GROUPS = [
  {id: 'files', title: '파일과 코드', items: [
    ['폴더 목록 보기', 'list'], ['파일 찾기', 'find_file'], ['파일 읽기', 'read'],
    ['파일 작성', 'write'], ['파일 수정', 'edit'], ['이름 변경', 'rename'], ['삭제', 'delete'],
    ['변경 복구', 'restore'], ['PowerShell 명령 실행', 'run'], ['JavaScript 구문 검사', 'project_check'],
  ]},
  {id: 'desktop', title: 'Windows 앱', items: [
    ['설치 앱 찾기', 'installed_apps'], ['열린 창 조회', 'windows'], ['앱 열기', 'open_app'],
    ['창 전환', 'focus'], ['화면 캡처', 'look'], ['화면 클릭', 'look', 'click'], ['글자 입력', 'look', 'type'],
    ['단축키 사용', 'key'], ['메뉴·버튼 일괄 조작', 'ui_steps'], ['화면 변화 대기', 'wait_for'],
    ['화면 녹화', 'record_screen'], ['전용 앱 스크립트 실행(지원 앱 설치 필요)', 'app_script'],
  ]},
  {id: 'web', title: '웹 조사', items: [
    ['웹 검색', 'web_search'], ['웹 문서 읽기', 'web_read'],
    ['구독 AI 교차 검토(계정 연결 필요)', 'cloud_review'],
  ]},
  {id: 'browser', title: '작업 브라우저(작업 탭 연결 필요)', items: [
    ['페이지 열기', 'browser_open'], ['본문 읽기', 'browser_read'], ['버튼 클릭', 'browser_click'],
    ['입력', 'browser_type'], ['조건 대기', 'browser_wait_for', 'browser_read'], ['영상 재생 제어', 'browser_media'],
  ]},
  {id: 'office', title: '문서와 계산', items: [
    ['정밀 계산', 'calc'], ['엑셀 만들기', 'make_xlsx'], ['PPT 만들기', 'make_ppt'],
    ['HTML 대시보드와 차트 만들기', 'canvas'],
  ]},
  {id: 'service', title: '연결 서비스', items: [
    ['도구와 연결 상태 조회', 'plugin_list'], ['서비스 도구 찾기', 'service_search'],
    ['Gmail·캘린더·Notion 등 서비스 사용(계정 연결 필요)', 'service_call'],
    ['검색 결과 일괄 처리(계정 연결 필요)', 'service_repeat', 'service_call'],
  ]},
  {id: 'organize', title: '예약과 작업 관리', items: [
    ['알람 등록', 'schedule_add'], ['예약 목록 보기', 'schedule_list'], ['예약 취소', 'schedule_remove'],
    ['작업 계획과 단계별 진행 기록', 'plan', 'step_done'], ['스킬 열람', 'skill'], ['채팅 제목 변경', 'rename_chat'],
  ]},
];

export function capabilityReply(input, {settings, policy, toolGroups, extraTools}) {
  if (!asksForList(input)) return '';

  const registered = new Set(Object.values(toolGroups).flat().map(spec => spec.function.name));
  const extra = new Set(extraTools);
  const available = name => policy.allows(name) &&
    (name !== 'app_script' || !Array.isArray(settings.scriptApps) || settings.scriptApps.length > 0) &&
    (registered.has(name) ||
    (extra.has(name) && registered.has('extra_tool') && policy.allows('extra_tool')));

  const webOff = settings.webEnabled === false || settings.webMode === 'off';
  const computerOff = settings.computerUse === false;
  const browserOff = webOff || computerOff || settings.disabledApps?.includes('chrome');
  const servicesOff = webOff || settings.pluginsDisabled;
  const lines = [];
  for (const {id, title, items} of GROUPS) {
    if ((id === 'web' && webOff) || (id === 'desktop' && computerOff) ||
        (id === 'browser' && browserOff) || (id === 'service' && servicesOff)) continue;
    const entries = items.filter(([, ...tools]) => tools.every(available)).map(([label]) => label);
    if (entries.length) lines.push(`- **${title}** · ${entries.join(', ')}`);
  }
  const restrictions = [
    settings.readOnly && '읽기 전용', webOff && '웹 사용 꺼짐', computerOff && '컴퓨터 사용 꺼짐',
    settings.pluginsDisabled && '연결 서비스 꺼짐',
    Array.isArray(settings.toolAllow) && settings.toolAllow.length > 0 && '프로필 도구 허용 목록 적용',
  ].filter(Boolean);
  return ['**현재 설정에서 가능한 작업**',
    lines.length ? lines.join('\n') : '현재 설정에서 목록에 표시할 수 있는 작업이 없습니다.',
    restrictions.length ? '현재 제한 · ' + restrictions.join(', ') : '',
    lines.length ? '실제 실행에는 작업에 따라 추가 확인이나 승인이 필요할 수 있습니다.' : '',
  ].filter(Boolean).join('\n\n');
}
