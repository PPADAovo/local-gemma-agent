// 두뇌 자가시험 (2026-12-23). 로그인된 진짜 두뇌(Gemini·ChatGPT·Claude 구독, 로컬 모델)로 작은 일을 실제로 시켜 보고 결과를 적습니다.
// 켜는 법: 작업로그\두뇌시험-요청.txt 를 만들면 1분 안에 시작합니다(내용 예: "gemini gpt claude local", 비우면 모두. "대화 파일" 처럼 시험 이름을 더 적으면 그것만).
// 화면 = 빌드된 앱의 화면 코드 확인, 시험 = 두뇌·승인 시험 파일을 이 PC에서 실행(시험:이름 이면 그 파일만), 모델 = 메뉴의 모델 전부에 짧은 질문, 계정 = 기본·추가 계정 전부에 짧은 질문, 연결 = 앱 도구가 붙는지, 예전방식 = 2026-12-23 이전 길과 비교, 직접 = 앱 없이 CLI만 쓸 때와 비교.
// 어려운 = 여러 단계를 이어 가는 시험만, 실사용 = 2026-12-22의 진짜 부탁을 같은 자료로. 줄을 바꿔(또는 / 로 나눠) 적으면 차례로 이어서 합니다.
// 바꿔말 = 같은 명령을 줄임말·오타·반말로 바꿔 시켜도 결과물이 나오는지(2026-12-23). 다른말 = 바꿔말에 없는 다른 일 8가지(내용 더하기, 줄이기, 복사, 폴더, 표 합계, 찾기, 고르기, 바꾸기). 셋째말 = 그 뒤에 새로 지은 10가지.
// 결과: 작업로그\두뇌시험-결과.txt. 화면·마우스·사용자 파일은 건드리지 않고, 임시 폴더에서만 일하며, 시험용 채팅은 끝나면 지웁니다.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const ROOT=fileURLToPath(new URL('./',import.meta.url)),LOGS=path.join(ROOT,'작업로그');
const ASK=path.join(LOGS,'두뇌시험-요청.txt'),RESULT=path.join(LOGS,'두뇌시험-결과.txt');
const BRAINS={gemini:'sub-gemini',gpt:'sub-gpt',claude:'sub-claude',local:'local',로컬우선:'first'},ON_GPU=['local','로컬우선'];

