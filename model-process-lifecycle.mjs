import {execFile,execFileSync} from 'node:child_process';
// Kill descendants before the parent on Windows (.cmd and CLI launchers spawn children).
export async function stopModelProcess(child,{platform=process.platform,run=execFile}={}){
  if(!child)return;
  if(platform==='win32' && Number.isInteger(child.pid) && child.pid>0){
    try{await new Promise(resolve=>run('taskkill.exe',['/T','/F','/PID',String(child.pid)],{windowsHide:true,timeout:5000},error=>{if(error)try{child.kill();}catch{}resolve();}));}catch{try{child.kill();}catch{}}
  }else try{child.kill();}catch{}
}
export function stopModelProcessSync(child,{platform=process.platform,run=execFileSync}={}){
  if(!child)return;
  if(platform==='win32'&&Number.isInteger(child.pid)&&child.pid>0){try{run('taskkill.exe',['/T','/F','/PID',String(child.pid)],{windowsHide:true,stdio:'ignore',timeout:2000});return;}catch{}}
  try{child.kill();}catch{}
}
export function watchModelProcess(child,{signal,deadline}={},maxMs,onCancel){
  const state={error:null,dispose:()=>{clearTimeout(timer);signal?.removeEventListener('abort',cancel);}};
  const remaining=Number.isFinite(deadline)?deadline-Date.now():Infinity;
  const deadlineTimer=Number.isFinite(deadline)&&remaining<=maxMs;
  const cancel=()=>{if(state.error)return;const expired=deadlineTimer||Number.isFinite(deadline)&&Date.now()>=deadline;state.error=signal?.reason??Object.assign(Error(expired?'작업 시간 제한에 도달했습니다.':'모델 응답 대기 한도를 넘었습니다.'),{code:expired?'TASK_DEADLINE':'MODEL_RESPONSE_TIMEOUT'});state.dispose();void stopModelProcess(child).finally(()=>onCancel(state.error));};
  const left=Math.min(maxMs,remaining);
  const timer=Number.isFinite(left)?setTimeout(cancel,Math.max(0,Math.ceil(left))):null;
  signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
  return state;
}
// onLine을 주면 끝나기를 기다리지 않고 표준 출력을 한 줄씩 바로 알려 줍니다. 결과로 돌려주는 stdout은 그대로입니다.
export function execModelProcess(file,args,{signal,deadline,timeout=300000,onLine,redirectedLaunch=false,...options}={},input){
  signal?.throwIfAborted();
  if(Number.isFinite(deadline)&&deadline<=Date.now())throw Object.assign(Error('작업 시간 제한에 도달했습니다.'),{code:'TASK_DEADLINE'});
  return new Promise((resolve,reject)=>{
    // 시간 한도로 끊을 때는 그때까지 받은 출력도 오류에 담아, 찾기 명령처럼 중간 결과가 쓸모 있는 곳에서 쓰게 합니다(2026-12-23).
    let guard,got='',noise='';
    const cut=error=>reject(error?.code==='MODEL_RESPONSE_TIMEOUT'?Object.assign(error,{stdout:got,stderr:noise}):error);
    const child=execFile(file,args,{windowsHide:true,...options,timeout:0},(error,stdout,stderr)=>{
      guard?.dispose();if(guard?.error)return cut(guard.error);
      if(error)return reject(Object.assign(error,{stdout,stderr}));resolve({stdout,stderr});
    });
    // 출력과 오류를 별도 파일로 보낸 백그라운드 서버가 상속한 파이프 때문에
    // PowerShell이 이미 종료된 뒤에도 close가 오지 않을 때만 읽기 쪽을 정리합니다.
    if(redirectedLaunch){
      let drain;
      child.once('exit',()=>{
        drain=setTimeout(()=>{child.stdout?.destroy();child.stderr?.destroy();},800);
        drain.unref();
      });
      child.once('close',()=>clearTimeout(drain));
    }
    child.stdout?.on('data',chunk=>{if(got.length<4e6)got+=chunk;});
    child.stderr?.on('data',chunk=>{if(noise.length<1e6)noise+=chunk;});
    if(onLine){
      let rest='';
      child.stdout?.on('data',chunk=>{
        const rows=(rest+chunk).split('\n');rest=rows.pop();
        for(const row of rows)try{onLine(row);}catch{}
      });
    }
    guard=watchModelProcess(child,{signal,deadline},timeout,cut);
    child.stdin?.on('error',()=>{});child.stdin?.end(input,'utf8');
  });
}
