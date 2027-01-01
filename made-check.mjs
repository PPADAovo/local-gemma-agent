// 에이전트가 만든 영상·그림을 앱이 직접 재고, 시사회에서 볼 장면 사진을 만듭니다. (측정 초안: 제미나이, 검토·재구성: Claude)
// 2026-12-24 회의실 099: 소리가 없고 화면이 거의 멈춘 1분 영상이 글로 된 보고만 보고 "다 됐습니다"로 끝났습니다.
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const VIDEO=/\.(?:mp4|mov|mkv|webm|avi|wmv)$/i,PICTURE=/\.(?:png|jpe?g|webp)$/i;
function defaultRun(cmd,args,timeout=240000){
  return new Promise(resolve=>{
    const child=spawn(cmd,args,{windowsHide:true,stdio:['ignore','pipe','pipe']});
    let stdout='',stderr='';
    const timer=setTimeout(()=>child.kill(),timeout);
    child.stdout.on('data',d=>{stdout+=d;});child.stderr.on('data',d=>{stderr=(stderr+d).slice(-6_000_000);});
    child.on('error',error=>{clearTimeout(timer);resolve({code:-1,stdout,stderr:String(error?.message||error)});});
    child.on('close',code=>{clearTimeout(timer);resolve({code,stdout,stderr});});
  });
}
const median=list=>{const s=[...list].sort((a,b)=>a-b);return s.length?s.length%2?s[s.length>>1]:(s[s.length/2-1]+s[s.length/2])/2:0;};
const sum=(text,re)=>[...text.matchAll(re)].reduce((n,m)=>n+Number(m[1]),0);
const round=n=>Math.round(n*100)/100;

