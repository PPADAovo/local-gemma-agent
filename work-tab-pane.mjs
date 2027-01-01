const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function requirePaneDescriptor(value){
 if(!value||!UUID.test(String(value.ticket))||!/^\d+$/.test(String(value.id))||value.marker!=='GemmaWorkTab-'+value.ticket)throw Error('Chrome 작업 탭 확장을 새로고침한 뒤 다시 열어 주세요. 패널 연결 기능을 확인하지 못했습니다.');
 const descriptor={ticket:value.ticket,id:String(value.id),marker:value.marker};
 // Only a page address the panel may display is passed on; anything else stays unknown.
 if(typeof value.url==='string'&&value.url.length<=8192){
  try{const url=new URL(value.url);if(['http:','https:'].includes(url.protocol)){descriptor.url=url.href;descriptor.title=String(value.title||'').slice(0,300);
   if(value.icon&&value.icon.length<=4096){const icon=new URL(value.icon);if(icon.protocol==='https:'&&!icon.username&&!icon.password)descriptor.icon=icon.href;}}}catch{}
 }
 return descriptor;
}
export function paneCommand(request={}){
 const ops={open:'paneOpen',attach:'paneAttach',detach:'paneDetach',activate:'paneActivate',navigate:'paneNavigate',back:'paneBack',forward:'paneForward',reload:'paneReload',status:'paneStatus'};
 const op=ops[request.action];if(!op)throw Error('지원하지 않는 브라우저 패널 동작입니다.');
 const ticket=String(request.ticket||'');
 if((request.action!=='open'||ticket)&&!UUID.test(ticket))throw Error('작업 창을 확인하지 못했습니다.');
 if(request.tabId!==undefined||request.windowId!==undefined)throw Error('개인 브라우저 탭을 지정할 수 없습니다.');
 const args={...(ticket?{ticket}:{} )};
 if(request.action==='navigate'){
  const url=new URL(String(request.url||''));
  if(!['http:','https:'].includes(url.protocol))throw Error('웹 주소만 열 수 있습니다.');
  args.url=url.href;
 }
 return {op,args};
}
export const viewerOperation=op=>['showSaved','hideSaved','paneOpen','paneAttach','paneDetach','paneActivate','paneNavigate','paneBack','paneForward','paneReload','paneStatus'].includes(op);
