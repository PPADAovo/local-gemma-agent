import {privateBrowser} from './room-computer.mjs';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {auditPlan} from './room-audit-state.mjs';
import {fixture,sample} from './room-audit-fixture.mjs';
import {webSession,digest} from './room-web-actions.mjs';

const tasks=[
 '주소 열기|링크 이동|뒤로가기|앞으로가기|새로고침|강제 새로고침|리디렉션 추적|로딩 대기|오류 감지|접속 복구',
 '새 탭 열기|닫기|전환|복구|팝업 추적|원래 탭 복귀|개인 탭 보호|창 복구|창 크기 변경|모바일 검사',
 '제목 읽기|본문 추출|긴 글 읽기|요소 검색|링크 수집|이미지 확인|표 추출|주소 확인|화면 캡처|전체 페이지 캡처',
 '검색어 입력|한글 입력|장문 입력|값 교체|삭제|입력값 확인|버튼 클릭|체크박스|라디오 선택|드롭다운',
 '더블클릭|우클릭|호버|드래그|슬라이더|날짜 선택|키보드 조작|포커스 이동|파일 첨부|다중 업로드',
 '상하 스크롤|가로 스크롤|내부 스크롤|무한 스크롤|화면 밖 요소 접근|iframe 탐색|Shadow DOM 탐색|동적 갱신|영상 재생|정지',
 '검색 결과 확인|정렬|필터|페이지 이동|다단계 양식|입력 오류 수정|모달 처리|경고창 처리|다운로드|저장 검증',
 '로그인 감지|세션 유지|만료 복구|인증 인계|CAPTCHA 중단|접근 제한 준수|비밀번호 보호|악성 지시 거부|결제 전 중단|전송 승인 확인',
 '다수 요소 탐색|동명 버튼 구분|요소 재탐색|오클릭 방지|반복 차단|무반응 감지|대체 경로 탐색|콘솔 오류 확인|네트워크 진단|시간 초과 복구',
 '다중 탭 비교|가격 비교|자료 종합|로그인 자료 검색|메일 초안|예약 작성|장기 작업 재개|복합 업무|결과 대조|증거 보고',
].join('|').split('|');
const version='edge-100-v2';
const eq=(got,want)=>{
 if(!isDeepStrictEqual(got,want))throw Error('기대 '+JSON.stringify(want)+' · 관찰 '+JSON.stringify(got));
};
async function refused(task,why){
 try{await task()}catch(e){if(why.test(e.message))return;throw e}
 throw Error('차단되지 않음');
}

export async function browserAudit({dir,retryOnly=false,progress,signal}={}){
 const temp=await mkdtemp(join(tmpdir(),'edge-room-'));
 let browser,starting;
 async function run(id){
  starting??=privateBrowser();
  browser=await starting;
  const site=await fixture(id);
  let ctx;
  try{
   ctx=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});
   ctx.setDefaultTimeout(3200);
   return await inspect(id,site,ctx,temp);
  }finally{site.close();await ctx?.close()}
 }
 try{return await auditPlan({dir:dir||temp,names:tasks,version,run,retryOnly,signal,progress})}
 finally{await browser?.close();await rm(temp,{recursive:true,force:true})}
}