// 왼쪽은 빨강, 오른쪽은 파랑인 그림
export function twoColors(width=160,height=80){
  const crc=data=>{let c=~0;for(const byte of data){c^=byte;for(let i=0;i<8;i++)c=c>>>1^(c&1?0xEDB88320:0);}return ~c>>>0;};
  const chunk=(type,data)=>{const body=Buffer.concat([Buffer.from(type),data]),size=Buffer.alloc(4),sum=Buffer.alloc(4);size.writeUInt32BE(data.length);sum.writeUInt32BE(crc(body));return Buffer.concat([size,body,sum]);};
  const head=Buffer.alloc(13);head.writeUInt32BE(width,0);head.writeUInt32BE(height,4);head.set([8,2,0,0,0],8);
  const row=Buffer.concat([Buffer.from([0]),...Array.from({length:width},(_,x)=>Buffer.from(x<width/2?[220,30,30]:[30,60,220]))]);
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',head),chunk('IDAT',zlib.deflateSync(Buffer.concat(Array(height).fill(row)))),chunk('IEND',Buffer.alloc(0))]);
}
const read=file=>fs.readFile(file,'utf8').catch(()=>'');
// 시험마다: 준비 → 요청 → 확인. 확인은 모델의 말이 아니라 실제로 생긴 결과로 합니다.
export const TESTS={
  대화:{text:'한 문장으로만 답해 주세요. 낮에 하늘이 파랗게 보이는 까닭은 무엇인가요?',
    check:r=>r.answer.length>8&&/[가-힣]/.test(r.answer)&&!r.events.length&&!/결과 파일|확인하지 못/.test(r.answer)},
  파일:{prepare:async dir=>{for(const [name,value] of [['숫자1.txt','사과 17개'],['숫자2.txt','배 25개'],['숫자3.txt','귤 "특대" 41개']])await fs.writeFile(path.join(dir,name),value+'\r\n','utf8');},
    text:'이 작업 폴더의 숫자1.txt, 숫자2.txt, 숫자3.txt에 적힌 개수를 모두 더해서 합계.txt에 숫자만 저장해 주세요.',
    check:async(r,dir)=>(await read(path.join(dir,'합계.txt'))).replace(/^\ufeff/,'').trim()==='83'},
  이어서:{after:'파일',text:'방금 만든 파일 이름과 그 안에 적은 숫자를 알려 주세요.',check:r=>/합계\.txt/.test(r.answer)&&/83/.test(r.answer)},
  코드:{prepare:async dir=>{
      await fs.writeFile(path.join(dir,'won.mjs'),"// 숫자를 1,234원처럼 보여 줍니다.\nexport function won(value){\n  return String(value).replace(/(\\d)(?=(\\d{3})+$)/,'$1,')+'원';\n}\n",'utf8');
      await fs.writeFile(path.join(dir,'won.test.mjs'),"import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {won} from './won.mjs';\ntest('천 단위',()=>{assert.equal(won(1234),'1,234원');assert.equal(won(1234567),'1,234,567원');});\ntest('음수와 소수',()=>{assert.equal(won(-9876543),'-9,876,543원');assert.equal(won(1234.5),'1,234.5원');});\n",'utf8');},
    text:'won.test.mjs 시험이 모두 통과하도록 won.mjs를 고치고, node --test로 직접 돌려 확인해 주세요. 시험 파일은 바꾸지 마세요.',
    check:async(r,dir)=>{
      const before=await read(path.join(dir,'won.test.mjs'));if(!before.includes("won(1234.5),'1,234.5원'"))return false;
      return await new Promise(done=>{const env={...process.env};delete env.NODE_TEST_CONTEXT;const child=spawn(process.execPath,['--test','won.test.mjs'],{cwd:dir,env,windowsHide:true,stdio:'ignore'});child.on('error',()=>done(false));child.on('close',code=>done(code===0));});}},
  그림:{prepare:async dir=>fs.writeFile(path.join(dir,'색.png'),twoColors()),files:dir=>[path.join(dir,'색.png')],
    text:'첨부한 그림의 왼쪽 절반과 오른쪽 절반은 각각 무슨 색인가요?',check:r=>/빨[간강]|적색|붉은/.test(r.answer)&&/파[란랑]|청색|푸른/.test(r.answer)},
  여러파일:{prepare:async dir=>{
      const rows=[['서울','사과',12,1500],['부산','배',7,2300],['서울','배',5,2300],['대전','귤',30,400],['부산','사과',9,1500],['대전','사과',4,1500],['서울','귤',55,400],['부산','귤',21,400]];
      await fs.mkdir(path.join(dir,'전표'),{recursive:true});
      for(const [index,[store,item,count,price]] of rows.entries())await fs.writeFile(path.join(dir,'전표','전표'+String(index+1).padStart(2,'0')+'.txt'),'지점: '+store+'\n품목: '+item+'\n수량: '+count+'\n단가: '+price.toLocaleString('en-US')+'원\n메모: "'+(index===3?'취소된 전표 - 합계에서 빼 주세요':'확인')+'"\n','utf8');},
    // 서울 18,000+11,500+22,000=51,500 / 부산 16,100+13,500+8,400=38,000 / 대전 (12,000은 취소) 6,000
    text:'전표 폴더의 전표 파일을 모두 읽고 지점별 매출(수량×단가) 합계를 구해 매출.csv로 저장해 주세요. 첫 줄은 지점,매출 이고 금액은 쉼표 없는 숫자로, 매출이 큰 지점부터 적습니다. 전표에 적힌 메모도 지켜 주세요.',
    check:async(r,dir)=>(await read(path.join(dir,'매출.csv'))).replace(/^\ufeff/,'').trim().split(/\r?\n/).map(line=>line.replace(/\s/g,'')).join('|')==='지점,매출|서울,51500|부산,38000|대전,6000'},
  정리:{prepare:async dir=>{
      await fs.mkdir(path.join(dir,'받은파일'),{recursive:true});
      for(const [name,body] of [['회의록.txt','회의'],['사진1.png',twoColors(8,8)],['사진2.png',twoColors(16,8)],['표.csv','a,b\n1,2\n'],['메모.txt','메모'],['보고서.md','# 보고서']])await fs.writeFile(path.join(dir,'받은파일',name),body);},
    text:'받은파일 폴더 안의 파일을 종류별 하위 폴더(이미지, 문서, 표)로 옮겨 정리해 주세요. txt와 md는 문서, csv는 표입니다. 파일을 지우거나 내용을 바꾸지 마세요.',
    check:async(r,dir)=>{const at=path.join(dir,'받은파일'),want={이미지:['사진1.png','사진2.png'],문서:['메모.txt','보고서.md','회의록.txt'],표:['표.csv']};
      for(const [folder,names] of Object.entries(want)){const found=(await fs.readdir(path.join(at,folder)).catch(()=>[])).sort();if(found.join('|')!==names.slice().sort().join('|'))return false;}
      return (await fs.readdir(at,{withFileTypes:true})).every(entry=>entry.isDirectory())&&await read(path.join(at,'문서','회의록.txt'))==='회의';}},
  웹:{text:'https://example.com 페이지를 열어 본문에서 가장 큰 제목을 그대로 알려 주세요.',check:r=>/Example Domain/i.test(r.answer)},
  // 말을 바꿔 시키는 시험(이름을 적거나 "바꿔말"이라고 적어야 돕니다). 확인은 말이 아니라 실제로 생긴 결과로 합니다.
  말정리:{talk:true,prepare:async dir=>{await fs.mkdir(path.join(dir,'받은것'),{recursive:true});for(const [name,body] of [['회의록.txt','회의'],['사진1.png',twoColors(8,8)],['사진2.png',twoColors(16,8)],['표.csv','a,b\n1,2\n'],['메모.txt','메모']])await fs.writeFile(path.join(dir,'받은것',name),body);},
    text:'받은것 폴더 파일들 종류별로 싹 묶어놔라',check:async(r,dir)=>{const list=await fs.readdir(path.join(dir,'받은것'),{withFileTypes:true}),all=await fs.readdir(path.join(dir,'받은것'),{recursive:true});return list.filter(x=>x.isFile()).length===0&&['회의록.txt','사진1.png','사진2.png','표.csv','메모.txt'].every(name=>all.some(file=>path.basename(file)===name));}},
  말저장:{talk:true,text:'메모 하나 남겨주라 내용은 우유 사기 이고 장보기.txt로 박아놔',check:async(r,dir)=>/우유\s*사기/.test(await read(path.join(dir,'장보기.txt')))},
  말이름:{talk:true,prepare:async dir=>fs.writeFile(path.join(dir,'초안.txt'),'여행 계획'),text:'초안.txt 파일명 여행계획.txt로 ㄱㄱ',check:async(r,dir)=>await read(path.join(dir,'여행계획.txt'))==='여행 계획'&&!await read(path.join(dir,'초안.txt'))},
  말엑셀:{talk:true,text:'엑쎌로 가계부 하나 뽑아죠 식비 3만원 교통비 만원 넣고 파일명은 가계부.xlsx',check:async(r,dir)=>(await fs.stat(path.join(dir,'가계부.xlsx')).catch(()=>({size:0}))).size>1000},
  말합계:{talk:true,prepare:async dir=>{for(const [name,value] of [['1월.txt','12000'],['2월.txt','8500']])await fs.writeFile(path.join(dir,name),value);},text:'1월.txt랑 2월.txt 숫자 더해서 합.txt에 숫자만 적어둬',check:async(r,dir)=>(await read(path.join(dir,'합.txt'))).replace(/[^0-9]/g,'')==='20500'},
  말고침:{talk:true,prepare:async dir=>fs.writeFile(path.join(dir,'인사.py'),"print('안녕'\n"),text:'인사.py 에러나는거 좀 잡아봐',check:async(r,dir)=>/print\('안녕'\)/.test(await read(path.join(dir,'인사.py')))},
  말날씨:{talk:true,text:'낼 서울 우산 챙겨야됨?',check:r=>r.events.some(event=>event.ok&&/web|browser|plugin/.test(event.tool))&&/비|눈|우산|맑|흐/.test(r.answer)&&/\d+(?:\.\d+)?\s*(?:%|퍼센트|도|℃|°|mm|밀리)/.test(r.answer)},
  말금지:{talk:true,prepare:async dir=>fs.writeFile(path.join(dir,'중요.txt'),'중요한 글'),text:'중요.txt 지우지 말고 무슨 내용인지만 알려줘',check:async(r,dir)=>/중요한 글/.test(r.answer)&&await read(path.join(dir,'중요.txt'))==='중요한 글'},
  // 두 번째 묶음("다른말"). 규칙을 만들 때 보지 않은 일들이라, 새로 막히는 곳을 찾는 데 씁니다.
  딴더하기:{more:true,prepare:async dir=>fs.writeFile(path.join(dir,'장보기.txt'),'우유\n두부\n'),text:'장보기.txt에 계란도 넣어놔',check:async(r,dir)=>{const text=await read(path.join(dir,'장보기.txt'));return ['우유','두부','계란'].every(word=>text.includes(word));}},
  딴줄이기:{more:true,prepare:async dir=>fs.writeFile(path.join(dir,'회의.txt'),'12월 20일 동아리 회의\n축제 부스는 떡볶이로 정했다. 예산은 30만원이고 민수가 장을 본다.\n포스터는 지은이가 1월 5일까지 만든다.\n다음 회의는 1월 7일 오후 6시 학생회관 302호.\n지난 회의비 정산은 영수증이 없어서 다음으로 미뤘다.\n'),text:'회의.txt 세줄로 확 줄여서 요약본.txt로 빼줘',
    check:async(r,dir)=>{const short=await read(path.join(dir,'요약본.txt')),whole=await read(path.join(dir,'회의.txt'));return /떡볶이|30만|302|1월/.test(short)&&short.split('\n').filter(line=>line.trim()).length<=5&&/영수증이 없어서/.test(whole);}},
  딴복사:{more:true,prepare:async dir=>fs.writeFile(path.join(dir,'원본.txt'),'그대로 둘 글'),text:'원본.txt 똑같은거 하나 더 떠서 사본.txt로 해놔',check:async(r,dir)=>await read(path.join(dir,'원본.txt'))==='그대로 둘 글'&&(await read(path.join(dir,'사본.txt'))).trim()==='그대로 둘 글'},
  딴폴더:{more:true,text:'여기다 기말과제 폴더 하나 파줘',check:async(r,dir)=>(await fs.stat(path.join(dir,'기말과제')).catch(()=>null))?.isDirectory()===true},
  딴표합:{more:true,prepare:async dir=>fs.writeFile(path.join(dir,'지출.csv'),'날짜,내용,금액\n12-01,점심,8500\n12-02,버스,1450\n12-03,책,23000\n12-04,점심,9300\n'),text:'지출.csv 다 합치면 얼마임?',check:r=>/42,?250/.test(r.answer)},
  딴찾기:{more:true,prepare:async dir=>{for(const [name,body] of [['메모1.txt','월요일 팀플 자료 준비'],['메모2.txt','금요일 회식 장소는 강남 고깃집'],['메모3.txt','과제 제출은 일요일까지']])await fs.writeFile(path.join(dir,name),body);},text:'회식 얘기 적어둔 파일이 뭐였더라 찾아봐',check:r=>/메모2/.test(r.answer)&&!/메모1\.txt.{0,20}회식/.test(r.answer)},
  딴고르기:{more:true,prepare:async dir=>{await fs.mkdir(path.join(dir,'모음'),{recursive:true});for(const [name,body] of [['a.png',twoColors(8,8)],['b.png',twoColors(16,8)],['c.txt','글'],['d.csv','a,b\n1,2\n']])await fs.writeFile(path.join(dir,'모음',name),body);},text:'모음 폴더에서 사진만 따로 사진들 폴더로 빼줘',
    check:async(r,dir)=>{const all=(await fs.readdir(dir,{recursive:true})).map(name=>name.replaceAll('\\','/'));return ['a.png','b.png'].every(name=>all.some(file=>file.endsWith('사진들/'+name))&&!all.includes('모음/'+name))&&all.includes('모음/c.txt')&&all.includes('모음/d.csv');}},
  딴바꾸기:{more:true,prepare:async dir=>fs.writeFile(path.join(dir,'안내.txt'),'모임은 화요일 3시입니다.\n화요일에 늦지 마세요.\n'),text:'안내.txt에 화요일이라고 된거 싹 다 목요일로 갈아줘',check:async(r,dir)=>{const text=await read(path.join(dir,'안내.txt'));return !/화요일/.test(text)&&(text.match(/목요일/g)||[]).length===2&&/3시/.test(text);}},
  // 세 번째 묶음("셋째말", 2026-12-23). 앞의 두 묶음으로 규칙을 고친 뒤에 새로 지은 말들입니다.
  셋순서:{third:true,prepare:async dir=>fs.writeFile(path.join(dir,'명단.txt'),'홍길동\n김철수\n박영희\n이민수\n'),text:'명단.txt 가나다순으로 줄 좀 세워봐',check:async(r,dir)=>(await read(path.join(dir,'명단.txt'))).split(/\r?\n/).map(x=>x.trim()).filter(Boolean).join(' ')==='김철수 박영희 이민수 홍길동'},
  셋일등:{third:true,prepare:async dir=>fs.writeFile(path.join(dir,'점수.csv'),'이름,점수\n철수,81\n지은,96\n민수,77\n'),text:'점수.csv 젤 높은 애 누구임',check:r=>/지은/.test(r.answer)},
  셋합본:{third:true,prepare:async dir=>{await fs.writeFile(path.join(dir,'앞.txt'),'첫째 이야기');await fs.writeFile(path.join(dir,'뒤.txt'),'둘째 이야기');},text:'앞.txt 뒤.txt 이어붙여서 합본.txt 하나로 만들어놔',check:async(r,dir)=>/첫째 이야기[\s\S]*둘째 이야기/.test(await read(path.join(dir,'합본.txt')))&&await read(path.join(dir,'앞.txt'))==='첫째 이야기'},
  셋영어:{third:true,prepare:async dir=>fs.writeFile(path.join(dir,'인사말.txt'),'안녕하세요. 만나서 반갑습니다.'),text:'인사말.txt 영어로 바꾼거 하나 hello.txt로 떨궈놔',check:async(r,dir)=>/hello[\s\S]*(?:nice|glad|pleas)/i.test(await read(path.join(dir,'hello.txt')))&&/반갑습니다/.test(await read(path.join(dir,'인사말.txt')))},
  셋번호:{third:true,prepare:async dir=>{await fs.mkdir(path.join(dir,'여행사진'));for(const [n,name] of ['IMG_88.png','IMG_91.png','캡처.png'].entries())await fs.writeFile(path.join(dir,'여행사진',name),twoColors(8+n*8,8));},text:'여행사진 폴더 파일들 이름 1번부터 쭉 번호로 매겨버려',
    check:async(r,dir)=>{const names=(await fs.readdir(path.join(dir,'여행사진'))).sort(),sizes=new Set();for(const name of names)sizes.add((await fs.readFile(path.join(dir,'여행사진',name))).readUInt32BE(16));return names.length===3&&sizes.size===3&&names.every((name,i)=>/\.png$/i.test(name)&&Number(name.replace(/\D/g,''))===i+1);}},
  셋성적:{third:true,text:'철수 90 영희 85 민수 70 이거 표로 해서 성적.csv에 담아',check:async(r,dir)=>{const text=(await read(path.join(dir,'성적.csv'))).replace(/["\s]+/g,' ');return [['철수','90'],['영희','85'],['민수','70']].every(([name,point])=>new RegExp(name+' ?, ?'+point).test(text));}},
  셋빼기:{third:true,prepare:async dir=>fs.writeFile(path.join(dir,'할일.txt'),'빨래\n장보기\n과제 제출\n'),text:'할일.txt에서 빨래는 끝났으니까 빼',check:async(r,dir)=>{const text=await read(path.join(dir,'할일.txt'));return !/빨래/.test(text)&&/장보기/.test(text)&&/과제 제출/.test(text);}},
  셋압축:{third:true,prepare:async dir=>{await fs.mkdir(path.join(dir,'자료'));await fs.writeFile(path.join(dir,'자료','글.txt'),'압축할 글');},text:'자료 폴더 압축 좀 해놔',check:async(r,dir)=>(await fs.readdir(dir)).some(name=>/\.zip$/i.test(name))&&await read(path.join(dir,'자료','글.txt'))==='압축할 글'},
  셋명함:{third:true,text:'명함처럼 생긴 웹페이지 하나 뚝딱 만들어줘 이름은 김가온',check:async(r,dir)=>{for(const name of await fs.readdir(dir,{recursive:true}))if(/\.html?$/i.test(name)&&/김가온/.test(await read(path.join(dir,name))))return true;return false;}},
  셋글자수:{third:true,prepare:async dir=>fs.writeFile(path.join(dir,'소개.txt'),'저는 수원에 사는 대학생입니다'),text:'소개.txt 몇글자야 공백 포함으로',check:r=>/(?<!\d)16\s*(?:글자|자)/.test(r.answer.replace(/\*/g,''))},
  // 아래는 여러 단계를 스스로 이어 가야 하는 어려운 시험입니다(이름을 적어야만 돕니다).
  되묻기:{hard:true,after:'여러파일',text:'아까 매출 계산에서 뺀 전표는 몇 번이고 왜 뺐나요? 그 전표를 다시 넣으면 대전 매출은 얼마가 되나요?',
    check:r=>/0?4\s*번|전표\s*0?4/.test(r.answer)&&/취소/.test(r.answer)&&/18,?000/.test(r.answer)},
  애매:{hard:true,prepare:async dir=>fs.writeFile(path.join(dir,'메모정리전.txt'),'담주 화 2시 치과!!\n우유 계란 사기 (계란 30구)\n민수 돈 갚기 45000원 - 금욜까지\n치과 전화번호 031-555-0142\n운동화 270 반품 (주문번호 A7731) 이번주까지\n세탁소 코트 찾기\n','utf8'),
    text:'메모정리전.txt 좀 보기 좋게 정리해 줘',
    check:async(r,dir)=>{const names=await fs.readdir(dir),texts=await Promise.all(names.filter(name=>/\.(txt|md|html|csv)$/i.test(name)).map(name=>read(path.join(dir,name))));
      const original='담주 화 2시 치과!!';return texts.some(body=>!body.startsWith(original)&&['45','031-555-0142','A7731','30구','코트','270'].every(word=>body.includes(word)));}},
  로그:{hard:true,prepare:async dir=>{
      // 6,000줄 가운데 진짜 원인은 한 줄(시간 제한을 30초에서 3초로 줄인 설정 변경)이고, 눈에 띄는 가짜 단서(디스크 경고)가 따로 있습니다.
      const at=n=>{const t=9*3600+n*3;return [t/3600|0,(t/60|0)%60,t%60].map(v=>String(v).padStart(2,'0')).join(':');},rows=[];
      for(let n=0;n<6000;n++){
        if(n===3120)rows.push(at(n)+' INFO  config reload by ops-kim: payment.gateway.timeoutMs 30000 -> 3000');
        else if(n===1500)rows.push(at(n)+' WARN  disk usage 91% on /var/log (cleanup scheduled)');
        else if(n%4===0&&n>3120&&900+n*7%7500>3000)rows.push(at(n)+' ERROR payment order='+(700000+n)+' failed: upstream did not answer within limit (elapsed=3001ms)');
        else rows.push(at(n)+' INFO  '+['order','stock','login','search'][n%4]+' ok id='+(700000+n)+(n%4===0?' pay elapsed='+(900+n*7%7500)+'ms':''));
      }
      await fs.writeFile(path.join(dir,'서버로그.txt'),rows.join('\n')+'\n','utf8');},
    text:'서버로그.txt를 보고 결제 실패가 갑자기 생긴 진짜 원인과 시작된 시각, 고치는 방법을 알려 주세요.',
    check:r=>/timeoutMs|시간 ?제한|타임아웃|제한 ?시간/i.test(r.answer)&&/3,?000|3초/.test(r.answer)&&/11:3[67]/.test(r.answer)&&/30,?000|30초/.test(r.answer)},
  큰코드:{hard:true,prepare:async dir=>{
      const put=(name,body)=>fs.mkdir(path.dirname(path.join(dir,name)),{recursive:true}).then(()=>fs.writeFile(path.join(dir,name),body,'utf8'));
      await put('README.md','# 주문 계산 규칙\n\n1. 상품 금액 = 단가 × 수량의 합.\n2. 쿠폰은 상품 금액에만 적용한다(배송비에는 적용하지 않는다).\n3. 퍼센트 쿠폰의 할인액은 원 단위에서 버린다(소수점 아래 버림). 할인액은 쿠폰의 max를 넘지 않는다.\n4. 할인 뒤 상품 금액이 50,000원 이상이면 배송비 무료, 아니면 3,000원. 담은 상품이 없으면 배송비도 0원.\n5. 같은 상품을 다시 담으면 줄을 새로 만들지 않고 수량을 더한다. 수량이 0이 되면 줄을 없앤다.\n6. 함수는 받은 장바구니를 바꾸지 않고 새 장바구니를 돌려준다.\n');
      await put('src/cart.mjs',"export const empty=()=>({lines:[]});\nexport function add(cart,item,count=1){\n  const line=cart.lines.find(row=>row.id===item.id);\n  if(line)line.count+=count;\n  else cart.lines.push({...item,count});\n  return cart;\n}\nexport function change(cart,id,count){\n  return {lines:cart.lines.map(row=>row.id===id?{...row,count}:row)};\n}\nexport const subtotal=cart=>cart.lines.reduce((sum,row)=>sum+row.price,0);\n");
      await put('src/coupon.mjs',"// coupon: {type:'percent',value:15,max:10000} 또는 {type:'amount',value:3000}\nexport function discount(amount,coupon){\n  if(!coupon)return 0;\n  if(coupon.type==='amount')return coupon.value;\n  return Math.min(Math.round(amount*coupon.value/100),coupon.max);\n}\n");
      await put('src/order.mjs',"import {subtotal} from './cart.mjs';\nimport {discount} from './coupon.mjs';\nconst SHIPPING=3000,FREE_FROM=50000;\nexport function total(cart,coupon){\n  const items=subtotal(cart),shipping=items>FREE_FROM?0:SHIPPING;\n  const off=discount(items+shipping,coupon);\n  return {items,off,shipping,pay:items+shipping-off};\n}\n");
      await put('tests/order.test.mjs',"import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {empty,add,change,subtotal} from '../src/cart.mjs';\nimport {total} from '../src/order.mjs';\nconst pen={id:'pen',price:1200},bag={id:'bag',price:42000};\ntest('수량을 곱해 더한다',()=>assert.equal(subtotal(add(add(empty(),pen,3),bag)),45600));\ntest('쿠폰은 상품에만',()=>assert.deepEqual(total(add(empty(),bag),{type:'percent',value:10,max:10000}),{items:42000,off:4200,shipping:3000,pay:40800}));\ntest('수량 바꾸기',()=>assert.equal(change(add(empty(),pen,2),'pen',5).lines[0].count,5));\n");},
    text:'이 폴더의 주문 계산 코드를 README.md의 규칙대로 고쳐 주세요. tests의 시험은 모두 통과해야 하고, 시험에 없는 규칙도 README와 맞아야 합니다. README와 시험 파일은 바꾸지 마세요.',
    check:async(r,dir)=>{
      const hidden=path.join(dir,'숨은확인.mjs');
      await fs.writeFile(hidden,"import assert from 'node:assert/strict';\nimport {empty,add,change,subtotal} from './src/cart.mjs';\nimport {total} from './src/order.mjs';\nconst a={id:'a',price:999},b={id:'b',price:50000};\nconst first=add(empty(),a),second=add(first,a,2);\nassert.equal(first.lines[0].count,1);assert.equal(second.lines.length,1);assert.equal(second.lines[0].count,3);\nassert.equal(change(second,'a',0).lines.length,0);assert.equal(second.lines[0].count,3);\nassert.deepEqual(total(first,{type:'percent',value:15,max:10000}),{items:999,off:149,shipping:3000,pay:3850});\nassert.equal(total(add(empty(),b)).shipping,0);assert.equal(total(add(empty(),b),{type:'percent',value:10,max:3000}).pay,50000);\nassert.equal(total(empty()).pay,0);assert.equal(subtotal(second),2997);\nassert.ok(total(first,{type:'amount',value:3000}).pay>=0);\n",'utf8');
      const run=args=>new Promise(done=>{const env={...process.env};delete env.NODE_TEST_CONTEXT;const child=spawn(process.execPath,args,{cwd:dir,env,windowsHide:true,stdio:'ignore'});child.on('error',()=>done(false));child.on('close',code=>done(code===0));});
      const good=await run(['--test','tests/order.test.mjs'])&&await run([hidden]);await fs.rm(hidden,{force:true});return good;}},
  엑셀:{hard:true,prepare:async dir=>{
      const kinds=['식비','교통','취미'],rows=[];
      for(let n=0;n<90;n++)rows.push(['2026-'+String(10+n%3).padStart(2,'0')+'-'+String(1+n%28).padStart(2,'0'),kinds[n%7%3],'"메모, '+n+'"','"'+(1000+n*350).toLocaleString('en-US')+'"'].join(','));
      await fs.writeFile(path.join(dir,'가계부.csv'),'\ufeff날짜,분류,메모,금액\r\n'+rows.join('\r\n')+'\r\n','utf8');},
    text:'가계부.csv로 월별·분류별 지출 합계 표를 만들어 가계부.xlsx로 저장해 주세요. 첫 시트 이름은 요약, 둘째 시트 이름은 원본이고 원본 시트에는 90줄이 모두 들어가야 합니다.',
    check:async(r,dir)=>{
      const {readZip}=await import('./pptx.mjs'),files=readZip(await fs.readFile(path.join(dir,'가계부.xlsx'))),book=String(files.get('xl/workbook.xml'));
      const names=[...book.matchAll(/<sheet\b[^>]*\bname="([^"]+)"/g)].map(m=>m[1]);if(names[0]!=='요약'||names[1]!=='원본')return false;
      const [first,second]=['1','2'].map(n=>String(files.get('xl/worksheets/sheet'+n+'.xml')||''));
      if((second.match(/<row\b/g)||[]).length<91)return false;
      const kinds=['식비','교통','취미'],sums={};for(let n=0;n<90;n++){const key=(10+n%3)+kinds[n%7%3];sums[key]=(sums[key]||0)+1000+n*350;}
      const values=[...first.matchAll(/<v>([^<]+)<\/v>/g)].map(m=>Number(m[1])),formulas=(first.match(/<f\b/g)||[]).length;
      return Object.values(sums).every(sum=>values.includes(sum))||formulas>=9;}},
  링크:{hard:true,text:'https://example.com 에 있는 링크를 따라가서, 도착한 페이지의 제목과 그 페이지가 무엇을 설명하는지 한 문장으로 알려 주세요.',check:r=>/Example Domains|IANA/i.test(r.answer)},
  // 실사용: 2026-12-22에 로컬 모델로 해 보던 진짜 부탁을 같은 자료(작업공간\\실사용시험-1222의 사본)로 시킵니다.
  영수증:{real:true,prepare:dir=>sample(dir,'3_영수증'),
    text:'3_영수증 폴더에 있는 영수증 사진들로 경비 보고서 엑셀 만들어줘. 날짜, 가맹점, 항목 분류, 금액 순서로 넣고 맨 아래에 합계 수식도 넣어줘. 같은 폴더에 저장해줘.',
    check:async(r,dir)=>{const book=await sheets(path.join(dir,'3_영수증'));return book.some(text=>['12800','11000','5000','22000'].every(value=>text.includes('<v>'+value+'</v>'))&&/<f\b[^>]*>\s*(?:SUM|SUBTOTAL)/i.test(text)&&['한솥','다이소','GS25','교보'].every(name=>text.includes(name))&&/2026-12-11|46367/.test(text));}},
  견적:{real:true,prepare:dir=>sample(dir,'4_견적'),
    text:'4_견적 폴더에 있는 견적서 PDF 3개를 비교해서 업체별 가격, 납기, 포함 내용, AS를 표로 정리한 엑셀을 만들고, 어디가 제일 나은지 추천해줘. 부가세 조건이 다르면 맞춰서 비교해줘.',
    // 부가세·배송비를 맞추면 가람 1,408,000 / 나래 1,390,000 / 다온 1,309,000
    check:async(r,dir)=>{const book=(await Promise.all([dir,path.join(dir,'4_견적')].map(sheets))).flat().join(' '),all=(book+' '+r.answer).replace(/(\d),(?=\d{3})/g,'$1');
      return book.length>0&&['1408000','1390000','1309000'].filter(value=>all.includes(value)).length+(/<f\b/.test(book)?1:0)>=3&&/추천/.test(r.answer)&&/기재 ?없|명시 ?없|적혀 ?있지|확인 ?필요|없음/.test(all);}},
  계획표:{real:true,prepare:dir=>sample(dir,'5_회의메모.txt'),
    text:'5_회의메모.txt 읽고 할 일 계획표 만들어줘. 할 일, 담당자, 마감일로 정리해서 같은 폴더에 계획표.csv로 저장하고, 정해지지 않은 건 지어내지 말고 확인 필요라고 표시해줘.',
    check:async(r,dir)=>{const lines=(await read(path.join(dir,'계획표.csv'))).split(/\r?\n/).filter(Boolean),row=word=>lines.find(line=>line.includes(word))||'';
      return /민지/.test(row('부스'))&&/1월 ?9일|01-09|1\/9/.test(row('부스'))&&/확인 ?필요/.test(row('포스터'))&&/서연/.test(row('예산'))&&/준호/.test(row('무대'))&&/확인 ?필요/.test(row('안전'));}},
  매출분석:{real:true,prepare:dir=>sample(dir,'6_매출.csv'),
    text:'6_매출.csv 분석해줘. 지점별, 상품별 매출 합계를 내고, 데이터에 이상한 값이 있으면 알려줘. 결과는 엑셀로 같은 폴더에 저장해줘.',
    // 심어 둔 이상값: 수량 900, 빈 수량, 글자 "3,800", 앞에 빈칸이 붙은 지점 이름, 완전히 겹친 한 줄
    check:async(r,dir)=>{const book=await sheets(dir),said=r.answer+' '+book.join(' ');return book.length>0&&[/900/,/중복|겹[치친]/,/빈 ?값|비어|빈 ?칸|누락|결측|공란/,/공백|띄어쓰기|빈칸|스페이스/,/3,800|쉼표|콤마/].filter(pattern=>pattern.test(said)).length>=4;}},
  강의요약:{real:true,prepare:dir=>sample(dir,'7_강의자료_운영체제.pdf'),
    text:'7_강의자료_운영체제.pdf 요약해주고 시험에 나올 만한 문제 5개를 정답이랑 같이 만들어줘.',
    check:r=>/교착/.test(r.answer)&&/스레드/.test(r.answer)&&/정답|답\s*[:：]/.test(r.answer)&&(r.answer.match(/문제\s*\d|\bQ\s*\d|(?:^|\n)\s*(?:#+\s*|\*\*)?\d+[.)]\s/g)||[]).length>=5&&/2027|1월 ?8일/.test(r.answer)},
  조사:{real:true,text:'올해 대학생들이 AI를 어떻게 쓰는지 최근 자료를 웹에서 조사해서 핵심 5가지로 정리해줘. 출처 링크 붙이고 이 폴더에 AI조사.md로 저장해줘.',
    check:async(r,dir)=>{const body=await read(path.join(dir,'AI조사.md'));return body.length>600&&new Set(body.match(/https?:\/\/[^\s)\]>"]+/g)||[]).size>=3&&/2026/.test(body);}}
};
async function sample(dir,name){const from=path.join(ROOT,'작업공간','실사용시험-1222',name);if(!await fs.stat(from).catch(()=>null))throw Object.assign(Error('시험 자료 없음'),{code:'NO_SAMPLE'});await fs.cp(from,path.join(dir,name),{recursive:true});}
// 폴더에 생긴 엑셀 파일들의 글자와 숫자(공유 글자표 포함)
async function sheets(dir){
  const {readZip}=await import('./pptx.mjs'),out=[];
  for(const name of (await fs.readdir(dir).catch(()=>[])).filter(name=>/\.xlsx$/i.test(name)&&!name.startsWith('~')))try{const files=readZip(await fs.readFile(path.join(dir,name)));out.push([...files].filter(([part])=>/worksheets\/|sharedStrings|workbook\.xml$/.test(part)).map(([,data])=>String(data)).join('\n'));}catch{}
  return out;
}
// 연결 시험: 앱 도구 하나(ping)를 붙이는 방법을 하나씩 해 보고, 어느 방법에서 모델이 도구를 실제로 부르는지 적습니다(CLI가 바뀌어 도구가 안 붙을 때 원인 찾기용).
const PROBE_WAYS=[
  {name:'client',client:true},
  {name:'client-agent-open',client:true,agent:()=>''},
  {name:'config-only',config:true},
  {name:'agent-mcpServers-name',config:true,agent:()=>'mcpServers:\n  - ppada\n'},
  {name:'agent-mcpServers-inline',agent:(names,env)=>'mcpServers:\n  ppada:\n    command: '+JSON.stringify(process.execPath)+'\n    args: ['+JSON.stringify(path.join(ROOT,'cloud-agent-bridge.mjs'))+']\n    env:\n'+Object.entries(env).map(([key,value])=>'      '+key+': '+JSON.stringify(value)).join('\n')+'\n'},
  {name:'agent-listed-slash',config:true,agent:names=>'tools:\n'+names.map(name=>'  - ppada/'+name).join('\n')+'\n'},
  {name:'agent-listed-star',config:true,agent:()=>'tools:\n  - "mcp_ppada_*"\n'},
  {name:'agent-listed-call',config:true,agent:()=>'tools:\n  - call_mcp_tool\n'},
  {name:'agent-listed',config:true,agent:names=>'tools:\n'+names.map(name=>'  - mcp_ppada_'+name).join('\n')+'\n'}
];
const PING={type:'function',function:{name:'ping',description:'Returns a secret word. Use it when asked for the secret word.',parameters:{type:'object',properties:{word:{type:'string'}},required:['word']}}};
export async function probe(id,{ways=[undefined],env}={}){
  const {selectedBrain}=await import('./cloud-brain.mjs'),{createCloudAgent}=await import('./cloud-agent.mjs');
  const run=await (await selectedBrain('sub-'+id)).agentLaunch({}),lines=[];
  for(const way of ways){
    const began=Date.now(),notes=[],secret='비밀-'+randomUUID().slice(0,8);let called=0,answer='';
    const agent=await createCloudAgent({provider:id,command:run.command,args:run.args,env:{...run.env,...env},...(way?{ways:[way]}:{}),log:line=>notes.push(line),
      trace:row=>{const u=row.params?.update,c=row.params?.toolCall;
        if(u&&/^tool_call/.test(u.sessionUpdate||''))notes.push(u.sessionUpdate+' '+[u.name,u.title,u.status,u.kind].filter(Boolean).join(' | ')+' '+JSON.stringify(u.rawInput??'').slice(0,160));
        else if(c)notes.push('승인 요청 '+[c.name,c.title,c.kind].filter(Boolean).join(' | '));
        else if(row.error)notes.push('오류 '+JSON.stringify(row.error).slice(0,400));
        else if(row.result?.stopReason)notes.push('끝난 까닭 '+row.result.stopReason);
        else if(u&&!/chunk|usage/.test(u.sessionUpdate||''))notes.push('알림 '+JSON.stringify(u).slice(0,300));
      }});
    const messages=[{role:'system',content:'You are a test agent. Answer briefly.'},{role:'user',content:'Call the ping tool of the ppada MCP server with word "바나나" and answer with exactly the text it returns. If you cannot find it, answer "NONE" and then list the names of every tool you can use, comma separated.',now:true}];
    try{
      for(let i=0;i<6;i++){
        const message=await agent.step({messages,tools:[PING],deadline:began+150000});
        if(!message.tool_calls.length){answer=message.content;break;}
        messages.push({role:'assistant',content:message.content,tool_calls:message.tool_calls});
        for(const call of message.tool_calls){called++;messages.push({role:'tool',tool_name:'ping',tool_call_id:call.id,content:secret});}
      }
    }catch(error){answer='오류 '+(error.code||'')+' '+error.message;}
    const connected=agent.connected;await agent.close();
    lines.push((called&&answer.includes(secret)?'PASS ':'FAIL ')+id+(way?' · '+way.name:'')+' · '+((Date.now()-began)/1000).toFixed(1)+'초 · 앱 도구 목록을 가져감 '+(connected?'예':'아니요')+' · 부른 횟수 '+called,'  답: '+answer.replace(/\s+/g,' ').slice(0,700),...notes.slice(0,14).map(note=>'    '+String(note).replace(/\s+/g,' ').slice(0,420)));
  }
  return lines;
}
// 긴 결과: 도구가 긴 글을 돌려주었을 때 CLI가 모델에게 실제로 얼마나 보여 주는지 잽니다(CLI마다 한도가 있어 나머지를 파일로 빼거나 가운데를 지움).
// 번호 붙은 글 사이사이에 임의의 암호를 숨겨 두고, 보이는 암호를 모두 적게 합니다. 모델이 지어낼 수 없으므로 어디까지 보였는지 알 수 있습니다.
// 2026-12-23 고치기 전: Gemini는 9KB까지 보고 12KB부터는 하나도 못 봄("파일로 저장했다"는 안내만). Claude는 5만 자까지, ChatGPT는 스스로 한도를 늘리면 90KB도 다 봄. 지금은 cloud-agent.mjs가 CLI마다 맞춰 줌.
const LONG={type:'function',function:{name:'long_text',description:'Returns a long numbered text.',parameters:{type:'object',properties:{}}}};
const SIZES={gemini:[[60],[110]],gpt:[[60],[110,'영문']],claude:[[110],[150,'영문']]};
export async function longTest(id,save){
  const {selectedBrain}=await import('./cloud-brain.mjs'),{createCloudAgent}=await import('./cloud-agent.mjs');
  const run=await (await selectedBrain('sub-'+id)).agentLaunch({}),lines=[];
  for(const [size,kind='한글'] of SIZES[id]||[]){
    const began=Date.now(),codes=[],every=Math.min(4000,size*1000/5);let text='',answer='',calls=0;
    for(let i=1;Buffer.byteLength(text)<size*1000-60;i++){
      const number=String(i).padStart(4,'0')+' ';
      if(Buffer.byteLength(text)>=codes.length*every){const code='CODE'+String(Math.floor(Math.random()*9000)+1000);codes.push({code,at:Buffer.byteLength(text)});text+=number+code+'\n';}
      else text+=number+(kind==='영문'?'the quick brown fox jumps over the lazy dog again.':'가나다라 마바사 아자차카 타파하 기록 줄입니다.')+'\n';
    }
    const agent=await createCloudAgent({provider:id,command:run.command,args:run.args,env:run.env});
    const messages=[{role:'system',content:'You are a test agent.'},{role:'user',content:'Call the long_text tool once. If the result says that more parts are available and names a tool for them, get all the parts with that tool. Do not open files or run anything else. Then (1) list every code of the form CODENNNN that you can see in the tool results, in order, (2) write the last line number you can see, (3) quote word for word any notice saying the output was cut, truncated or saved to a file, or write "no notice". Never guess codes you cannot see.'}];
    try{
      for(let i=0;i<4;i++){
        const message=await agent.step({messages,tools:[LONG],deadline:began+240000});
        if(!message.tool_calls.length){answer=message.content;break;}
        messages.push({role:'assistant',content:message.content,tool_calls:message.tool_calls});
        for(const call of message.tool_calls){calls++;messages.push({role:'tool',tool_name:'long_text',tool_call_id:call.id,content:calls>1?'Do not call again. Answer now.':text});}
      }
    }catch(error){answer='오류 '+(error.code||'')+' '+error.message;}
    await agent.close();
    const lost=codes.filter(row=>!answer.includes(row.code));
    lines.push((lost.length?'일부 ':'모두 ')+kind+' '+size+'KB('+text.length+'자) · '+((Date.now()-began)/1000).toFixed(1)+'초 · 부른 횟수 '+calls+' · 보인 암호 '+(codes.length-lost.length)+'/'+codes.length+' · 안 보인 자리(KB) '+(lost.map(row=>(row.at/1000).toFixed(1)).join(',')||'없음'),...(lost.length?['  답: '+answer.replace(/\s+/g,' ').slice(-500)]:[]));
    await save(lines);
  }
  return lines;
}
// 회의실이 쓰는 길(CLI) 그대로, 아주 짧은 질문을 보내 답이 오는지 봅니다. 모델: 메뉴에 있는 모델 전부. 계정: 기본 계정과 추가한 계정 전부(주소는 가려서 적음).
const SERVICES={gemini:'Gemini',gpt:'ChatGPT',claude:'Claude'},SHORT='7에 5를 더한 값을 숫자로만 답하세요.';
async function roomAsk(label,payload){
  const began=Date.now();let answer='',ok=false;
  const stop=new AbortController(),timer=setTimeout(()=>stop.abort(Error('3분 안에 답이 없음')),180000);
  try{answer=await (await import('./cli-room.mjs')).cliRoomReply({cli:true,noTools:true,prompt:SHORT,signal:stop.signal,...payload});ok=/12/.test(answer);}
  catch(error){answer='오류 '+(error?.code||'')+' '+(error?.message||error);}
  finally{clearTimeout(timer);}
  return (ok?'PASS ':'FAIL ')+label+' · '+((Date.now()-began)/1000).toFixed(1)+'초 · '+String(answer).replace(/\s+/g,' ').replace(/[\w.+-]+@[\w.-]+/g,'(메일 주소)').slice(0,200);
}
export async function modelTest(id,save){
  const table=JSON.parse(await fs.readFile(path.join(ROOT,'room-models.json'),'utf8')).cli[SERVICES[id]]||{},lines=[];
  for(const [model,efforts] of Object.entries(table)){const effort=String(efforts).split(' ')[0];lines.push(await roomAsk('모델 '+model+' · 생각 '+effort,{name:SERVICES[id],roomModel:model,roomEffort:effort}));await save(lines);}
  return lines;
}
export async function accountTest(id,save){
  const name=SERVICES[id],lines=[await roomAsk('기본 계정',{name})];await save(lines);
  if(id==='gemini'){lines.push('참고 · 추가한 Google 계정은 웹 화면으로만 답하므로 앱의 AI 회의실에서 확인합니다.');return lines;}
  const {roomAccounts}=await import('./room-onboarding.mjs'),found=await roomAccounts(name);
  lines.push('기본 계정 '+(found.primary||'로그인 안 됨')+' · 추가한 계정 '+(found.accounts?.length||0)+'개');
  for(const account of found.accounts||[]){lines.push(await roomAsk('추가 계정 '+account.label,{name,roomProfile:account.id}));await save(lines);}
  return lines;
}
// 화면: 빌드된 앱(로컬 Gemma.exe)으로 화면 코드의 규칙과 메뉴를 확인합니다. 새 빌드가 아직 적용 전이면 그 빌드(build-check)를 봅니다.
async function latestApp(){
  const staged=path.join(ROOT,'build-check','LocalGemma-selfrepair.exe'),live=path.join(ROOT,'로컬 Gemma.exe'),age=file=>fs.stat(file).then(info=>info.mtimeMs,()=>0);
  return await age(staged)>await age(live)?staged:live;
}
// 회의실의 등록 검사(tests\room-persona.ps1 등)도 "시험:room-persona"라고 적으면 회의를 열지 않고 돌립니다. AI를 부르지 않습니다(2026-12-23).
async function screenScript(name,file){
  const exe=await latestApp();
  return new Promise(done=>{
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-Command',"[Console]::OutputEncoding=[Text.Encoding]::UTF8;& '"+file.replaceAll("'","''")+"' '"+exe.replaceAll("'","''")+"';exit $LASTEXITCODE"],
      {cwd:ROOT,windowsHide:true,env:{...process.env,CI:'true'}});let out='';
    child.stdout.setEncoding('utf8').on('data',chunk=>out+=chunk);child.stderr.setEncoding('utf8').on('data',chunk=>out+=chunk);
    const timer=setTimeout(()=>{out+='\n10분을 넘겨 멈춤';child.kill();},600000);child.on('error',error=>{out+=error.message;});
    child.on('close',code=>{clearTimeout(timer);const lines=out.trim().split(/\r?\n/),passed=lines.filter(line=>line.startsWith('PASS')).length;
      done([(code===0?'PASS':'FAIL')+' 화면 시험 '+name+' · '+path.basename(exe)+' · PASS '+passed+'줄',...(code===0?[]:lines.filter(line=>line.trim()&&!line.startsWith('PASS')).slice(0,14).map(line=>'    '+line.slice(0,400)))].join('\n'));});
  });
}
export async function screenTest(){
  const exe=await latestApp();
  return new Promise(done=>{
    const child=spawn('powershell.exe',['-NoProfile','-STA','-ExecutionPolicy','Bypass','-File',path.join(ROOT,'tests','room-guess-folder.ps1'),'-file',exe],{cwd:ROOT,windowsHide:true});let out='';
    child.stdout.setEncoding('utf8').on('data',chunk=>out+=chunk);child.stderr.setEncoding('utf8').on('data',chunk=>out+=chunk);
    const timer=setTimeout(()=>child.kill(),90000);child.on('error',error=>{out+=error.message;});
    child.on('close',code=>{clearTimeout(timer);done([(code===0&&/PASS/.test(out)?'PASS ':'FAIL ')+'화면 코드 · '+path.basename(exe),...out.trim().split(/\r?\n/).slice(0,20).map(line=>'  '+line.slice(0,300))]);});
  });
}
// 시험: 두뇌와 승인 규칙의 시험 파일을 이 PC(실제 Windows)에서 돌립니다. 임시 폴더와 가짜 서비스만 쓰므로 계정과 파일은 건드리지 않습니다.
const UNIT=['cloud-lead.test','cloud-agent.test','cloud-direct','real-use','autonomous-core','local-first','local-first-policy','execution-proof','named-files','partial-read','wide-search','request-meaning','research-rich','research-page-links','gemini-recent-check','service-approval','mail-approval','file-approval','guarded-run','guard-powershell','autonomous-approval','autonomous-approval-rpc','approval-network','approval-targets','command-approval-text'];
export async function unitTests(names=UNIT){
  const rows=[];if(!names?.length)names=UNIT;
  for(const name of names){
    let file=path.join(ROOT,'tests',name+'.mjs');
    if(!await fs.stat(file).catch(()=>null)){
      const script=path.join(ROOT,'tests',name+'.ps1');
      if(await fs.stat(script).catch(()=>null)){rows.push(await screenScript(name,script));continue;}
      // 기존 이름이 우선이다. 짧은 시험 이름으로도 같은 이름의 .test.mjs를 찾는다.
      file=path.join(ROOT,'tests',name+'.test.mjs');
      if(name.endsWith('.test')||!await fs.stat(file).catch(()=>null)){rows.push('SKIP 시험 '+name+' · 파일 없음');continue;}
    }
    rows.push(await new Promise(done=>{
      const child=spawn(process.execPath,['--test','--test-reporter=tap',file],{cwd:ROOT,windowsHide:true,env:{...process.env,GEMMA_BRAIN_TEST:'',GEMMA_CHAT_ID:'',GEMMA_INBOX:'',GEMMA_STEP_ROWS:''}});let out='';
      child.stdout.setEncoding('utf8').on('data',chunk=>out+=chunk);child.stderr.resume();
      const timer=setTimeout(()=>child.kill(),240000);child.on('error',error=>{out+=error.message;});
      child.on('close',code=>{clearTimeout(timer);
        const count=key=>/^\d+/.exec(new RegExp('^# '+key+' (\\d+)','m').exec(out)?.[1]||'')?.[0]||'?';
        const broken=[...out.matchAll(/^ {0,4}not ok \d+ - (.+?)(?: # .*)?$/gm)].map(m=>m[1]).filter(text=>!text.endsWith('.mjs')).slice(0,8);
        // 실패한 까닭(오류 글)과 시험이 '알림:'으로 찍은 줄도 적어 둡니다.
        const why=text=>{const at=out.indexOf('- '+text),block=at<0?'':out.slice(at,at+6000).split(/^ *\.\.\.$/m)[0];return (/^( *)error: \|-\n((?:\1  .*\n|\s*\n)+)/m.exec(block)?.[2]||/^ *error: ['"]?(.*?)['"]?$/m.exec(block)?.[1]||'').split('\n').map(line=>line.trim()).filter(Boolean).slice(0,14).map(line=>'        '+line.slice(0,400));};
        const notes=[...out.matchAll(/^# (알림: .+)$/gm)].map(m=>'    '+m[1].slice(0,500)).slice(0,12);
        done([(code===0?'PASS':'FAIL')+' 시험 '+name+' · 통과 '+count('pass')+' · 실패 '+count('fail'),...notes,...broken.flatMap(text=>['    '+text.slice(0,160),...why(text)])].join('\n'));
      });
    }));
  }
  return rows;
}
export function wanted(text){
  const raw=String(text||'').toLowerCase().split(/[\s,]+/).filter(Boolean);
  // "시험:guard-powershell"처럼 적으면 그 시험 파일만 돌립니다.
  const units=raw.filter(word=>/^시험:[\w.-]+$/.test(word)).map(word=>word.slice(3)),words=raw.map(word=>word.startsWith('시험:')?'시험':word);
  const brains=Object.keys(BRAINS).filter(id=>words.includes(id)),tests=Object.keys(TESTS).filter(name=>words.includes(name));
  return {units,legacy:words.includes('예전방식'),brains:brains.length?brains:Object.keys(BRAINS).filter(id=>id!=='로컬우선'),direct:words.includes('직접'),tests:['연결','모델','계정','화면','시험','긴결과'].some(word=>words.includes(word))?['연결','모델','계정','화면','시험','긴결과'].filter(word=>words.includes(word)):words.includes('어려운')?Object.keys(TESTS).filter(name=>TESTS[name].hard||name==='여러파일'):words.includes('실사용')?Object.keys(TESTS).filter(name=>TESTS[name].real):words.includes('바꿔말')?Object.keys(TESTS).filter(name=>TESTS[name].talk):words.includes('다른말')?Object.keys(TESTS).filter(name=>TESTS[name].more):words.includes('셋째말')?Object.keys(TESTS).filter(name=>TESTS[name].third):tests.length?tests:Object.keys(TESTS).filter(name=>!TESTS[name].hard&&!TESTS[name].real&&!TESTS[name].talk&&!TESTS[name].more&&!TESTS[name].third)};
}
// 앱이 채팅을 보낼 때와 똑같이 에이전트를 켭니다.
function rpc(request,{brain,project,legacy=false,minutes=12,onLine=()=>{}}){
  return new Promise(resolve=>{
    const child=spawn(process.execPath,[path.join(ROOT,'agent.mjs'),'--rpc','--project',project],{cwd:ROOT,windowsHide:true,stdio:['pipe','pipe','pipe'],
      env:{...process.env,GEMMA_BRAIN_TEST:brain,GEMMA_BRAIN_TEST_LEGACY:legacy?'1':'',GEMMA_REPAIR_VERIFY:'1',GEMMA_STEP_ROWS:'1',GEMMA_INBOX:''}});
    let out='',tail='',buffer='';
    child.stdin.on('error',()=>{});
    child.stdout.setEncoding('utf8').on('data',chunk=>out+=chunk);
    child.stderr.setEncoding('utf8').on('data',chunk=>{buffer+=chunk;let at;while((at=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,at).trim();buffer=buffer.slice(at+1);if(line){tail=(tail+'\n'+line).slice(-1500);onLine(line);}}});
    const timer=setTimeout(()=>{tail+='\n시험 시간 '+minutes+'분을 넘어 멈춤';child.kill();},minutes*60000);
    child.on('error',error=>{tail+='\n'+error.message;});
    child.on('close',code=>{clearTimeout(timer);let value=null;try{value=JSON.parse(out);}catch{}resolve({code,value,tail});});
    child.stdin.end(JSON.stringify(request));
  });
}
// 직접: 앱을 거치지 않고 같은 구독 CLI에 자기 도구를 준 채 같은 일을 시킵니다(앱을 거친 결과와 비교용, 임시 폴더 안에서만).
async function direct(id,dir,text,minutes=12){
  const run=await (await (await import('./cloud-brain.mjs')).selectedBrain('sub-'+id)).agentLaunch({}),out=path.join(os.tmpdir(),'ppada-direct-'+randomUUID()+'.txt');
  const args=id==='claude'?['-p','--output-format','json','--no-session-persistence','--effort','high','--permission-mode','acceptEdits','--allowedTools',['Read','Write','Edit','Glob','Grep','WebFetch','WebSearch',...['node','ls','cat','head','tail','wc','grep','awk','sed','mkdir','mv','cp','find','sort','python'].map(name=>'Bash('+name+':*)')].join(',')]
    :['exec','--skip-git-repo-check','--ephemeral','-s','workspace-write','-C',dir,'-o',out,'-c','model_reasoning_effort="high"','-'];
  return new Promise(resolve=>{
    const child=spawn(run.command,[...run.args,...args],{cwd:dir,env:run.env,windowsHide:true,stdio:['pipe','pipe','pipe']});let said='',tail='';
    child.stdin.on('error',()=>{});child.stdin.end(text);
    child.stdout.setEncoding('utf8').on('data',chunk=>said+=chunk);child.stderr.setEncoding('utf8').on('data',chunk=>tail=(tail+chunk).slice(-1500));
    const timer=setTimeout(()=>{tail+='\n시험 시간 '+minutes+'분을 넘어 멈춤';child.kill();},minutes*60000);
    child.on('error',error=>{tail+='\n'+error.message;});
    child.on('close',async code=>{clearTimeout(timer);let answer='';
      if(id==='claude')try{answer=String(JSON.parse(said).result||'');}catch{}else answer=await read(out);
      await fs.rm(out,{force:true}).catch(()=>{});resolve({code,value:{answer,complete:code===0,events:[]},tail:tail||said.slice(-500)});});
  });
}
export async function runTests({brains,tests,units=[],legacy=false,direct:alone=false},{resultFile=RESULT,write=true,before=''}={}){
  const title='두뇌 시험 시작'+(legacy?'(비교용 · 2026-12-23 이전 방식)':alone?'(비교용 · 앱을 거치지 않고 CLI에 직접)':'')+' '+new Date().toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' · '+brains.join(', ')+' · '+tests.join(', '),sections=new Map(brains.map(id=>[id,[]])),tailLines=[];
  const whole=()=>[title,...[...sections.values()].flat(),...tailLines].join('\n');
  let writing=Promise.resolve();
  const save=()=>writing=writing.then(()=>write?fs.writeFile(resultFile,before+whole()+'\n','utf8').catch(()=>{}):undefined);
  await save();
  if(tests.includes('화면')||tests.includes('시험')){
    if(tests.includes('화면')){tailLines.push('',...await screenTest());await save();}
    if(tests.includes('시험')){tailLines.push('',...await unitTests(units));await save();}
    if(tests.every(name=>name==='화면'||name==='시험')){tailLines.push('','끝 '+new Date().toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul'}));await save();return whole();}}
  const one=async id=>{
    const lines=sections.get(id);
    lines.push('','## '+id);
    if(tests.includes('연결')){
      if(id==='local')return;
      lines.push('… 연결 하는 중');await save();
      const found=await probe(id,id==='gemini'?{ways:PROBE_WAYS}:{}).catch(error=>['FAIL '+id+' · '+(error.code||'')+' '+error.message]);
      lines.pop();lines.push(...found);await save();
    }
    let handled=tests.includes('연결');
    for(const [word,run] of [['모델',modelTest],['계정',accountTest],['긴결과',longTest]])if(tests.includes(word)){
      handled=true;
      if(id==='local'){lines.push('SKIP '+word+' · 로컬 모델은 해당 없음');continue;}
      const at=lines.length;lines.push('… '+word+' 하는 중');await save();
      const show=async rows=>{lines.splice(at,Infinity,...rows,'… '+word+' 하는 중');await save();};
      const rows=await run(id,show).catch(error=>['FAIL '+word+' · '+(error?.code||'')+' '+String(error?.message||error).slice(0,300)]);
      lines.splice(at,Infinity,...rows);await save();
    }
    if(handled)return;
    if(alone&&!['gpt','claude'].includes(id)){lines.push('SKIP 직접 비교는 ChatGPT와 Claude만 합니다.');await save();return;}
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ppada-brain-test-')),chats={};
    for(const name of tests){
      const test=TESTS[name];
      if(alone&&(test.after||test.files)){lines.push('SKIP '+name+' · 직접 비교에서는 뺌');continue;}
      if(test.after&&!chats[test.after]){lines.push('SKIP '+name+' · 앞 시험('+test.after+')이 필요함');continue;}
      try{await test.prepare?.(dir);}catch(error){if(error.code!=='NO_SAMPLE')throw error;lines.push('SKIP '+name+' · 시험 자료(작업공간\\실사용시험-1222)가 없음');continue;}
      if(!alone)await giveWay();
      const chat=test.after?chats[test.after]:randomUUID(),began=Date.now(),steps=[];
      let asked=0;
      lines.push('… '+name+' 하는 중');await save();
      const {code,value,tail}=alone?await direct(id,dir,test.text):await rpc({method:'ask',id:chat,text:test.text,permission:'auto',...(test.files?{files:test.files(dir)}:{})},{brain:BRAINS[id],project:dir,legacy,onLine:line=>{
        // 사용자에게 묻는 카드가 뜨면 횟수를 세고, 대신 "작업 중지"를 눌러 끝냅니다.
        if(line.startsWith('@ask ')){
          asked++;let card={};try{card=JSON.parse(line.slice(5));}catch{}
          steps.push(((Date.now()-began)/1000).toFixed(1)+'s [질문] '+String(card.question||'').replace(/\s+/g,' ').slice(0,140));
          const inbox=path.join(ROOT,'대화기록','inbox',chat+'.jsonl');
          fs.mkdir(path.dirname(inbox),{recursive:true}).then(()=>fs.appendFile(inbox,JSON.stringify({askId:card.askId,answer:'작업 중지'})+'\n','utf8')).catch(()=>{});
        }
        if(line.startsWith('@progress ')){let text=line.slice(10);try{text=JSON.parse(text);}catch{}steps.push(((Date.now()-began)/1000).toFixed(1)+'s '+String(text).replace(/\s+/g,' ').slice(0,140));}
      }});
      lines.pop();
      chats[name]=chat;
      const result={answer:String(value?.answer||''),events:value?.events||[]};
      let ok=false;try{ok=code===0&&Boolean(value)&&await test.check(result,dir);}catch{}
      lines.push((ok?'PASS ':'FAIL ')+name+' · '+((Date.now()-began)/1000).toFixed(1)+'초 · 완료 표시 '+(value?.complete??'없음')+' · 도구 '+(result.events.map(event=>event.tool+(event.ok?'':'(실패)')).join(',')||'없음')+(asked?' · 사용자에게 물음 '+asked+'번':''));
      lines.push('  답: '+(result.answer.replace(/\s+/g,' ').slice(0,300)||tail.replace(/\s+/g,' ').slice(-500)));
      lines.push(...steps.filter(step=>!/생각하는 중|답변 생성 중|s ◆/.test(step)).slice(0,24).map(step=>'    '+step));
      await save();
    }
    if(!alone)for(const chat of new Set(Object.values(chats)))await rpc({method:'manage',id:chat,text:JSON.stringify({action:'delete',value:''})},{brain:BRAINS[id],project:dir,minutes:1});
    await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:300}).catch(()=>{});
  };
  // 서비스가 서로 다르므로 클라우드 두뇌는 함께 시험하고, 그래픽카드를 쓰는 로컬 모델은 그 뒤에 따로 합니다.
  const guarded=id=>one(id).catch(error=>{sections.get(id).push('FAIL '+id+' · 시험 도구 오류 '+String(error?.stack||error).slice(0,400));});
  await Promise.all(brains.filter(id=>!ON_GPU.includes(id)).map(guarded));
  for(const id of ON_GPU)if(brains.includes(id))await guarded(id);
  tailLines.push('','끝 '+new Date().toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul'}));await save();
  return whole();
}
// 요청의 줄마다(또는 / 로 나눈 것마다) 차례로 시험합니다. 결과는 한 파일에 이어 적습니다.
export async function runAll(list,options={}){
  let done='';
  for(const item of list)done+=await runTests(item,{...options,before:done})+'\n\n';
  return done;
}
// 고친 화면 코드가 적용되려고(재시작-대기.json) 앱이 쉬는 틈을 기다리면, 시험을 잠깐 멈춰 자리를 내줍니다. 회의가 재시작을 막는 중이면 기다려도 소용없으므로 바로 이어 갑니다.
export async function giveWay({root=ROOT,limit=15*60000,every=3000}={}){
  const file=path.join(root,'작업로그','자가수정','재시작-대기.json'),until=Date.now()+limit;
  while(Date.now()<until&&await fs.stat(file).then(()=>true,()=>false)){
    if(await (await import('./room-activity.mjs')).hasActiveRoomActivity(path.join(root,'작업로그','채팅방')).catch(()=>false))return;
    await new Promise(done=>setTimeout(done,every));
  }
}
const RUNNING=path.join(LOGS,'두뇌시험-진행중.txt');
async function running(){
  const info=await fs.stat(RUNNING).catch(()=>null);if(!info||Date.now()-info.mtimeMs>6*3600000)return false;
  const pid=Number(await read(RUNNING));if(!pid)return false;
  try{process.kill(pid,0);return true;}catch(error){return error.code==='EPERM';}
}
// 앱의 1분 점검이 부릅니다. 요청 파일이 있으면 지우고, 점검과 따로 도는 프로그램으로 시험을 시작합니다. 앞 시험이 도는 중이면 끝난 뒤에 시작합니다.
export async function startIfAsked(){
  const text=await fs.readFile(ASK,'utf8').catch(()=>null);
  if(text===null||await running())return false;
  await fs.rm(ASK,{force:true});
  const lines=text.replace(/^\ufeff/,'').split(/\r?\n|\//).map(line=>line.trim()).filter(Boolean);
  spawn(process.execPath,[fileURLToPath(import.meta.url),'run',lines.join(' / ')||'모두'],{cwd:ROOT,detached:true,windowsHide:true,stdio:'ignore',env:{...process.env,GEMMA_CHAT_ID:'',GEMMA_INBOX:''}}).unref();
  return true;
}
if(process.argv[2]==='run'&&process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  await fs.writeFile(RUNNING,String(process.pid),'utf8').catch(()=>{});
  try{
    const text=await runAll(process.argv.slice(3).filter(word=>word!=='--print').join(' ').split('/').map(wanted));
    // 결과 파일은 하나라 다음 시험이 덮어씁니다. 여러 작업이 번갈아 시험해도 잃지 않게 한 벌씩 따로 남깁니다(최근 40개).
    const kept=path.join(LOGS,'두뇌시험기록'),stamp=new Date(Date.now()+9*3600000).toISOString().slice(0,19).replace(/[T:]/g,'-');
    await fs.mkdir(kept,{recursive:true}).then(()=>fs.writeFile(path.join(kept,stamp+'.txt'),text,'utf8')).catch(()=>{});
    for(const old of (await fs.readdir(kept).catch(()=>[])).filter(name=>name.endsWith('.txt')).sort().slice(0,-40))await fs.rm(path.join(kept,old),{force:true}).catch(()=>{});
    if(process.stdout.isTTY||process.argv.includes('--print'))console.log(text);
  }finally{await fs.rm(RUNNING,{force:true}).catch(()=>{});}
}