// 앞뒤 화면 차이(2fps)로 장면이 바뀌는 곳을 찾습니다. 비슷한 색의 장면끼리는 차이가 작아, 둘레보다 훨씬 큰 값도 전환으로 봅니다.
export function cutsOf(diffs){
  return diffs.flatMap((d,i)=>{
    const around=median(diffs.slice(Math.max(0,i-6),i+7).filter((_,k,a)=>a.length>1));
    return d>=30||d>=12&&d>=around*5?[i]:[];
  });
}
// 한두 장만 화면이 깨지거나 번쩍이는 곳(초)입니다. 앞뒤는 조용한데 0.12초 안에 큰 변화가 두 번 있으면 전환이 아니라 깨진 화면입니다.
export function flashesOf(diffs,fps){
  const near=Math.max(2,Math.round(fps*0.12)),calm=Math.max(2,Math.round(fps*0.07)),found=[];
  for(let i=calm;i<diffs.length;i++){
    if(diffs[i]<4)continue;
    let j=-1;for(let k=i+1;k<=i+near&&k<diffs.length;k++)if(diffs[k]>=4)j=k;
    const quiet=list=>list.length>0&&list.every(d=>d<2);
    if(j>0&&quiet(diffs.slice(i-calm,i))&&quiet(diffs.slice(j+1,j+1+calm))&&Math.min(diffs[i],diffs[j])*3>=Math.max(diffs[i],diffs[j])){found.push(round((i+1)/fps));i=j;}
  }
  return found;
}
export async function measureVideo(file,{run=defaultRun}={}){
  const probe=JSON.parse((await run('ffprobe',['-v','error','-print_format','json','-show_format','-show_streams',file])).stdout||'{}');
  const video=(probe.streams??[]).find(s=>s.codec_type==='video'),audio=(probe.streams??[]).find(s=>s.codec_type==='audio');
  if(!video)throw Error('영상으로 열리지 않습니다.');
  const [n,d]=String(video.avg_frame_rate||'0/1').split('/').map(Number);
  const seconds=round(Number(probe.format?.duration||video.duration||0));
  const facts={file,width:Number(video.width),height:Number(video.height),fps:d?round(n/d):0,seconds,hasAudio:!!audio,lufs:null,silentSeconds:0};
  if(audio){
    const heard=(await run('ffmpeg',['-hide_banner','-nostats','-i',file,'-vn','-af','silencedetect=noise=-45dB:d=1.5,ebur128','-f','null','-'])).stderr;
    const loud=[...heard.matchAll(/I:\s*(-?[\d.]+|-inf)\s*LUFS/g)].at(-1)?.[1];
    facts.lufs=loud===undefined||loud==='-inf'?-70:Number(loud);
    facts.silentSeconds=round(sum(heard,/silence_duration:\s*([\d.]+)/g));
  }
  // 4K 영상을 여러 번 풀지 않게 한 번에 잽니다.
  const seen=(await run('ffmpeg',['-hide_banner','-nostats','-i',file,'-an','-vf','fps=2,scale=320:-2,blackdetect=d=1:pix_th=0.08,tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG','-f','null','-'])).stderr;
  const each=(await run('ffmpeg',['-hide_banner','-nostats','-i',file,'-an','-vf','scale=160:-2:flags=area,tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG','-fps_mode','passthrough','-f','null','-'])).stderr;
  facts.flashes=flashesOf([...each.matchAll(/signalstats\.YAVG=([\d.]+(?:e[-+]?\d+)?)/gi)].map(m=>Number(m[1])),facts.fps||30);
  const diffs=[...seen.matchAll(/signalstats\.YAVG=([\d.]+(?:e[-+]?\d+)?)/gi)].map(m=>Number(m[1]));
  const cuts=cutsOf(diffs),calm=diffs.filter((_,i)=>!cuts.includes(i));
  facts.blackSeconds=round(sum(seen,/black_duration:\s*([\d.]+)/g));
  facts.frozenSeconds=round(calm.filter(x=>x<0.12).length/2);
  facts.driftSeconds=round(calm.filter(x=>x<2.5).length/2);
  facts.motion=round(median(calm));
  const edges=[0,...cuts.map(i=>round((i+1)/2)),seconds].filter((t,i,a)=>!i||t-a[i-1]>=0.5);
  facts.shots=edges.slice(1).map((end,i)=>[edges[i],end]);
  return facts;
}
export function askedSeconds(request){
  const text=String(request||'');
  const both=text.match(/(\d+)\s*분\s*(\d+)\s*초/),min=text.match(/(\d+)\s*분(?!\s*(?:안|이내|전|후|뒤|만에))/),sec=text.match(/(\d+)\s*초(?!\s*(?:안|이내|전|후|뒤|만에|마다|에\s*한))/);
  return both?Number(both[1])*60+Number(both[2]):min?Number(min[1])*60:sec?Number(sec[1]):0;
}
export function videoIssues(facts,request=''){
  const issues=[],want=askedSeconds(request);
  if(want&&Math.abs(facts.seconds-want)/want>0.05)issues.push('길이가 '+facts.seconds+'초입니다. 부탁한 길이('+want+'초)에 맞추세요.');
  // 크기와 방향도 부탁한 대로인지 봅니다. 가로세로를 말하지 않았으면 쇼츠가 아닌 한 가로입니다.
  const text=String(request),tall=/쇼츠|숏츠|숏폼|릴스|세로|9\s*[:대]\s*16/.test(text)&&!/가로\s*(?:영상|화면|로)|16\s*[:대]\s*9/.test(text),long=Math.max(facts.width||0,facts.height||0);
  if(facts.width&&(facts.height>facts.width)!==tall)issues.push(facts.width+'x'+facts.height+' '+(tall?'가로':'세로')+' 화면입니다. '+(tall?'세로':'가로')+' 화면으로 만드세요.');
  if(long&&/4\s*k(?![a-z])|2160|uhd/i.test(text)&&long<3840)issues.push('4K로 부탁했는데 '+facts.width+'x'+facts.height+'입니다.');
  const rate=Number(text.match(/(\d{2,3})\s*(?:fps|프레임)/i)?.[1]||0);
  if(rate&&facts.fps&&facts.fps<rate-1)issues.push(rate+'프레임으로 부탁했는데 '+facts.fps+'프레임입니다.');
  if(!/무음|소리\s*(?:는\s*)?(?:없이|빼)|음악\s*(?:은\s*)?(?:없이|빼)/.test(request)){
    if(!facts.hasAudio)issues.push('소리가 전혀 없습니다. 분위기에 맞는 배경음악과 화면 동작에 맞는 효과음을 넣으세요.');
    else{
      if(facts.lufs<-24)issues.push('소리가 너무 작습니다('+facts.lufs+' LUFS). 유튜브 기준인 -14 LUFS 안팎으로 맞추세요.');
      if(facts.silentSeconds>3)issues.push('소리가 끊긴 곳이 모두 '+facts.silentSeconds+'초입니다. 끊기지 않게 채우세요.');
    }
  }
  if(facts.blackSeconds>=1)issues.push('검은 화면이 '+facts.blackSeconds+'초 있습니다.');
  if(facts.flashes?.length)issues.push('화면이 한순간 깨지거나 번쩍입니다: '+facts.flashes.slice(0,6).join('초, ')+'초. 그 구간을 다시 녹화하세요.');
  if(facts.frozenSeconds>=Math.max(3,facts.seconds*0.1))issues.push('완전히 멈춘 화면이 모두 '+facts.frozenSeconds+'초입니다.');
  if(facts.seconds>=10&&facts.driftSeconds>=facts.seconds*0.35)issues.push('화면이 거의 움직이지 않는 시간이 '+facts.driftSeconds+'초입니다(전체 '+facts.seconds+'초, 3분의 1 아래여야 함). 장면마다 다 보여 준 뒤 멈춰 있는 시간을 1.5초 안으로 줄이고, 그림을 천천히 밀기만 하지 말고 입력, 누르기, 넘기기 같은 실제 동작을 넣으세요.');
  return issues;
}
// 장면마다 한 줄, 그 장면의 처음부터 끝까지 다섯 장. 같은 줄의 그림이 똑같으면 아무 일도 일어나지 않는 장면입니다.
export function sheetPlan(facts,perSheet=5){
  let shots=facts.shots?.length?facts.shots:[[0,facts.seconds]];
  // 장면이 하나로 이어지거나 너무 길면 6초씩 나눠 봅니다.
  shots=shots.flatMap(([a,b])=>{const n=Math.max(1,Math.ceil((b-a)/9));return Array.from({length:n},(_,i)=>[round(a+(b-a)*i/n),round(a+(b-a)*(i+1)/n)]);});
  if(shots.length>15){const step=facts.seconds/15;shots=Array.from({length:15},(_,i)=>[round(i*step),round((i+1)*step)]);}
  const rows=shots.map(([a,b])=>({from:a,to:b,times:[0.06,0.28,0.5,0.72,0.94].map(k=>round(Math.min(facts.seconds-0.1,a+(b-a)*k)))}));
  const sheets=[];for(let i=0;i<rows.length;i+=perSheet)sheets.push(rows.slice(i,i+perSheet));
  return sheets;
}
async function drawSheet(file,rows,out,run){
  const times=rows.flatMap(r=>r.times);
  const inputs=times.flatMap(t=>['-ss',String(t),'-i',file]);
  const parts=times.map((_,i)=>'['+i+':v]trim=end_frame=1,scale=400:226:force_original_aspect_ratio=decrease,pad=400:226:(ow-iw)/2:(oh-ih)/2:black,setsar=1[p'+i+']');
  const layout=times.map((_,i)=>(i%5)*406+'_'+Math.floor(i/5)*232).join('|');
  const made=await run('ffmpeg',['-y','-v','error',...inputs,'-filter_complex',parts.join(';')+';'+times.map((_,i)=>'[p'+i+']').join('')+'xstack=inputs='+times.length+':layout='+layout+':fill=white[o]','-map','[o]','-frames:v','1',out]);
  return made.code===0;
}
async function newFiles(dirs,since){
  const found=[];
  async function walk(dir,depth){
    for(const entry of await fs.readdir(dir,{withFileTypes:true}).catch(()=>[])){
      if(found.length>4000)return;
      const file=path.join(dir,entry.name);
      if(entry.isDirectory()){if(depth<4&&!/^(?:node_modules|\.git|Adobe Premiere Pro|복구기록|_to_delete)/i.test(entry.name))await walk(file,depth+1);continue;}
      if(!entry.isFile()||!VIDEO.test(entry.name)&&!PICTURE.test(entry.name))continue;
      const stat=await fs.stat(file).catch(()=>null);
      if(stat&&stat.mtimeMs>=since-2000&&stat.size>10000)found.push({file,size:stat.size,at:stat.mtimeMs});
    }
  }
  for(const dir of dirs)await walk(dir,0);
  return found;
}
// 답에 적은 파일을 먼저 보고, 없으면 방금 만든 것 가운데 가장 긴 영상을 완성본으로 봅니다(장면 조각은 짧습니다).
export async function findMade({answer='',since=0,dirs=[],video=true},{run=defaultRun}={}){
  const fresh=await newFiles(dirs,since),type=video?VIDEO:PICTURE,text=String(answer).replaceAll('/','\\').toLowerCase();
  const pool=fresh.filter(x=>type.test(x.file)),said=pool.filter(x=>text.includes(path.basename(x.file).toLowerCase()));
  if(!video)return said.slice(0,4).map(x=>x.file);
  let best=null;
  for(const item of (said.length?said:pool).sort((a,b)=>b.size-a.size).slice(0,12)){
    const seconds=Number((await run('ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0',item.file])).stdout)||0;
    if(!best||seconds>best.seconds+1||Math.abs(seconds-best.seconds)<=1&&item.at>best.at)best={...item,seconds};
  }
  return best?[best.file]:[];
}
// 음악과 효과음을 어디서 구했는지 적은 음원출처.md를 봅니다. 찾아서 넣으라는데 합성음이나 예전 소리를 재활용하면 지적합니다.
async function soundNote(file,since){
  let best=null;
  for(const dir of [path.dirname(file),...(await fs.readdir(path.dirname(file),{withFileTypes:true}).catch(()=>[])).filter(x=>x.isDirectory()).map(x=>path.join(path.dirname(file),x.name))]){
    const note=path.join(dir,'음원출처.md'),stat=await fs.stat(note).catch(()=>null);
    if(stat&&(!best||stat.mtimeMs>best.at))best={at:stat.mtimeMs,text:await fs.readFile(note,'utf8')};
  }
  return best?best.text:'';
}
export function soundIssues(note,request=''){
  if(!/(?:노래|음악|음원|효과음|브금|bgm)/i.test(request)||/무음|소리\s*(?:는\s*)?(?:없이|빼)/.test(request))return [];
  if(!note.trim())return ['음악과 효과음을 어디서 받았고 써도 되는지 적은 음원출처.md가 없습니다. 실제 음원을 찾아 받고 파일마다 받은 주소와 이용 조건을 적으세요.'];
  const issues=[],part=note.split('\n').filter(l=>/효과음|클릭|탭|입력|팝|스침|알림/.test(l)).join('\n');
  if(/합성|자체\s*(?:제작|효과음)|직접\s*(?:만든|만들)|effects\.mjs|make-sound|이전\s*작업|재활용/.test(part||note)&&!/https?:\/\//.test(part))issues.push('효과음을 찾지 않고 합성한 소리나 예전 소리를 썼습니다. 무료 효과음 사이트에서 실제 효과음을 받아 넣고, 파일마다 받은 주소와 이용 조건을 적으세요.');
  if(/다운로드\s*위치(?:는|를)?\s*확인\s*못|출처(?:는|를)?\s*확인\s*못/.test(note))issues.push('어디서 받았는지 모르는 음악을 썼습니다. 영상 분위기에 맞는 곡을 배포처에서 새로 찾아 받으세요.');
  return issues;
}
export async function checkMade({key,answer,since,request='',video=true},{run=defaultRun,root=fileURLToPath(new URL('.',import.meta.url))}={}){
  if(!/^[0-9a-f-]{36}$/i.test(String(key)))throw Error('회의실 번호가 잘못되었습니다.');
  const files=await findMade({answer,since,video,dirs:[path.join(root,'작업공간')]},{run});
  if(!files.length)return {file:'',facts:'',issues:[video?'완성된 영상 파일을 찾지 못했습니다. 처음부터 끝까지 이어진 영상 파일 하나로 내보내고 그 경로를 답에 적으세요.':'완성된 그림 파일을 찾지 못했습니다. 결과를 그림 파일로 내보내고 그 경로를 답에 적으세요.'],sheets:[],guide:''};
  const album=path.join(root,'대화기록','사진',key);
  await fs.mkdir(album,{recursive:true});
  const photo=()=>path.join(album,'room-'+randomBytes(16).toString('hex')+'.png');
  const sheets=[];
  if(!video){
    for(const file of files){const out=photo();if((await run('ffmpeg',['-y','-v','error','-i',file,'-vf',"scale='min(1600,iw)':-2",'-frames:v','1',out])).code===0)sheets.push(out);}
    return {file:files[0],facts:files.map(f=>path.basename(f)).join(', '),issues:sheets.length?[]:['그림 파일이 열리지 않습니다.'],sheets,guide:'첨부 사진은 완성본입니다.'};
  }
  const facts=await measureVideo(files[0],{run}),plan=sheetPlan(facts);
  const lines=[],note=await soundNote(files[0],since);
  for(const rows of plan){
    const out=photo();
    if(!await drawSheet(files[0],rows,out,run))continue;
    sheets.push(out);
    lines.push('사진 '+sheets.length+': '+rows.map((r,i)=>(i+1)+'번째 줄 '+r.from+'~'+r.to+'초').join(', '));
  }
  return {file:files[0],issues:[...videoIssues(facts,request),...soundIssues(note,request)],sheets,
    facts:facts.width+'x'+facts.height+', '+facts.fps+'fps, '+facts.seconds+'초, 장면 '+facts.shots.length+'개, '+(facts.hasAudio?'소리 '+facts.lufs+' LUFS(끊긴 시간 '+facts.silentSeconds+'초)':'소리 없음')+', 거의 멈춘 시간 '+facts.driftSeconds+'초'+(note?'\n음원과 재료의 출처 기록(길어서 줄인 것이니, 여기 안 보인다고 빠졌다고 하지 마세요): '+[...new Set(note.split('\n').map(l=>l.replace(/\s+/g,' ').trim()).filter(l=>l&&!/^\|/.test(l)))].join(' / ').slice(0,3200):''),
    guide:'첨부 사진은 영상에서 뽑은 장면입니다. 한 줄이 한 장면이고, 왼쪽에서 오른쪽으로 시간이 흐릅니다. 같은 줄의 다섯 칸이 거의 같으면 그 장면에서는 아무 일도 일어나지 않는 것입니다.\n'+lines.join('\n')};
}

// 직접 실행: node made-check.mjs 영상.mp4 ["부탁한 말"]  → 측정값과 고칠 점을 말하고, 영상 옆에 장면 사진(영상이름-장면1.png …)을 만듭니다.
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const file=path.resolve(process.argv[2]||''),facts=await measureVideo(file),issues=videoIssues(facts,process.argv[3]||'');
    console.log(facts.width+'x'+facts.height+' '+facts.fps+'fps '+facts.seconds+'초, 장면 '+facts.shots.length+'개, '+(facts.hasAudio?facts.lufs+' LUFS':'소리 없음')+', 거의 멈춘 시간 '+facts.driftSeconds+'초');
    console.log(issues.length?'고칠 점:\n- '+issues.join('\n- '):'측정에서 걸린 것이 없습니다. 장면 사진을 직접 보고 확인하세요.');
    for(const [i,rows] of sheetPlan(facts).entries()){const out=file.replace(/\.[^.]+$/,'')+'-장면'+(i+1)+'.png';if(await drawSheet(file,rows,out,defaultRun))console.log('장면 사진: '+out+' ('+rows.map(r=>r.from+'~'+r.to+'초').join(', ')+')');}
  }catch(error){console.error('[오류] '+(error?.message||error));process.exitCode=1;}
}
