import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {roomPhotos} from './browser-room.mjs';
export async function nativeReply({name,prompt,photos=[],roomModel,relayQuestions=false}){
 if(!['Gemini','Claude','ChatGPT'].includes(name)||typeof prompt!=='string'||!prompt.trim())throw Error('앱 요청을 확인하세요.');
 await roomPhotos(photos,true);
 const script=fileURLToPath(new URL('./native-room.ps1',import.meta.url));
 const exe=process.env.SystemRoot+'\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
 return new Promise((resolve,reject)=>{
  const proc=spawn(exe,['-NoProfile','-NonInteractive','-STA','-File',script],{windowsHide:true,stdio:['pipe','pipe','pipe']});
  let out='',pending='';
  proc.stdout.setEncoding('utf8').on('data',part=>out+=part);
  proc.stderr.setEncoding('utf8').on('data',part=>{
   pending+=part;
   const lines=pending.split(/\r?\n/);pending=lines.pop();
   for(const line of lines)if(/^@roomGenerating (on|off)$/.test(line)||/^@roomQuestion [a-f0-9]{32} (?:\{.{1,24000}\}|done)$/.test(line))process.stderr.write(line+'\n');
  });
  proc.on('error',()=>reject(Object.assign(Error(name+' 앱 연결 도구를 시작하지 못했습니다.'),{beforeSend:true})));
  proc.stdin.on('error',()=>{});
  proc.on('close',()=>{
   process.stderr.write('@roomGenerating off\n');
   let result;
   try{result=JSON.parse(out.replace(/^\uFEFF/,''));}catch{return reject(Error(name+' 앱 연결 도구를 확인하세요. 웹으로 재전송하지 않았습니다.'));}
   if(result.error||!result.answer?.trim())reject(Object.assign(Error(name+' · '+(result.error||'앱 응답이 없습니다.')),{beforeSend:result.beforeSend===true}));
   else resolve(result.answer.trim());
  });
  proc.stdin.end(JSON.stringify({name,prompt,photos,roomModel,relayQuestions}),'utf8');
 });
}
