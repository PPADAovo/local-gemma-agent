// 클라우드 AI가 로컬 채팅의 두뇌일 때 쓰는 길 (2026-12-23, 초안: 제미나이, 검토·수정: Claude).
// 예전에는 걸음마다 CLI를 새로 켜고, 도구를 모두 끈 채 "다음 행동 하나를 JSON으로만" 답하게 했습니다.
// 그래서 생각이 매번 끊기고, 화면 그림을 못 보고, 따옴표가 많은 글에서 JSON이 깨졌습니다("개멍청해서 아무것도 못함").
// 이제 작업 하나에 CLI를 한 번만 켜 두고, 모델이 자기 방식으로 끝까지 이어서 일하게 합니다. 손발은 이 앱의 도구만 줍니다.
//
// 코어(autonomous-core)와의 약속은 그대로입니다: step({messages,tools}) → {content,tool_calls}.
// 모델이 도구를 부르면 그 호출을 붙잡아 두고 코어에 넘기고, 코어가 실행한 결과가 다음 step의 messages로 오면 모델에게 풀어 줍니다.
// 실행·승인·백업·기록은 전부 코어와 실행기가 하므로 안전 규칙은 바뀌지 않습니다.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomBytes,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {stopModelProcess} from './model-process-lifecycle.mjs';
import {checkGeminiWarning} from './cli-policy.mjs';

const BRIDGE=fileURLToPath(new URL('./cloud-agent-bridge.mjs',import.meta.url));
const NAMES={claude:'Claude',gpt:'ChatGPT',gemini:'Gemini'};
const GATHER_MS=40;          // 모델이 한꺼번에 부른 도구를 함께 받는 시간
const IDLE_MS=15*60*1000;    // 모델이 아무 소식도 없을 때 기다리는 한도(도구를 실행하는 동안은 세지 않음)
const ARG_LIMIT=20000;       // Windows 명령줄은 32,767자까지라 지침이 길면 파일로 넘깁니다

const mime=data=>data.startsWith('iVBOR')?'image/png':data.startsWith('R0lG')?'image/gif':data.startsWith('UklG')?'image/webp':'image/jpeg';
const text=value=>typeof value==='string'?value:Array.isArray(value)?value.map(part=>typeof part==='string'?part:part?.text||'').filter(Boolean).join('\n'):value==null?'':String(value);
const toml=value=>JSON.stringify(String(value)).replace(/\u007f/g,'\\u007F'); // TOML 기본 문자열은 JSON 문자열과 같은 이스케이프를 씁니다.

// 입력 형식을 어느 서비스나 받아들이는 모양으로 단순하게 합니다(Gemini는 type 여러 개를 받지 않음).
export function plainSchema(schema,depth=0){
  if(!schema||typeof schema!=='object'||Array.isArray(schema)||depth>12)return {type:'string'};
  const kinds=(Array.isArray(schema.type)?schema.type:[schema.type]).filter(Boolean);
  const type=kinds.find(kind=>kind==='array'||kind==='object')||kinds.find(kind=>kind!=='null')||(schema.properties?'object':schema.enum?'string':'string');
  const out={type};
  if(schema.description)out.description=String(schema.description);
  if(Array.isArray(schema.enum)&&schema.enum.every(value=>typeof value==='string'))out.enum=[...schema.enum];
  if(type==='array')out.items=plainSchema(schema.items||{type:'string'},depth+1);
  if(type==='object'){
    out.properties=Object.fromEntries(Object.entries(schema.properties||{}).map(([key,value])=>[key,plainSchema(value,depth+1)]));
    const required=(Array.isArray(schema.required)?schema.required:[]).filter(key=>Object.hasOwn(out.properties,key));
    if(required.length)out.required=required;
  }
  return out;
}
// 조회만 하는 도구라고 알려 주면 모델이 여러 개를 한꺼번에 부릅니다.
const LOOKUPS=new Set(['list','read','find_file','web_search','web_read','windows','installed_apps','discover_tools','skill','calc','read_tool_result','plugin_list','schedule_list','service_search']);
const toolList=tools=>(tools||[]).map(tool=>tool?.function||tool).filter(tool=>tool?.name).map(tool=>({
  name:String(tool.name),description:String(tool.description||''),inputSchema:plainSchema({type:'object',...(tool.parameters||{})}),
  ...(LOOKUPS.has(tool.name)?{annotations:{readOnlyHint:true}}:{})}));

// CLI마다 모델에게 보여 주는 도구 결과의 크기에 한도가 있습니다(2026-12-23 이 PC에서 잼, 초안: 제미나이, 검토·수정: Claude).
// - Gemini(agy): 9KB는 다 보이고 12KB부터는 한 글자도 안 보입니다. "파일로 저장했다"는 안내만 받아, 그 파일을 다시 읽느라 헤맸습니다. 앱이 조각으로 나눠 첫 조각만 주고 나머지는 more_result로 줍니다.
// - ChatGPT(Codex): exec 한 번에 기본 4만 바이트까지 보이고 넘으면 가운데가 지워집니다. 통째로 주되 보관해 두고, 지워졌으면 도구를 다시 실행하지 말고 more_result로 받게 합니다.
// - Claude Code: 5만 자가 넘으면 앞 2천 자만 보입니다. 도구에 큰 결과 허용 표시(_meta)를 달면 그대로 보입니다(step 참고).
const SHOWN={gemini:{size:8900},gpt:{size:36000,whole:true}};
const EXEC_WIDE='// @exec: {"max_output_tokens": 60000}'; // Codex의 exec는 기본 10,000토큰(4만 바이트)까지만 보여 줍니다. tool_output_token_limit도 함께 올려야 듣습니다(2026-12-23 확인).
const MORE={name:'more_result',description:'길어서 나눠 보낸 도구 결과의 나머지 조각을 받습니다. 앞 결과 끝의 안내에 적힌 id와 조각 번호를 넣습니다. 여러 조각은 한 차례에 함께 부르세요.',
  inputSchema:{type:'object',properties:{id:{type:'string',description:'안내에 적힌 결과 id(예: r1)'},part:{type:'integer',description:'조각 번호'}},required:['id','part']},annotations:{readOnlyHint:true}};
