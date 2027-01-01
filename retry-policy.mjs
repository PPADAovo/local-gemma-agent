// 외부 AI 호출이 실패했을 때 '같은 AI에 다시 물어볼지'를 가르는 목록 (2026-12-10, local-first-runtime.mjs에서 옮김).
// 여기 걸리는 오류는 다시 물어도 소용없다고 보고 바로 멈춥니다. 걸리지 않으면 3초·8초 쉬고 두 번 더 묻습니다.
// 이 파일은 자가 수정(제미나이)이 고칠 수 있습니다. 로컬 모델로 넘기는지는 여기서 정하지 않습니다(그건 보호 파일 local-first-runtime.mjs).
// 2026-12-10: 'JSON을 찾지 못'은 뺐습니다. 모델이 한 번 설명문으로 답한 것은 다시 물으면 대개 풀립니다(이 낱말 때문에 작업이 바로 멈췄음).
// 안쪽에서 형식 다시 받기까지 실패한 경우만 EXTERNAL_FORMAT·'형식 다시 받기도 실패'로 멈춥니다.
export const NON_RETRYABLE=/permission[_ ]denied|permission_error|초 뒤 재시도|초 안에 답 없음|서비스 일시 장애|CLOUD_COOLDOWN|NO_CLOUD_KEY|OUTPUT_TRUNCATED|VISION_UNSUPPORTED|EXTERNAL_TOOL_REQUEST|EXTERNAL_FORMAT|AUTH_REQUIRED|MODEL_UNAVAILABLE|설치돼 있지 않|알 수 없는 도구를 선택|로그인|인증|API 키|키가 없|키가 맞지 않|권한 없음|크레딧 부족|모델 없음|형식 다시 받기도 실패|응답 형식이 올바르지 않습니다|도구 입력 오류|\b401\b|\b403\b|unauthori[sz]ed|forbidden|quota|한도|사용량을 모두|rate.?limit 초과/i;