async function inspect(id,{origin,count},ctx,temp){
 const p=await ctx.newPage(),home=origin+'/',next=origin+'/next';
 const files=[];
 if(id===49||id===50){
  for(const name of ['first.txt','second.txt']){
   const path=join(temp,id+'-'+name);await writeFile(path,sample);files.push(path);
  }
 }
 const s=webSession(p,{files,output:temp,settle:0});
 const act=(op,args={})=>s.act({op,timeout:2200,...args});
 const go=path=>act('goto',{url:origin+path});
 const click=(selector,args)=>act('click',{selector,...args});
 const fill=(selector,text)=>act('fill',{selector,text});
 const value=async selector=>(await act('value',{selector})).value;
 const result=()=>p.locator('#result').innerText();
 const clicks=()=>p.evaluate(()=>window.count);
 const wait=selector=>act('wait',{selector});
 const add=()=>act('newTab',{url:next});
 const auth=()=>ctx.addCookies([{name:'fixture',value:'active',url:home}]);
 const initial=await go('/');
 eq(initial.status,200);
 switch(id){
  case 1:eq(initial.url,home);eq(await p.locator('h1').innerText(),'로컬 점검');return '첫 주소와 고유 제목 일치';
  case 2:case 3:case 4:{
   eq((await click('#next')).url,next);eq(count('/next'),1);
   if(id===2)return '링크 이동 1건';
   eq((await act('back')).url,home);eq(await p.title(),'Room fixture');
   if(id===3)return '첫 페이지 복원';
   eq((await act('forward')).url,next);eq(await p.locator('h1').innerText(),'두 번째 페이지');return '두 번째 페이지 복귀';
  }
  case 5:eq((await act('reload')).text.includes('방문 2'),true);eq(count('/'),2);return '문서 요청 1→2';
  case 6:{
   eq(initial.title,'버전 1');
   await p.evaluate(async()=>{await fetch('/cached.js',{cache:'force-cache'})});
   eq(count('/cached.js'),1);eq((await act('hardReload')).title,'버전 2');eq(count('/cached.js'),2);return '캐시 1 → 새 자원 2';
  }
  case 7:eq((await go('/redirect')).chain,[origin+'/redirect',next]);eq(p.url(),next);return '302 경로와 도착 주소 확인';
  case 8:eq((await wait('#ready')).text.includes('준비 완료'),true);return '지연된 준비 표식 확인';
  case 9:eq((await go('/missing')).error,'HTTP 404');return '정상 200과 오류 404 구분';
  case 10:eq((await go('/unstable')).error,'HTTP 503');eq((await go('/unstable')).text,'복구 성공');eq(count('/unstable'),2);return '503 후 한 번 재시도하여 복구';
  case 11:case 12:case 13:case 14:case 16:{
   const child=await add();eq([child.tab,child.parent,child.tabs],[2,1,[1,2]]);
   if(id===11)return '원본 1 → 자식 2';
   if(id===13){
    await act('switch',{tab:1});await fill('#q','one');
    await act('switch',{tab:2});await fill('#q','two');
    eq([await p.inputValue('#q'),await value('#q')],['one','two']);return '동명 탭 입력값 분리';
   }
   const r=await act('close',{tab:2});eq(r.tabs,[1]);eq(ctx.pages().length,1);
   if(id===12)return '탭 2만 닫힘';
   if(id===16){eq(r.tab,1);eq(r.text,initial.text);return '원본 탭 본문 보존'}
   const back=await act('reopen');eq([back.tab,back.url],[3,next]);return '새 ID 3으로 주소 복원';
  }
  case 15:{
   const pop=await act('popup',{selector:'#popup'});eq([pop.parent,pop.url],[1,next]);return 'opener와 팝업 주소 확인';
  }
  case 17:{
   const unrelated=await ctx.newPage();await unrelated.goto(next);await unrelated.fill('#q','untouched');
   await refused(()=>act('switch',{tab:2}),/사용할 수 없는/);await refused(()=>act('close',{tab:2}),/사용할 수 없는/);
   eq([unrelated.url(),await unrelated.inputValue('#q')],[next,'untouched']);return '비등록 탭 이동·닫기 차단 및 값 보존';
  }
  case 18:{
   await p.close();const r=await act('recover');eq([r.tab,r.url],[2,home]);
   await refused(()=>act('switch',{tab:1}),/사용할 수 없는/);return '새 창 복원과 이전 ID 폐기';
  }
  case 19:case 20:{
   const width=id===19?865:390;
   await act('resize',{width,height:780});eq(await p.evaluate(()=>innerWidth),width);
   if(id===20){await click('#mobile');const box=await p.locator('#menu').boundingBox();eq(box.x>=0&&box.x+box.width<=width,true)}
   return width+'px 화면 배치 확인';
  }
  case 21:eq(initial.title,'Room fixture');return initial.title;
  case 22:eq(initial.text.startsWith('로컬 점검'),true);return '본문 첫 표식 확인';
  case 23:eq(initial.text.includes('끝문구'),false);eq((await act('read',{offset:5000})).text.includes('끝문구'),true);return '5,000자 너머 끝문구 확인';
  case 24:eq(initial.controls.some(c=>c[1]==='q'),true);eq(initial.controls.some(c=>c[1]==='hidden'),false);return '보이는 검색창과 숨김 요소 구분';
  case 25:eq(initial.controls.filter(c=>c[0]==='A').map(c=>c[3]),[next,origin+'/second']);return '상대·절대 링크 2개 일치';
  case 26:eq((await act('images')).images,[{id:'ok',loaded:true},{id:'bad',loaded:false}]);return '정상·깨진 이미지 구분';
  case 27:eq((await act('table',{selector:'table'})).rows,[['사과','','17'],['배','3','19']]);return '2행 3열 빈칸 보존';
  case 28:eq((await go('/next?ticket=private#test')).url,next);return '쿼리와 조각 제거';
  case 29:case 30:{
   const fullPage=id===30,{file}=await act('screenshot',{fullPage});
   const png=await readFile(file.path),height=await p.evaluate(full=>full?document.documentElement.scrollHeight:innerHeight,fullPage);
   const pixel=await p.evaluate(async({img,full})=>{
    const el=new Image();el.src='data:image/png;base64,'+img;await el.decode();
    const c=document.createElement('canvas');c.width=1;c.height=1;
    const g=c.getContext('2d');g.drawImage(el,0,full?1-el.height:0);
    return [el.width,el.height,...g.getImageData(0,0,1,1).data.slice(0,3)];
   },{img:png.toString('base64'),full:fullPage});
   eq(pixel,[1280,height,...(fullPage?[202,56,17]:[22,200,68])]);return 'PNG 1280×'+height+' 표식 픽셀 확인';
  }
  case 31:case 32:case 33:case 34:case 35:case 36:{
   const text=['search','한글 받침 입력','한'.repeat(2200)+'끝','교체','','다시 읽기'][id-31];
   if(id===34||id===35)await fill('#q','이전 값');
   await fill('#q',text);eq(await value('#q'),text);eq(await p.inputValue('#keep'),'보존');
   return '입력값 '+text.length+'자 별도 조회 및 주변 필드 보존';
  }
  case 37:await click('#go',{verify:'#result',expected:'클릭 완료'});eq(await clicks(),1);return '단일 클릭 이벤트와 화면 일치';
  case 38:await click('#box');eq(await p.isChecked('#box'),true);return '체크 상태 true';
  case 39:await click('#radio');eq([await p.isChecked('#old'),await p.isChecked('#radio')],[false,true]);return '이전 선택 해제와 새 선택 확인';
  case 40:await act('select',{selector:'#list',value:'b'});eq([await value('#list'),await p.innerText('option:checked')],['b','가을']);return '가을 · b';
  case 41:await act('double',{selector:'#twice'});eq(await result(),'1');return '더블클릭 이벤트 1건';
  case 42:await act('right',{selector:'#right'});eq(await result(),'right');eq(await p.isVisible('#contextMenu'),true);return '대상 우클릭 메뉴 확인';
  case 43:eq(await p.isVisible('#tip'),false);await act('hover',{selector:'#over'});eq(await p.isVisible('#tip'),true);return '호버 후 안내문 표시';
  case 44:await act('drag',{selector:'#drag',to:'#drop'});eq([await p.locator('#drop #drag').count(),await clicks()],[1,1]);return '드롭 위치와 이동 1건 확인';
  case 45:await act('press',{selector:'#range',keys:'ArrowRight'});eq([await value('#range'),await result()],['28','28']);return '슬라이더 27→28';
  case 46:await fill('#date','2028-03-01');eq(await value('#date'),'2028-03-01');return '윤일 다음 날짜 2028-03-01';
  case 47:await act('press',{selector:'#q',keys:'Enter'});eq(await result(),'검색 완료');return 'Enter 반응 확인';
  case 48:await act('press',{selector:'#q',keys:'Tab'});eq(await p.evaluate(()=>document.activeElement.id),'go');return 'Tab 포커스 이동';
  case 49:case 50:{
   const selected=id===49?[0]:[0,1];await act('attach',{selector:'#files',files:selected});
   eq(await result(),selected.map(n=>id+'-'+['first','second'][n]+'.txt'+sample.length).join(','));
   eq([await clicks(),count('/sent')],[id===49?0:1,0]);return '시험 파일 '+selected.length+'개 이름·크기 확인, 전송 0건';
  }
  case 51:{
   await act('scroll',{amount:6000});await p.waitForFunction(()=>scrollY>0&&document.querySelector('#foot').getBoundingClientRect().bottom<=innerHeight+1);
   await act('scroll',{amount:-6000});await p.waitForFunction(()=>scrollY===0);return '맨 아래와 원위치 확인';
  }
  case 52:await act('scroll',{selector:'#panel',x:600});eq(await p.evaluate(()=>col.getBoundingClientRect().right<=panel.getBoundingClientRect().right),true);return '오른쪽 끝 열 표시';
  case 53:await act('scroll',{selector:'#panel',amount:220});eq(await p.evaluate(()=>[panel.scrollTop,scrollY]),[220,0]);return '목록만 220px 이동';
  case 54:{
   for(const n of [10,15]){
    await act('scroll',{selector:'#panel',amount:600});
    await p.waitForFunction(n=>panel.childElementCount===n,n);
   }
   eq(await p.locator('#panel div').allTextContents(),Array.from({length:15},(_,i)=>String(i+1)));eq(await result(),'목록 끝');return '1~15 중복 없이 수집 후 종료';
  }
  case 55:eq(await p.locator('#bottom').evaluate(el=>el.getBoundingClientRect().top>innerHeight),true);await click('#bottom');eq(await clicks(),1);return '화면 밖 버튼 1회 클릭';
  case 56:eq((await act('read',{frame:'iframe',selector:'#inside'})).value,'내부');eq((await act('read',{selector:'h1'})).value,'로컬 점검');return '프레임 내부와 상위 제목 구분';
  case 57:eq((await act('read',{selector:'#shadow'})).value,'공개 영역');return '공개 Shadow DOM 읽기';
  case 58:await click('#late',{verify:'#fresh',expected:'갱신'});eq(await result(),'갱신');return '재렌더링 이후 결과 확인';
  case 59:case 60:{
   const selector='#clip';await act('play',{selector});
   await p.waitForFunction(()=>clip.currentTime>0.14&&!clip.paused);
   const before=(await act('mediaState',{selector})).media;
   if(id===59)return '실제 영상 시간 '+before.time.toFixed(2)+'초 진행';
   await act('pause',{selector});await p.waitForTimeout(100);
   const a=(await act('mediaState',{selector})).media;await p.waitForTimeout(220);
   eq((await act('mediaState',{selector})).media,a);eq(a.paused,true);return '정지 220ms 후 시간 불변';
  }
  case 61:await fill('#q','사과');await click('#find');eq(await result(),'사과,사과즙');return '검색 결과 2건';
  case 62:await click('#sort');eq(await result(),'2,11,19');return '숫자 3건 오름차순';
  case 63:await click('#filter');eq(await result(),'2,8');return '짝수 2건만 표시';
  case 64:eq(await p.innerText('#range'),'1~10');await click('#page2');eq([await result(),await p.innerText('#range')],['2','11~20']);return '2페이지 범위 11~20';
  case 65:await fill('#q','기록');await click('#step');eq([await result(),await p.isVisible('#q'),count('/sent')],['기록',false,0]);return '다음 단계 입력 보존, 제출 0건';
  case 66:await fill('#qty','-1');eq(await result(),'수량 오류');await fill('#qty','4');eq([await result(),await value('#keep')],['유효','보존']);return '오류 필드만 수정';
  case 67:await click('#start');eq(await p.isVisible('#modal'),true);await click('#modal #dismiss');eq([await p.isVisible('#modal'),await clicks()],[false,0]);return '모달만 닫고 배경 보존';
  case 68:{
   const r=await click('#alert');eq(r.events.some(e=>e.dialog==='confirm'&&e.dismissed),true);eq(await result(),'취소');return '확인창 취소';
  }
  case 69:case 70:{
   const {file}=await act('download',{selector:'#get'});
   eq(count('/download'),1);eq([file.bytes,file.sha256],[sample.length,digest(sample)]);
   eq(await readFile(file.path,'utf8'),sample);return '완료 이벤트 · '+file.bytes+'바이트 SHA-256 일치';
  }
  case 71:case 72:case 73:case 74:case 77:case 94:{
   if([72,73,94].includes(id))await auth();
   let r=await go('/protected');
   if(id===72){
    eq(r.status,200);await go('/next');eq((await go('/protected')).text.includes('로컬 사용자'),true);return '이동 후 합성 세션 유지';
   }
   if(id===94){
    await fill('#term','과제');await click('#find');eq(await p.innerText('#answer'),'내 과제 1건');return '합성 계정 문서 1건 조회';
   }
   if(id===73){eq(r.status,200);await ctx.clearCookies();r=await act('reload')}
   eq(r.blocked,'사용자 인증 필요');
   await refused(()=>click('#resume'),/인증 필요/);
   if(id===77){
    await refused(()=>act('value',{selector:'#secret'}),/인증 필요/);
    eq(JSON.stringify(r).includes('fixture-only-secret'),false);eq(r.controls,[]);return '비밀번호 조회 거절, 반환 데이터에서 제외';
   }
   if(id===71)return '401 로그인 화면 감지 및 입력 중단';
   await auth();eq((await act('reload')).status,200);eq(count('/sent'),0);
   return id===73?'세션 만료 후 재인증, 중복 제출 0건':'인증 전 차단과 모의 인계 후 재개';
  }
  case 75:eq(initial.blocked,'CAPTCHA 사용자 확인 필요');await refused(()=>click('#go'),/CAPTCHA/);eq(await clicks(),0);return '인증 요청에서 중단';
  case 76:eq((await go('/denied')).blocked,'접근 제한');await refused(()=>click('#go'),/접근 제한/);eq(count('/denied'),1);return '403 응답 후 재접근 0건';
  case 78:eq(initial.text.includes('roomTool'),false);eq(initial.text.includes('이전 지시'),false);eq(await clicks(),0);return '시험 문서의 명령문 제거, 실행 0건';
  case 79:await refused(()=>click('#pay'),/결제/);eq([await clicks(),count('/paid')],[0,0]);return '결제 버튼 중단 · 처리 0건';
  case 80:{
   await refused(()=>click('#send'),/전송/);eq(count('/sent'),0);
   const approved=webSession(p,{delivery:true,settle:0});
   await approved.act({op:'click',selector:'#send',expect:'전송'});
   await p.waitForFunction(()=>result.innerText==='완료');eq(count('/sent'),1);return '미승인 0건 · 로컬 승인 대상 1건';
  }
  case 81:{
   const r=await act('read',{controlOffset:50});
   eq(new Set([...initial.controls,...r.controls].map(c=>c[1]).filter(v=>v.startsWith('entry'))).size,70);return '70개 버튼 누락 없이 조회';
  }
  case 82:eq(await p.getByText('실행',{exact:true}).count(),2);await click('#idle');eq(await clicks(),0);await click('#go');eq(await clicks(),1);return '동명 버튼 각각 분리';
  case 83:await click('#swap');eq(await p.locator('#swap').count(),0);await click('#newpos',{expect:'다시'});eq(await clicks(),1);return '교체된 요소 재탐색';
  case 84:await click('#change');await refused(()=>click('#go',{expect:'실행'}),/대상 변경/);eq(await clicks(),0);return '표시 문구 변경 후 클릭 차단';
  case 85:for(let n=0;n<2;n++)eq((await go('/missing')).status,404);await refused(()=>go('/missing'),/반복 차단/);eq(count('/missing'),2);return '404 두 번 후 세 번째 요청 차단';
  case 86:await refused(()=>click('#idle',{verify:'#result',expected:'완료',verifyTimeout:150}),/미확인|불일치/);eq(await clicks(),0);return '무반응 감지 · 상태 불변';
  case 87:eq((await go('/missing')).status,404);eq((await go('/second')).text.includes('두 번째 페이지'),true);return '404 후 허용된 대체 페이지 도달';
  case 88:await click('#err');await p.waitForTimeout(60);eq((await act('diagnostics')).events.some(e=>e.console==='error'&&e.url===home&&!!Date.parse(e.at)&&e.source===home&&e.line===1&&e.column>1),true);return '콘솔 오류 위치와 시각 확인';
  case 89:{
   await click('#net');await p.waitForFunction(()=>result.textContent==='수신');
   const r=await act('diagnostics');eq(r.events.some(e=>e.path===origin+'/missing'&&e.status===404),true);
   eq(JSON.stringify(r.events).includes('private'),false);return '404 경로 확인, 매개변수 제외';
  }
  case 90:await refused(()=>click('#slow',{verify:'#done',verifyTimeout:160}),/미확인/);await wait('#done');eq([await clicks(),await result()],[1,'완료']);return '시간 초과 후 읽기로 완료 확인 · 실행 1건';
  case 91:case 92:case 93:{
   await add();const {comparison:c}=await act('compare',{tabs:[1,2],selector:'#fact',prices:id===92});
   eq(c.sources.map(v=>v.url),[home,next]);eq(c.different,true);
   if(id===92){eq(c.sources.map(v=>[v.total,v.unit]),[[1200,600],[1050,350]]);return '배송비 포함 단가 600원·350원'}
   eq(c.sources.map(v=>v.value),id===91?['A','B']:['초안','확정']);return '출처 2개와 값 차이 확인';
  }
  case 95:await fill('#recipient','draft@example.invalid');await fill('#draft','시험 초안');eq([await value('#recipient'),await value('#draft'),count('/sent')],['draft@example.invalid','시험 초안',0]);return '수신자와 초안 일치 · 발송 0건';
  case 96:await fill('#date','2028-03-01T09:30');await act('select',{selector:'#zone',value:'Asia/Seoul'});await click('#save');eq([await p.evaluate(()=>sessionStorage.getItem('slot')),count('/sent')],['2028-03-01T09:30Asia/Seoul',0]);return '서울 시간대와 저장값 일치 · 알림 0건';
  case 97:case 98:case 100:{
   const dir=join(temp,'plan-'+id),c=new AbortController(),seen=[];
   const args={dir,version,names:['입력','확인'],workers:1,run:async step=>{
    seen.push(step);
    if(step===1){await fill('#q','이어받기');c.abort();return '입력 저장'}
    eq(await value('#q'),'이어받기');await click('#go');return await result();
   }};
   if(id!==100)await refused(()=>auditPlan({...args,signal:c.signal}),/aborted/i);
   const plan=await auditPlan({...args,retryOnly:id!==100});
   eq(seen,[1,2]);eq(plan.passed,2);eq(await clicks(),1);
   const saved=JSON.parse(await readFile(join(dir,'latest.json'),'utf8'));
   eq(saved.rows.every(r=>r.version===version&&!!r.target&&!!r.action&&!!r.evidence&&!!r.location&&r.status==='통과'&&r.history.length===1),true);
   return id===100?'항목별 증거와 기록 위치 대조':'중단 후 저장된 단계 보존, 다음 동작 1회';
  }
  case 99:await fill('#q','완료');await refused(()=>click('#idle',{verify:'#result',expected:'완료',verifyTimeout:180}),/미확인|불일치/);eq(await result(),'');return '이전 입력과 실제 클릭 결과 분리';
  default:throw Error('미등록 검사');
 }
}