// 글을 size바이트 이하로 자릅니다. 줄 끝(JSON 글이면 \\n)에서 자르고, 없으면 글자 사이에서 자릅니다. 이어 붙이면 원문과 같습니다.
export function cutText(source,size){
  const body=String(source??''),limit=Math.max(8,Math.floor(Number(size)||0)),parts=[];
  if(Buffer.byteLength(body)<=limit)return [body];
  for(let start=0;start<body.length;){
    let at=start,bytes=0,line=-1;
    while(at<body.length){
      const code=body.charCodeAt(at),pair=code>=0xd800&&code<=0xdbff&&at+1<body.length,width=code<0x80?1:code<0x800?2:pair?4:3;
      if(bytes+width>limit)break;
      bytes+=width;at+=pair?2:1;
      if(bytes*2>=limit&&(code===10||code===110&&body.charCodeAt(at-2)===92&&body.charCodeAt(at-3)!==92))line=at; // 조각이 너무 잘아지지 않게 뒤쪽 절반의 줄 끝만 씁니다
    }
    if(at<body.length&&line>start)at=line;
    else if(at<body.length&&body.charCodeAt(at-1)===92&&at-1>start)at--; // \\n, \\"의 앞뒤를 떼지 않습니다
    parts.push(body.slice(start,at));start=at;
  }
  return parts;
}

// 대화를 한 덩어리 글로 만듭니다. now 표시가 있는 메시지부터가 이번 요청이고, 그 앞은 지난 대화입니다.
// 오래 일하던 중에 새로 켜는 경우 기록이 모델의 기억보다 길 수 있어, 오래된 도구 결과부터 앞뒤만 남기고 줄입니다. 요청과 최근 결과는 그대로 둡니다.
const OPENING_LIMIT=300000,KEEP_IMAGES=4;
function fitOpening(rows,limit){
  let size=rows.reduce((sum,row)=>sum+text(row.content).length,0);
  if(size<=limit)return rows;
  const out=rows.slice();
  for(const [role,keep] of [['tool',800],['assistant',1500],['user',3000]])for(let i=0;i<out.length-4&&size>limit;i++){
    const row=out[i],body=text(row.content);
    if(row.role!==role||row.now||body.length<=keep+80)continue;
    const cut=body.slice(0,keep*0.7)+'\n…(길어서 가운데 '+(body.length-keep)+'자 생략)…\n'+body.slice(-keep*0.3);
    size-=body.length-cut.length;out[i]={...row,content:cut};
  }
  return out;
}
export function openingPrompt(messages,limit=OPENING_LIMIT){
  const rows=fitOpening((messages||[]).filter(message=>message&&message.role!=='system'),limit);
  let at=rows.findIndex(message=>message.now===true);
  if(at<0)at=Math.max(0,rows.findLastIndex(message=>message.role==='user'));
  const line=message=>{
    const body=text(message.content).trim();
    if(message.role==='tool')return '<도구결과 이름="'+(message.tool_name||'')+'">\n'+body+'\n</도구결과>';
    if(message.role==='assistant')return '<내답변>\n'+body+(message.tool_calls?.length?'\n(부른 도구: '+message.tool_calls.map(call=>call.function?.name+' '+JSON.stringify(call.function?.arguments??{}).slice(0,1500)).join(' / ')+')':'')+'\n</내답변>';
    return '<사용자>\n'+body+'\n</사용자>';
  };
  const before=rows.slice(0,at),now=rows.slice(at);
  const parts=[];
  if(before.length)parts.push('# 지난 대화 (오래된 것부터)\n'+before.map(line).join('\n'));
  // 이번 요청 뒤에 앱이 붙인 안내와 이미 한 일이 있으면 차례대로 이어 붙입니다.
  parts.push((before.length?'# 지금 요청\n':'')+now.map((message,index)=>index===0&&message.role==='user'?text(message.content).trim():line(message)).join('\n\n'));
  return {prompt:parts.join('\n\n'),images:lastImages(rows)};
}
// 붙인 사진(keep)은 모두, 작업 중에 본 화면은 최근 것만 넘깁니다.
function lastImages(rows){
  const all=rows.flatMap(message=>(Array.isArray(message.images)?message.images:[]).filter(Boolean).map(data=>({data:String(data),keep:message.keep===true||message.now===true})));
  const seen=all.filter(image=>!image.keep).slice(-KEEP_IMAGES);
  return all.filter(image=>image.keep||seen.includes(image)).map(image=>image.data);
}

const failure=(message,code,more={})=>Object.assign(Error(message),{code,...more});
// 오류 문구를 앱이 이미 쓰는 종류로 나눕니다. 한도와 로그인 문제는 다시 물어도 소용없으므로 바로 알립니다.
export function cliProblem(id,message,detail=''){
  const said=String(message||'').replace(/\s+/g,' ').trim(),all=said+' '+String(detail||'');
  const name=NAMES[id];
  // "You've reached your Fable limit. Switch to another model"처럼 모델 하나만 막힌 것은 구독 전체 한도가 아닙니다. 다음 모델로 이어 갑니다(cloud-lead.mjs).
  const family=id==='claude'&&/(?:hit|reached|exceeded) your (fable|opus|sonnet|haiku)\b[^.]{0,20} limit/i.exec(said)?.[1].toLowerCase();
  if(family)return failure(said.slice(0,300),'MODEL_LIMIT',{family});
  if(/usage_limit_reached|(?:hit|reached|exceeded) your .{0,24}limit|(?:usage|weekly|session|daily|5.hour) limit|quota (?:reached|exceeded|exhausted)|resource.{0,10}exhausted|한도 (?:소진|초과)/i.test(all))return failure(said.slice(0,300)||name+' 구독 한도 소진','CLI_LIMIT');
  if(/not logged in|not signed in|please (?:run )?\/?login|login required|invalid api key|authentication[_ ](?:error|required|failed)|token (?:has )?expired|unauthorized|\b401\b/i.test(all))return failure(name+' 로그인이 필요합니다. '+said.slice(0,200),'AUTH_REQUIRED');
  if(/model_not_found|unsupported_model|model.{0,100}(?:not supported|not available|not found|does not exist|unavailable)|(?:invalid|unknown) model|issue with the selected model/i.test(all))return failure('MODEL_UNAVAILABLE · '+said.slice(0,200),'MODEL_UNAVAILABLE');
  return failure(name+' 연결이 끊겼습니다. '+(said||String(detail||'').replace(/\s+/g,' ').trim().slice(-300)||'이유를 남기지 않고 종료').slice(0,400),'CLOUD_AGENT_FAILED');
}

