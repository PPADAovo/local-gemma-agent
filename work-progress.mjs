const labels={
  find_free_tool:'무료 도구 찾기',generate_image:'외부 이미지 생성',lookup_word:'외부 사전 조회',
  final_reply:'최종 답변',
  discover_tools:'사용 가능한 도구 조회',project_check:'프로젝트 검사',media_convert:'미디어 변환',list:'폴더 목록',find_file:'파일 검색',read:'파일 읽기',write:'파일 저장',edit:'파일 편집',
  delete:'파일 삭제',rename:'파일 이름 변경',restore:'파일 복구',terminal:'터미널',run:'터미널',run_js:'자바스크립트 실행',check_js:'문법 검사',calc:'계산',open_file:'파일 열기',
  inspect_screen:'화면 읽기',capture:'화면 캡처',windows:'창 목록',focus:'창 전환',look:'화면 확인',click:'마우스 클릭',
  double_click:'마우스 더블클릭',right_click:'마우스 오른쪽 클릭',scroll:'스크롤',type:'키보드 입력',key:'키 입력',drag:'마우스 드래그',open_app:'앱 실행',close_windows:'창 닫기',
  open_url:'웹페이지 열기',open_page:'웹페이지 열기',show_page:'웹페이지 열기',browser_open:'웹페이지 열기',browser_read:'웹페이지 읽기',browser_click:'웹페이지 클릭',browser_preview:'웹페이지 미리보기',
  browser_key:'웹페이지 키 입력',browser_type:'웹페이지 글자 입력',browser_scroll:'웹페이지 스크롤',browser_back:'뒤로 가기',browser_media:'미디어 제어',browser_wait_for:'웹페이지 조건 대기',
  browser_capture:'웹페이지 캡처',web_search:'웹 검색',web_read:'웹 문서 읽기',skill:'스킬 설명서',plugin_search:'서비스 도구 검색',plugin_call:'서비스 도구',
  photo_search:'사진 검색',photo_save:'사진 저장',photo_view:'사진 확인',photo_background:'배경 편집',photo_cutout:'사진 누끼',
  make_ppt:'발표 자료 생성',make_xlsx:'스프레드시트 생성',analyze_table:'표 계산',organize_folder:'폴더 정리',open_image:'이미지 열기',rename_chat:'채팅 이름 변경',canvas:'캔버스 생성',
  schedule_add:'예약 추가',schedule_list:'예약 목록 조회',schedule_remove:'예약 삭제',record_screen:'화면 녹화',unlock_app:'앱 잠금 해제',
  app_script:'앱 스크립트',blender_python:'Blender 스크립트',installed_apps:'설치된 앱 조회',cloud_review:'외부 검토',deploy_site:'사이트 게시',
  ask_gemini:'Gemini 질의',gemini_code:'Gemini 코드 작업',plugin_list:'연결 서비스 조회',service_search:'서비스 기능 검색',service_call:'서비스 요청',service_repeat:'서비스 반복 작업',
  remember:'기억 저장',recall:'기억 조회',note:'메모 저장',save_app_note:'앱 작업 메모 저장',profile:'프로필 저장',wait:'대기',wait_for:'화면 조건 대기',
  delegate:'하위 작업 요청',review_result:'실행 결과 재검토',user_action:'사용자 확인',plan:'계획 작성',check:'계획 상태 표시',step_done:'단계 상태 표시',
  ui_steps:'화면 조작',do_sequence:'연속 화면 조작',enable_tools:'도구 불러오기',read_tool_result:'도구 결과 읽기',reply:'답변 작성'
};
export function toolLabel(tool){return Object.hasOwn(labels,tool)?labels[tool]:'기타 도구';}
const operational=tool=>tool && !['reply','plan','check','wait','review_result'].includes(tool);
const observationTools=new Set(['read','list','find_file','look','inspect_screen','windows','calc','web_read','web_search','browser_read','browser_wait_for','wait_for','recall','skill','read_tool_result','discover_tools','installed_apps','photo_view','photo_search','plugin_list','plugin_search','service_search','schedule_list','check_js','lookup_word']);
function observesOnly(event){
  if(observationTools.has(event.tool))return true;
  return ['plugin_call','service_call'].includes(event.tool)&&/\.(?:batch_)?(?:get|read|search|list|find|lookup|fetch|query)(?:_|$)/i.test(event.path||event.name||'');
}
const inspectionStage=/(?:확인|검토|조회|읽기|검색|점검)(?:하기|한다)?[. ]*$/;
// 시작 전에 "무엇을, 어떤 순서로, 무엇으로" 할지 사람 말투로 먼저 밝힙니다. 이후 단계 표시·계획 대조는 이 단계 목록을 기준으로 합니다.
export function announceWork(progress,tools,steps,{nickname='',goal='',criteria=[]}={}){
  const methods=[...new Set(tools.filter(operational))];
  const stages=steps.map(x=>String(x).trim()).filter(Boolean);
  if(!stages.length)return null;
  const method=methods.map(toolLabel).join('·');
  const who=String(nickname||'').trim();
  const aim=String(goal||'').trim()||stages[0];
  const list=rows=>rows.map((v,i)=>(i+1)+'. '+String(v).replace(/\s+/g,' ').trim());
  const checks=Array.isArray(criteria)?criteria.filter(Boolean):[];
  progress(['작업 계획 · '+(who?who+'씨, ':'')+aim,
    '사용 도구 · '+(method||'필요한 단계에서 확인'),
    '실행 순서',...list(stages),
    '완료 기준',...(checks.length?list(checks):['각 단계의 실제 결과를 요청과 대조합니다.'])
  ].join('\n'));
  return {methods,stages};
}
export function auditWork(progress,announced,events,complete,verification,stageChecks=[]){
  if(!announced)return;
  const success=e=>e?.ok===true&&e.success!==false&&!e.failed&&!e.error&&operational(e.tool);
  const succeeded=[...new Set(events.filter(success).map(e=>e.tool))];
  const failed=events.filter(e=>operational(e.tool)&&!success(e));
  const unused=announced.methods.filter(t=>!succeeded.includes(t));
  const extra=succeeded.filter(t=>!announced.methods.includes(t));
  // A plan, the model's reply, and the number of criteria do not prove execution.
  const parts=['실행 확인: '+(succeeded.map(toolLabel).join(' · ')||'없음')];
  if(failed.length)parts.push('실패 또는 미확인 '+failed.length+'건: '+[...new Set(failed.map(e=>toolLabel(e.tool)))].join('·'));
  if(!complete||verification?.gap)parts.push('전체 완료 미확인');
  if(unused.length)parts.push('계획 중 실행 미확인: '+unused.map(toolLabel).join('·'));
  if(extra.length && announced.methods.length)parts.push('계획 외 사용: '+extra.map(toolLabel).join('·'));
  const stages=announced.stages.map((stage,i)=>{
    const check=stageChecks?.[i];
    const event=Number.isInteger(check?.id)&&check.id>0?events[check.id-1]:null;
    const quote=typeof check?.quote==='string'?check.quote.trim():'';
    const matched=success(event)&&(event.id==null||event.id===check.id)&&event.tool===check.tool&&check.stage===stage&&quote&&
      [event.observation,event.desktopProof].some(result=>typeof result==='string'&&result.includes(quote));
    const prefix=(i+1)+'. '+stage+' — ';
    if(!matched)return prefix+'실행 근거 미확인';
    // A matching quote identifies an operation. It cannot certify a planned state change.
    const kind=observesOnly(event)&&inspectionStage.test(stage)?'확인':'관련 기록';
    return prefix+kind+' #'+check.id+' '+toolLabel(event.tool);
  });
  progress('계획 대조 · '+parts.join(' / ')+'\n'+stages.join('\n'));
}

export function requestedPlanApproval(input){
  const text=String(input).normalize('NFKC');
  return /(?:계획|절차|plan)[^.!?\n]{0,28}(?:승인|허락|approval)[^.!?\n]{0,24}(?:기다|받[고은아기]|전에는|후에|until|before)|(?:내가|제가)\s*(?:계획을?\s*)?(?:승인|허락)(?:하면|할 때까지)/i.test(text) &&
    !/(?:계획|절차)[^.!?\n]{0,20}(?:승인|허락)\s*(?:없이|필요 없|받지 마)/i.test(text);
}
export function planNotice(step){
  // Only classify a presentation/approval of the plan itself, not operational approvals or implementation work.
  const text=String(step).trim();
  return text.length<160 && /(?:계획|진행 절차|작업 절차|execution plan|work plan)/i.test(text) &&
    /(?:사용자|보고|안내|설명|알리|알림|제시|전달|승인|허락|approval|present|announce)/i.test(text) &&
    !/(?:파일에|파일로|\.md|\.txt|구현|설치|저장|다운로드|로그인|발송|테스트 실행|배포)/i.test(text);
}
