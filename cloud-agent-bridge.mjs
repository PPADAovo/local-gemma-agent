// 클라우드 AI(구독 CLI)와 이 앱을 잇는 다리 (2026-12-23, 초안: 제미나이, 검토·수정: Claude).
// CLI가 이 파일을 MCP 서버로 켜면, 도구 목록 묻기와 도구 부르기를 앱 본체(127.0.0.1)로 그대로 넘기고 결과를 돌려줍니다.
// 여기서는 아무것도 실행하지 않습니다. 실행·승인·백업·기록은 모두 앱 본체가 합니다.
import http from 'node:http';

const base=process.env.PPADA_BRIDGE_URL?new URL(process.env.PPADA_BRIDGE_URL):null;
const token=process.env.PPADA_BRIDGE_TOKEN||'';
if(!base||!token||base.hostname!=='127.0.0.1'){process.stderr.write('PPADA 연결 정보가 없습니다.\n');process.exit(1);}

const open=new Set();
const send=message=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...message})+'\n');

// 사용자의 승인을 기다리는 도구는 오래 걸릴 수 있어 시간 제한을 두지 않습니다(fetch는 5분에 끊깁니다).
function ask(route,payload){
  return new Promise((resolve,reject)=>{
    const body=Buffer.from(JSON.stringify(payload??{}),'utf8');
    const request=http.request({hostname:base.hostname,port:base.port,path:route,method:'POST',agent:false,
      headers:{'content-type':'application/json; charset=utf-8','content-length':body.length,'x-ppada-token':token}},response=>{
      const chunks=[];
      response.on('data',chunk=>chunks.push(chunk));
      response.on('error',error=>{open.delete(request);reject(error);});
      response.on('end',()=>{
        open.delete(request);
        const text=Buffer.concat(chunks).toString('utf8');
        if(response.statusCode!==200)return reject(Error('앱 응답 '+response.statusCode+' '+text.slice(0,200)));
        try{resolve(JSON.parse(text));}catch(error){reject(error);}
      });
    });
    open.add(request);
    request.setTimeout(0);
    request.on('socket',socket=>{socket.setTimeout(0);socket.setKeepAlive(true,30000);});
    request.on('error',error=>{open.delete(request);reject(error);});
    request.end(body);
  });
}

async function handle(message){
  const {id,method,params}=message||{};
  if(id===undefined||id===null)return;              // 알림에는 답하지 않습니다.
  if(typeof method!=='string')return;               // 우리가 보낸 요청이 없으므로 응답은 무시합니다.
  try{
    if(method==='initialize')return send({id,result:{protocolVersion:params?.protocolVersion||'2025-06-18',capabilities:{tools:{}},
      serverInfo:{name:'ppada',version:'1.0.0'}}});
    if(method==='ping')return send({id,result:{}});
    if(method==='tools/list')return send({id,result:await ask('/tools/list',{})});
    if(method==='tools/call')return send({id,result:await ask('/tools/call',{name:params?.name,arguments:params?.arguments})});
    send({id,error:{code:-32601,message:'Method not found: '+method}});
  }catch(error){
    // 도구 실패로 돌려줘야 모델이 이유를 읽고 이어 갈 수 있습니다.
    if(method==='tools/call')return send({id,result:{isError:true,content:[{type:'text',text:'앱과의 연결이 끊겨 실행하지 못했습니다. '+String(error?.message||error).slice(0,200)}]}});
    send({id,error:{code:-32603,message:String(error?.message||error).slice(0,300)}});
  }
}

let buffer='';
process.stdin.setEncoding('utf8');
process.stdin.on('data',chunk=>{
  buffer+=chunk;
  let at;
  while((at=buffer.indexOf('\n'))>=0){
    const line=buffer.slice(0,at).trim();buffer=buffer.slice(at+1);
    if(!line)continue;
    let message;try{message=JSON.parse(line);}catch{continue;}
    for(const one of Array.isArray(message)?message:[message])void handle(one);
  }
});
// CLI가 끝나면 함께 끝납니다. 남은 요청을 끊어야 본체도 기다리지 않습니다.
const quit=()=>{for(const request of open)request.destroy();process.exit(0);};
process.stdin.on('end',quit);process.stdin.on('close',quit);process.stdin.on('error',quit);process.stdout.on('error',quit);