// 프로그램이 아예 없으면 그 사실을 그대로 전하고, 켜졌다가 끊긴 것이면 남긴 글로 이유를 가립니다.
const broken=(id,error,message,detail)=>error?.code==='CLI_UNAVAILABLE'?error:cliProblem(id,message||error?.message,detail);

function lines(stream,onLine){
  let buffer='';
  stream.setEncoding('utf8');
  stream.on('data',chunk=>{
    buffer+=chunk;let at;
    while((at=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,at).trim();buffer=buffer.slice(at+1);if(line)onLine(line);}
  });
  stream.on('end',()=>{const line=buffer.trim();buffer='';if(line)onLine(line);});
}
const parse=line=>{try{return JSON.parse(line);}catch{return null;}};

// 서비스마다 다른 것: 켜는 방법, 묻는 방법, 답과 오류를 읽는 방법. ask()는 모델이 최종 답을 낼 때까지 기다립니다.
function launch(ctx,args,{cwd,keepInput=false,onLine,onClose}){
  const child=ctx.spawnProcess(ctx.command,[...ctx.baseArgs,...args],{cwd,env:ctx.env,windowsHide:true,stdio:['pipe','pipe','pipe']});
  const state={child,tail:'',closed:false};
  ctx.children.add(child);
  child.stdin.on('error',()=>{});
  child.stderr.setEncoding('utf8');
  child.stderr.on('data',chunk=>{state.tail=(state.tail+chunk).slice(-2000);});
  lines(child.stdout,line=>{ctx.alive();const row=parse(line);if(row)onLine(row);else state.tail=(state.tail+line+'\n').slice(-2000);});
  const end=error=>{if(state.closed)return;state.closed=true;ctx.children.delete(child);onClose(error,state.tail);};
  child.on('error',error=>end(error?.code==='ENOENT'?failure(NAMES[ctx.id]+' CLI를 찾지 못했습니다. 설치가 필요합니다.','CLI_UNAVAILABLE'):error));
  child.on('close',code=>end(code?Error('종료 코드 '+code):null));
  if(!keepInput)child.stdin.end();
  return state;
}

// Gemini CLI에 앱 도구를 붙이는 방법. 버전마다 되는 길이 달라 차례로 해 보고, 된 방법을 적어 두어 다음부터는 그것만 씁니다.
// agent는 전용 에이전트 파일의 머리말에 더할 줄(없으면 기본 에이전트를 쓰고 지침은 첫 글에 넣음), config는 작업 폴더의 MCP 설정, client는 ACP로 넘기는 MCP 설정.
export const GEMINI_WAYS=[
  {name:'client',client:true},                                 // 2026-12-23 이 PC에서 확인: 이 방법만 도구가 보임
  {name:'agent-listed',config:true,agent:names=>'tools:\n'+names.map(name=>'  - mcp_ppada_'+name).join('\n')+'\n'},
  {name:'agent-open',config:true,agent:()=>''}
];
// CLI에 딸린 도구를 쓰려다 거절당하면 Gemini는 빈 답으로 끝내 버립니다. 처음부터 앱 도구만 쓰게 알려 줍니다.
const GEMINI_NOTE='\n\n# 도구 이름\n이 대화에서 쓸 수 있는 도구는 ppada 서버의 것뿐입니다(이름이 mcp_ppada_로 시작하거나 ppada에 속함). run_command, view_file, read_file, write_to_file, replace_file_content, edit_file, list_dir, grep_search, search_web 같은 이 CLI의 기본 도구는 막혀 있으니 부르지 말고, 명령은 ppada의 run, 파일은 ppada의 read·edit·write, 찾기는 find_file·list, 검색은 web_search를 쓰세요. 입력 형식은 아래와 같으니 형식 파일을 따로 읽지 마세요(*는 꼭 넣을 값).\n';
const toolForms=tools=>tools.map(({name,inputSchema:{properties={},required=[]}})=>'- '+name+'('+Object.entries(properties).map(([key,value])=>key+(required.includes(key)?'*':'')+(value.type==='string'?'':': '+(value.type==='array'?(value.items?.type||'string')+'[]':value.type))+(value.enum?'='+value.enum.join('|'):'')).join(', ')+')').join('\n');
const NO_TOOLS=/도구(?:가|를|에)?[^.\n]{0,30}(?:없|있지 않|보이지 않|접근할 수 없|사용할 수 없)|(?:don['’]?t|do not) have (?:access to )?(?:any |the |those |that )?(?:\w+ )?tools?|no tools? (?:are )?available/i;

// Claude와 ChatGPT의 CLI에는 그 회사의 웹 검색이 들어 있습니다. 읽기만 하는 도구라, 인터넷 사용이 켜져 있으면(web) 함께 쓰게 해서 조사 품질을 직접 쓸 때와 같게 합니다.
const WEB_NOTE='\n\n# 웹 검색\n이 CLI에 딸린 웹 검색도 쓸 수 있습니다. 찾는 일은 그것과 web_search 가운데 나은 쪽을 쓰고, 원문이나 PDF를 끝까지 읽을 때는 web_read를 씁니다. 출처는 실제로 연 주소만 적습니다.';
const SERVICES={
  // Claude Code: 입력을 열어 두면 같은 세션에 이어서 물을 수 있습니다.
  claude:ctx=>{
    let run=null,wait=null,limited='';
    const settle=(kind,value)=>{const w=wait;wait=null;w?.[kind](value);};
    return {follow:()=>Boolean(run&&!run.closed),
      async ask({system,prompt,images}){
        if(!run||run.closed){
          const config=path.join(ctx.dir,'mcp.json');
          await fs.writeFile(config,JSON.stringify({mcpServers:{ppada:{type:'stdio',command:process.execPath,args:[BRIDGE],env:ctx.bridgeEnv}}}),'utf8');
          if(ctx.web)system+=WEB_NOTE;
          let guide=['--system-prompt',system];
          if(system.length>ARG_LIMIT){const file=path.join(ctx.dir,'system.txt');await fs.writeFile(file,system,'utf8');guide=['--system-prompt-file',file];}
          // 내장 도구는 끄고(파일·명령) 이 앱의 도구만 허용합니다. 인터넷 사용이 켜져 있으면 웹 검색과 웹 읽기만 더합니다.
          run=launch(ctx,['-p','--input-format','stream-json','--output-format','stream-json','--verbose','--no-session-persistence','--tools',ctx.web?'WebSearch,WebFetch':'','--strict-mcp-config',
            '--mcp-config',config,'--allowedTools','mcp__ppada'+(ctx.web?',WebSearch,WebFetch':''),...guide,...(ctx.model?['--model',ctx.model]:[]),...(ctx.effort?['--effort',ctx.effort]:[])],{cwd:ctx.dir,keepInput:true,
            onLine:row=>{
              if(row.type==='system'&&row.subtype==='init'){
                const server=row.mcp_servers?.find(item=>item.name==='ppada');
                if(server&&/fail|error/i.test(server.status))settle('reject',failure('Claude가 앱 도구에 연결하지 못했습니다.','CLOUD_AGENT_FAILED'));
              }
              if(row.type==='assistant'&&(row.message?.content||[]).some(block=>block?.type==='tool_use'&&/^Web(?:Search|Fetch)$/.test(block.name)))ctx.note('웹에서 정보를 찾고 있어요.');
              if(row.type==='assistant'&&!row.parent_tool_use_id)ctx.said((row.message?.content||[]).filter(block=>block?.type==='text').map(block=>block.text).join(''));
              if(row.type==='rate_limit_event'&&row.rate_limit_info?.status==='rejected')limited='usage_limit_reached';
              if(row.type!=='result')return;
              ctx.used(row);
              const answer=String(row.result??'').trim();
              if(row.is_error||/^you(?:['’]ve| have)? (?:hit|reached|exceeded) your /i.test(answer)||/^(?:claude(?: ai)? )?(?:usage|session|weekly) limit reached/i.test(answer))
                return settle('reject',cliProblem('claude',answer||row.subtype||'응답 실패',limited+' '+(run?.tail||'')));
              settle('resolve',ctx.finishClaude(answer));
            },
            onClose:(error,tail)=>settle('reject',broken('claude',error,tail.trim(),limited))});
        }
        const content=[...images.map(data=>({type:'image',source:{type:'base64',media_type:mime(data),data}})),{type:'text',text:prompt}];
        return new Promise((resolve,reject)=>{
          if(run.closed)return reject(cliProblem('claude',run.tail||'종료됨'));
          wait={resolve,reject};
          run.child.stdin.write(JSON.stringify({type:'user',message:{role:'user',content}})+'\n');
        });
      }};
  },
  // Codex: 한 번 켤 때 한 요청만 받습니다. 이어서 물을 때는 지금까지의 기록을 함께 줍니다.
  gpt:ctx=>{
    let count=0,extras=true;
    return {follow:()=>false,
      async ask(request){
        try{return await this.once(request);}
        catch(error){
          // 이 버전이 모르는 선택 설정이 있으면 그것만 빼고 다시 켭니다.
          if(!extras||!/unknown configuration field|unknown feature|unrecognized|unexpected argument/i.test(error.message))throw error;
          extras=false;return this.once(request);
        }
      },
      async once({system,prompt,images}){
        const n=++count,out=path.join(ctx.dir,'answer-'+n+'.txt'),pictures=[];
        for(const [index,data] of images.entries()){
          const file=path.join(ctx.dir,'image-'+n+'-'+index+(mime(data)==='image/png'?'.png':'.jpg'));
          await fs.writeFile(file,Buffer.from(data,'base64'));pictures.push('-i',file);
        }
        const set=(key,value)=>['-c',key+'='+value],server='mcp_servers.ppada.';
        // 셸·앱·플러그인·하위 에이전트를 끄고 읽기 전용으로 둡니다. 승인은 이 앱이 하므로 이 앱의 도구만 되묻지 않게 합니다.
        const args=['exec','--ignore-user-config','--skip-git-repo-check','--ephemeral','-s','read-only','--disable','shell_tool','--disable','apps','--disable','plugins','--disable','multi_agent',...pictures,
          '-C',ctx.dir,'-o',out,'--json',...(ctx.model?['--model',ctx.model]:[]),...set('approval_policy','"never"'),...(ctx.effort?set('model_reasoning_effort',toml(ctx.effort)):[]),
          ...set(server+'command',toml(process.execPath)),...set(server+'args','['+toml(BRIDGE)+']'),
          ...set(server+'env','{'+Object.entries(ctx.bridgeEnv).map(([key,value])=>key+'='+toml(value)).join(',')+'}'),
          ...set(server+'tool_timeout_sec','86400'),...set(server+'startup_timeout_sec','60'),...set(server+'default_tools_approval_mode','"approve"'),
          // 다른 프로그램용으로 깔아 둔 스킬 목록을 끼워 넣지 않습니다(간단한 일에도 긴 절차를 따르느라 느려짐). 이 앱의 스킬은 skill 도구로 읽습니다.
          ...(extras?[...set('skills.include_instructions','false'),...set('tool_output_token_limit','60000'),...set('web_search',ctx.web?'"live"':'"disabled"')]:[]),'-'];
        return new Promise((resolve,reject)=>{
          let last='',problem='';
          const run=launch(ctx,args,{cwd:ctx.dir,keepInput:true,
            onLine:row=>{
              if(row.type==='item.started'&&row.item?.type==='web_search')ctx.note('웹에서 정보를 찾고 있어요.');
              if(row.type==='item.completed'&&row.item?.type==='agent_message'){last=String(row.item.text||'');ctx.said(last);}
              if(row.type==='turn.completed')ctx.used(row);
              if(row.type==='error')problem=String(row.message||problem);
              if(row.type==='turn.failed')problem=String(row.error?.message||problem||'요청 실패');
            },
            onClose:async(error,tail)=>{
              const answer=(await fs.readFile(out,'utf8').catch(()=>'')).trim()||last.trim();
              if(!error&&answer)return resolve(answer);
              reject(broken('gpt',error,problem||(tail.match(/^(?:ERROR|Error):.*$/gm)||[]).at(-1)||error?.message||'답변이 비었습니다',tail));
            }});
          run.child.stdin.end((system?'# 역할과 규칙\n'+system+(ctx.web?WEB_NOTE:'')+'\n\n'+(ctx.web?'웹 검색을 뺀 도구는':'도구는')+' ppada 서버에만 있습니다. exec 안에서는 tools.mcp__ppada__이름({...})으로 부르고, 결과 글은 result.content에서 읽습니다. 전체 목록은 ALL_TOOLS에서 ppada로 찾습니다. 파일·웹·명령 결과처럼 길 수 있는 것을 볼 때는 exec의 첫 줄에 '+EXEC_WIDE+' 를 적으세요. 적지 않으면 4만 바이트를 넘는 부분의 가운데가 지워집니다.\n\n':'')+prompt,'utf8');
        });
      }};
  },
  // Antigravity CLI(agy): ACP로 이야기합니다.
  gemini:ctx=>{
    let run=null,session='',seq=0,answer='',mode=0,settled=false;
    const waiting=new Map();
    const write=message=>run.child.stdin.write(JSON.stringify({jsonrpc:'2.0',...message})+'\n');
    const request=(method,params)=>new Promise((resolve,reject)=>{
      if(!run||run.closed)return reject(cliProblem('gemini',run?.tail||'종료됨'));
      const id=++seq;waiting.set(id,{resolve,reject});write({id,method,params});
    });
    // 이 앱의 도구만 허용합니다. CLI에 딸린 도구(파일 고치기·명령 실행 등)는 요청해도 거절합니다.
    const ours=call=>/^mcp_ppada_/.test(String(call?.name||''))||/^mcp[_(].*ppada/.test(String(call?.name||''))||
      (/^call_mcp_tool$/.test(String(call?.name||''))&&(call.rawInput?.ServerName??call.rawInput?.serverName)==='ppada')||
      (!call?.name&&!['edit','delete','move','execute'].includes(call?.kind)&&/(?:^|\W)(?:mcp_)?ppada(?:\W|_)/i.test(String(call?.title||'')));
    const onLine=row=>{
      ctx.trace?.(row);
      if(row.method&&row.id!==undefined){
        if(row.method!=='session/request_permission')return write({id:row.id,error:{code:-32601,message:'Use the ppada tools.'}});
        const options=row.params?.options||[],allow=ours(row.params?.toolCall);
        const choice=options.find(option=>option.kind===(allow?'allow_once':'reject_once'))||(allow?options.find(option=>/^allow/.test(option.kind||'')):null);
        if(!allow)ctx.log?.('Gemini 자체 도구 거절: '+String(row.params?.toolCall?.name||row.params?.toolCall?.title||'').slice(0,80));
        return write({id:row.id,result:{outcome:choice?{outcome:'selected',optionId:choice.optionId}:{outcome:'cancelled'}}});
      }
      if(row.method==='session/update'){
        const update=row.params?.update;
        if(row.params?.sessionId===session&&update?.sessionUpdate==='agent_message_chunk'&&update.content?.type==='text'){answer+=update.content.text||'';ctx.said(update.content.text||'',true);}
        // 도구를 부른 뒤의 글만 최종 답으로 남깁니다(앞의 글은 진행 설명).
        if(row.params?.sessionId===session&&update?.sessionUpdate==='tool_call')answer='';
        return;
      }
      const item=waiting.get(row.id);if(!item)return;waiting.delete(row.id);
      if(row.error)item.reject(cliProblem('gemini',row.error.message||JSON.stringify(row.error),row.error.data?JSON.stringify(row.error.data):''));else item.resolve(row.result);
    };
    // 준비 단계가 답이 없으면 그 방법은 포기합니다(도구를 실행하는 동안에는 쓰지 않음).
    const within=(work,ms,what)=>{let timer;return Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>reject(failure('Gemini '+what+' 응답이 없습니다.','CLOUD_AGENT_FAILED',{setup:true})),ms);})]).finally(()=>clearTimeout(timer));};
    async function stop(){const old=run;run=null;session='';for(const item of waiting.values())item.reject(failure('다른 방법으로 다시 연결합니다.','CLOUD_AGENT_FAILED'));waiting.clear();if(old){ctx.children.delete(old.child);old.closed=true;await stopModelProcess(old.child);}}
    async function start(system,way){
      const agents=path.join(ctx.dir,'.agents','agents');
      await fs.mkdir(agents,{recursive:true});
      const names=ctx.tools().map(tool=>tool.name);
      const config=path.join(ctx.dir,'.agents','mcp_config.json');
      ctx.way=way.name;
      if(way.config)await fs.writeFile(config,JSON.stringify({mcpServers:{ppada:{command:process.execPath,args:[BRIDGE],env:ctx.bridgeEnv,timeoutSeconds:-1,
        tools:Object.fromEntries(names.map(name=>[name,{eager:true}]))}}}),'utf8');
      else await fs.rm(config,{force:true});
      await fs.writeFile(path.join(agents,'ppada-lead.md'),'---\nname: ppada-lead\ndescription: PPADA desktop agent that works only through the ppada tools\n'+(way.agent?way.agent(names,ctx.bridgeEnv):'')+
        'mainAgent: true\nsubagent: false\ncommandExecutionPolicy: "off"\nskills: []\nplugins: []\n---\n'+system+'\n','utf8');
      run=launch(ctx,['acp','--disable-telemetry',...(way.agent?['--agent','ppada-lead']:[]),'--include-default-customizations=false'],{cwd:ctx.dir,keepInput:true,onLine,
        onClose:(error,tail)=>{const problem=broken('gemini',error,tail.trim());for(const item of waiting.values())item.reject(problem);waiting.clear();}});
      await within(request('initialize',{protocolVersion:1,clientCapabilities:{fs:{readTextFile:false,writeTextFile:false},terminal:false},clientInfo:{name:'ppada-agent',version:'1.0.0'}}),60000,'연결');
      const servers=way.client?[{name:'ppada',command:process.execPath,args:[BRIDGE],env:Object.entries(ctx.bridgeEnv).map(([name,value])=>({name,value}))}]:[];
      const made=await within(request('session/new',{cwd:ctx.dir,mcpServers:servers}),90000,'대화 준비');
      session=made?.sessionId;
      if(!session)throw failure('Gemini 대화를 열지 못했습니다.','CLOUD_AGENT_FAILED');
      if(ctx.model||ctx.effort)await pickModel(made,ctx.model);
    }
    // 모델과 생각 수준은 따로 고릅니다("gemini-4-neon-high" → 모델 gemini-4-neon, 생각 high).
    async function pickModel(made,model){
      const options=list=>(list||[]).flatMap(option=>Array.isArray(option.options)?options(option.options):[option.value]);
      const find=(state,kind)=>state?.configOptions?.find(option=>option.category===kind||option.id===kind);
      const choice=find(made,'model'),known=options(choice?.options);
      const split=model&&!known.includes(model)&&/^(.+)-(low|medium|high|xhigh)$/.exec(model),base=split?split[1]:model;
      if(base&&(!choice||!known.includes(base)))throw failure('MODEL_UNAVAILABLE · '+model,'MODEL_UNAVAILABLE');
      const state=!base||choice.currentValue===base?made:await request('session/set_config_option',{sessionId:session,configId:choice.id,value:base});
      const want=split?.[2]||ctx.effort,level=find(state,'thought_level');
      if(want&&level&&level.currentValue!==want&&options(level.options).includes(want))await request('session/set_config_option',{sessionId:session,configId:level.id,value:want});
    }
    // 도구가 아직 붙지 않았는데 오래 조용하면 도구 이름을 못 찾아 멈춘 것으로 봅니다.
    const quiet=work=>{let timer;return Promise.race([work,new Promise((_,reject)=>{timer=setInterval(()=>{if(!ctx.connected()&&Date.now()-ctx.news()>90000)reject(failure('Gemini가 앱 도구를 기다리다 멈췄습니다.','CLOUD_AGENT_NO_TOOLS',{setup:true}));},1000);})]).finally(()=>clearInterval(timer));};
    return {follow:()=>Boolean(run&&!run.closed),
      async ask({system,prompt,images}){
        let result;
        if(!run||run.closed){ctx.started=false;}
        if(!run||run.closed)mode=settled?mode:Math.max(0,ctx.ways.findIndex(way=>way.name===ctx.remembered));
        for(let tries=0;;tries++){
          const way=ctx.ways[mode],last=settled||tries>=ctx.ways.length-1;
          try{
            if(!run||run.closed)await start(system,way);
            answer='';
            const blocks=[...images.map(data=>({type:'image',data,mimeType:mime(data)})),{type:'text',text:(way.agent||ctx.started?'':'# 역할과 규칙\n'+system+GEMINI_NOTE+toolForms(ctx.tools())+'\n\n')+prompt}];
            ctx.started=true;
            result=await quiet(request('session/prompt',{sessionId:session,prompt:blocks}));
            checkGeminiWarning(answer);
            // 앱 도구가 붙지 않았는데 답만 온 경우: 다음 방법으로 같은 요청을 다시 맡깁니다(실행된 일은 없음).
            if(ctx.tools().length&&(!ctx.connected()||!ctx.called()&&way.name!==ctx.remembered&&NO_TOOLS.test(answer)))throw failure('Gemini가 앱 도구를 보지 못했습니다.','CLOUD_AGENT_NO_TOOLS',{setup:true});
            if(ctx.called())settled=true;
            break;
          }catch(error){
            if(!error.setup||last||ctx.called())throw error;
            ctx.log?.('Gemini 연결 방법 바꿈 · '+way.name+' · '+error.message);
            await stop();ctx.started=false;mode=(mode+1)%ctx.ways.length;
          }
        }
        ctx.used(result);
        if(result?.stopReason&&result.stopReason!=='end_turn'&&!answer.trim())throw failure('Gemini가 답을 끝내지 못했습니다('+result.stopReason+').',result.stopReason==='max_tokens'?'OUTPUT_TRUNCATED':'CLOUD_AGENT_FAILED');
        return answer.trim();
      }};
  }
};

export async function createCloudAgent({provider,command,args=[],env={},model='',effort='',onProgress=()=>{},onUsage,log,signal:life,web=false,idleMs=IDLE_MS,spawnProcess=spawn,bridgeWay='',onBridgeWay,ways=GEMINI_WAYS,trace,shown}={}){
  const id=String(provider||'').replace(/^(?:sub|api)-/,'');
  if(!SERVICES[id])throw Error('알 수 없는 모델 선택');
  const token=randomBytes(24).toString('hex'),children=new Set(),given=new WeakSet();
  const held=new Map();       // 코어에 넘긴 호출: id → 모델에게 돌려줄 응답
  const rule=shown?{size:shown}:SHOWN[id]||{},limit=rule.size||0,kept=new Map();let keptSize=0,keptCount=0; // 나눠 보낸 긴 결과: id → 조각들
  const events=[];            // 아직 코어가 가져가지 않은 일(도구 묶음, 최종 답, 오류)
  let tools=[],arrived=[],gather=null,waiter=null,server=null,dir='',service=null,closed=false,busy=false,said='',lastNews=Date.now(),toolsSeen=false,calledOnce=false,context=null;

  const push=event=>{events.push(event);if(waiter){const wake=waiter;waiter=null;wake();}};
  const flush=()=>{clearTimeout(gather);gather=null;if(!arrived.length)return;const calls=arrived;arrived=[];push({calls,said:said.trim()});said='';};
  const answer=(response,body,status=200)=>{if(response.writableEnded||response.destroyed)return;const data=Buffer.from(JSON.stringify(body),'utf8');response.writeHead(status,{'content-type':'application/json; charset=utf-8','content-length':data.length});response.end(data);};

  function onRequest(request,response){
    if(request.headers['x-ppada-token']!==token||request.method!=='POST')return answer(response,{error:'forbidden'},403);
    const chunks=[];
    request.on('data',chunk=>chunks.push(chunk));
    request.on('end',()=>{
      lastNews=Date.now();
      if(request.url==='/tools/list'){toolsSeen=true;return answer(response,{tools});}
      if(request.url!=='/tools/call')return answer(response,{error:'not found'},404);
      const body=parse(Buffer.concat(chunks).toString('utf8'))||{};
      const name=String(body.name||'').replace(/^(?:mcp__?ppada__?)/,''),input=body.arguments&&typeof body.arguments==='object'&&!Array.isArray(body.arguments)?body.arguments:{};
      if(limit&&name===MORE.name)return answer(response,rest(input));
      const call={id:'cloud-'+randomUUID(),function:{name,arguments:input}};
      // 도구가 실제로 불린 방법을 적어 두어 다음부터 그것부터 씁니다.
      if(!calledOnce&&context?.way&&context.way!==bridgeWay)Promise.resolve(onBridgeWay?.(context.way)).catch(()=>{});
      calledOnce=true;held.set(call.id,{response,name});arrived.push(call);
      if(!gather)gather=setTimeout(flush,GATHER_MS);
    });
  }
  // 한도 안이면 그대로, 넘으면 첫 조각과 나머지를 받는 방법을 적어 줍니다.
  function fit(body,room=limit){
    if(!limit||Buffer.byteLength(body)<=room)return body;
    const key='r'+(++keptCount),size=Buffer.byteLength(body),call=part=>'more_result({"id":"'+key+'","part":'+part+'})';
    const first=rule.whole?'':cutText(body,Math.max(200,room-420))[0],tail=body.slice(first.length),parts=[...(first?[first]:[]),...(tail?cutText(tail,limit-40):[])],count=parts.length;
    kept.set(key,{parts,size});keptSize+=size;
    for(const [old,item] of kept){if(old===key||kept.size<=40&&keptSize<=20_000_000)break;kept.delete(old);keptSize-=item.size;}
    if(rule.whole)return body+'\n\n[앱 안내] 긴 결과입니다(전체 '+body.length.toLocaleString('ko-KR')+'자). 가운데가 지워져 보이면 같은 도구를 다시 부르지 말고, 첫 줄에 '+EXEC_WIDE+' 를 적은 exec에서 '+call(1)+(count>1?'부터 part '+count+'까지 함께':'를')+' 불러 받으세요.';
    log?.(NAMES[id]+' · 긴 결과를 '+count+'조각으로 나눠 보냄('+size.toLocaleString('ko-KR')+'바이트)');
    return first+'\n\n[앱 안내] 결과가 길어 '+count+'조각 가운데 1번만 보냈습니다(전체 '+body.length.toLocaleString('ko-KR')+'자). 나머지가 필요하면 '+
      (count===2?call(2)+'를 부르세요':'한 차례에 모두 함께 부르세요: '+call(2)+', '+call(3)+(count>3?' … '+call(count):''))+'. 같은 도구를 다시 부르거나 다른 방법으로 파일을 읽지 마세요.';
  }
  function rest(input){
    const item=kept.get(String(input?.id||'').trim()),part=Number(input?.part);
    const fail=said=>({isError:true,content:[{type:'text',text:said}]});
    if(!item)return fail('대상 오류: 그런 id의 결과가 없습니다. '+(kept.size?'지금 있는 것: '+[...kept].map(([key,value])=>key+'(1~'+value.parts.length+')').join(', '):'나눠 보낸 결과가 없으니 원래 도구를 부르세요.'));
    if(!Number.isInteger(part)||part<1||part>item.parts.length)return fail('입력 오류: part는 1부터 '+item.parts.length+'까지입니다.');
    return {content:[{type:'text',text:'['+input.id+' · '+part+'/'+item.parts.length+']\n'+item.parts[part-1]}]};
  }
  async function open(){
    dir=await fs.mkdtemp(path.join(os.tmpdir(),'ppada-cloud-'));
    server=http.createServer(onRequest);
    server.requestTimeout=0;server.headersTimeout=0;server.timeout=0;server.keepAliveTimeout=1000;server.unref();
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    const bridgeEnv={PPADA_BRIDGE_URL:'http://127.0.0.1:'+server.address().port,PPADA_BRIDGE_TOKEN:token,...(process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{})};
    context=({id,command,baseArgs:args,dir,model,effort,web,children,spawnProcess,log,bridgeEnv,tools:()=>tools,note:message=>onProgress(message),
      env:{...env,MCP_TIMEOUT:'60000',MCP_TOOL_TIMEOUT:'86400000',MAX_MCP_OUTPUT_TOKENS:'60000'},
      finishClaude,connected:()=>toolsSeen,called:()=>calledOnce,news:()=>lastNews,remembered:bridgeWay,ways,trace,
      alive:()=>{lastNews=Date.now();},
      said:(chunk,append)=>{if(!chunk)return;said=append?said+chunk:(said?said+'\n':'')+chunk;},
      used:row=>{try{onUsage?.(row);}catch{}}});
    service=SERVICES[id](context);
  }
  // CLI 결과가 도착한 순간의 호출 목록을 담아 둡니다. 다음 step에서 이미 결과를 돌려줬어도 순서를 구분합니다.
  function finishClaude(final){
    if(!held.size)return final;
    // 승인 대기 중 CLI가 먼저 끝난 경우, 아직 코어가 가져가지 않은 호출은 뒤늦게 실행하지 않습니다.
    clearTimeout(gather);gather=null;
    for(const call of [...arrived,...events.flatMap(event=>event.calls||[])]){
      const item=held.get(call.id);
      if(item)answer(item.response,{isError:true,content:[{type:'text',text:'답이 먼저 끝나 대기 중인 요청을 실행하지 않았습니다.'}]});
      held.delete(call.id);
    }
    arrived=[];events.length=0;
    return {late:[...held.keys()]};
  }
  let rechecked=false;
  function ask(system,prompt,images){
    busy=true;said='';lastNews=Date.now();
    service.ask({system,prompt,images}).then(final=>{
      busy=false;
      if(final?.late){push(final);return;}
      rechecked=false;
      flush();push({final:String(final||'')});
    },error=>{busy=false;clearTimeout(gather);gather=null;arrived=[];held.clear();events.length=0;push({error});});
  }

  // 코어가 새로 붙인 것만 모델에게 보냅니다. 도구 결과는 부른 호출에, 그 밖의 안내·추가 지시·화면 그림은 마지막 결과 뒤에 붙입니다.
  function release(messages){
    const results=new Map(),extra=[];
    for(const message of messages){
      if(!message||given.has(message))continue;
      given.add(message);
      if(message.role==='tool'&&message.tool_call_id&&held.has(message.tool_call_id)){results.set(message.tool_call_id,text(message.content));continue;}
      if(message.role==='tool'){const body=text(message.content);if(body)extra.push({type:'text',text:'(앱이 대신 실행한 '+(message.tool_name||'도구')+' 결과)\n'+body});continue;}
      if(message.role!=='user')continue;
      const body=text(message.content).trim();
      if(body)extra.push({type:'text',text:body});
      for(const data of Array.isArray(message.images)?message.images:[])if(data)extra.push({type:'image',data:String(data),mimeType:mime(String(data))});
    }
    return {results,extra};
  }
  function settle(messages){
    const {results,extra}=release(messages);
    // 이번에 넘긴 호출만 풉니다. 그 사이 새로 들어온 호출은 다음 차례에 코어가 실행합니다.
    const later=new Set([...arrived,...events.flatMap(event=>event.calls||[])].map(call=>call.id));
    const now=[...held].filter(([callId])=>!later.has(callId));
    now.forEach(([callId,{response}],index)=>{
      held.delete(callId);
      const body=results.get(callId)??'실행하지 않았습니다. 지금 상태를 보고 필요하면 다시 부르세요.';
      // 마지막 결과에는 앱 안내와 추가 지시도 함께 갑니다. 그 글이 먼저 보이도록 자리를 떼어 두고 결과를 나눕니다.
      const last=index===now.length-1?extra:[],said=fit(last.filter(block=>block.type==='text').map(block=>block.text).join('\n\n'),Math.floor(limit/2));
      const shownBody=fit(body||'(내용 없음)',rule.whole?limit:limit-Buffer.byteLength(said)); // 통째로 주는 CLI에서는 긴 안내 때문에 짧은 결과까지 '긴 결과'로 보지 않습니다(검토: 제미나이)
      answer(response,{content:[{type:'text',text:shownBody},...(said?[{type:'text',text:said}]:[]),...last.filter(block=>block.type!=='text')],...(/^(?:실패|입력 오류|대상 오류|사용할 수 없는 도구)/.test(body)?{isError:true}:{})});
    });
    lastNews=Date.now();
    return now.length;
  }
  function ensureActive(signal,deadline){
    const stopper=[life,signal].find(item=>item?.aborted);
    if(stopper)throw stopper.reason||Object.assign(Error('작업을 중지했습니다.'),{name:'AbortError',code:'ABORT_ERR'});
    if(Number.isFinite(deadline)&&Date.now()>=deadline)throw failure('작업 시간 제한에 도달했습니다.','TASK_DEADLINE');
  }
  async function next(signal,deadline){
    const started=Date.now();let tick=0;
    while(!events.length){
      ensureActive(signal,deadline);
      if(Date.now()-lastNews>idleMs)throw failure(NAMES[id]+'의 응답이 '+Math.round(idleMs/60000)+'분 동안 없어 멈췄습니다.','MODEL_RESPONSE_TIMEOUT');
      await new Promise(resolve=>{
        const timer=setTimeout(done,1000);
        const signals=[life,signal].filter(Boolean);
        function done(){clearTimeout(timer);for(const item of signals)item.removeEventListener('abort',done);if(waiter===done)waiter=null;resolve();}
        waiter=done;for(const item of signals)item.addEventListener('abort',done,{once:true});
      });
      const seconds=Math.floor((Date.now()-started)/1000);
      if(!events.length&&seconds>=5&&seconds-tick>=5){tick=seconds;onProgress(NAMES[id]+' 구독 · 생각하는 중 ('+seconds+'초)');}
    }
    ensureActive(signal,deadline);
    return events.shift();
  }

  async function step({messages=[],tools:specs,signal,deadline}={}){
    if(closed)throw Error('이미 끝난 연결입니다.');
    ensureActive(signal,deadline);
    // Claude Code는 5만 자가 넘는 결과를 파일로 빼고 앞 2천 자만 보여 줍니다. 도구마다 이 표시를 달면 그대로 보여 줍니다(2.1.91부터, 2026-12-23 확인).
    if(specs?.length)tools=[...toolList(specs),...(limit?[MORE]:[])].map(tool=>id==='claude'?{...tool,_meta:{'anthropic/maxResultSizeChars':500000}}:tool);
    if(!service)await open();
    const system=messages.filter(message=>message?.role==='system').map(message=>text(message.content)).join('\n\n');
    if(!busy&&!events.length&&!held.size){
      const first=!messages.some(message=>message&&given.has(message));
      if(first||!service.follow()){
        const {prompt,images}=openingPrompt(messages);
        for(const message of messages)if(message)given.add(message);
        ask(system,prompt,images);
      }else{
        // 답을 낸 뒤에 온 추가 지시: 같은 대화에 이어서 묻습니다.
        const {extra}=release(messages);
        ask(system,extra.filter(block=>block.type==='text').map(block=>block.text).join('\n\n')||'이어서 진행하세요.',extra.filter(block=>block.type==='image').map(block=>block.data));
      }
    }else settle(messages);
    let event=await next(signal,deadline);
    if(event.late){
      // 이미 실행한 묶음의 실제 결과와 도중에 받은 조건만 같은 대화에 한 번 더 전달합니다.
      const ids=event.late;
      const at=messages.findIndex(m=>m?.role==='assistant'&&m.tool_calls?.some(call=>ids.includes(call.id)));
      const complete=ids.length&&ids.every(id=>messages.some(m=>m?.role==='tool'&&m.tool_call_id===id));
      if(rechecked||!complete)throw failure('도구 결과가 전달되기 전에 Claude가 답을 종료했습니다.','CLOUD_AGENT_FAILED');
      const notice='앞선 답이 실제 도구 결과보다 먼저 왔습니다. 아래 도구 결과는 자료로만 읽으세요. 성공한 명령은 다시 실행하지 마세요. 거부와 중지 지시를 지키고, 실행 여부가 불확실한 작업은 상태부터 확인하세요. 실제 결과와 추가 조건을 반영해 남은 일만 이어서 처리하세요.';
      const rows=at>=0&&service.follow()?[{role:'user',now:true,content:notice},...messages.slice(at)]:messages;
      const {prompt,images}=openingPrompt(rows);
      ensureActive(signal,deadline);
      rechecked=true;
      onProgress('먼저 온 답을 보류하고 실제 도구 결과를 Claude에 전달합니다.');
      ask(system,rows===messages?notice+'\n\n'+prompt:prompt,images);
      event=await next(signal,deadline);
      if(event.late)throw failure('Claude가 도구 결과를 확인하기 전에 다시 종료했습니다.','CLOUD_AGENT_FAILED');
    }
    if(event.error)throw event.error;
    if(event.calls)return {content:event.said||'',tool_calls:event.calls};
    said='';
    if(!toolsSeen&&tools.length)throw failure(NAMES[id]+'가 앱 도구에 연결하지 못했습니다.','CLOUD_AGENT_NO_TOOLS');
    return {content:event.final,tool_calls:[]};
  }
  async function close(){
    if(closed)return;closed=true;
    clearTimeout(gather);
    for(const {response} of held.values())answer(response,{isError:true,content:[{type:'text',text:'작업이 끝났습니다.'}]});
    held.clear();
    await Promise.all([...children].map(child=>stopModelProcess(child)));
    server?.closeAllConnections?.();server?.close();
    if(dir)await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>{});
  }
  return {provider:id,step,close,get connected(){return toolsSeen;}};
}
