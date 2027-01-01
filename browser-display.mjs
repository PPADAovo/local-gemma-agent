export function browserLaunchEnvironment(env,preview=false){
  return {...env,GEMMA_VISIBLE_BROWSER:'1'};
}
export async function showWorkWindow(session,windowId,targetId,screen){
  const [left,top,width,height]=screen;
  if(!screen.every(Number.isFinite)||width<=0||height<=0)throw Error('브라우저 표시 위치를 확인하지 못했습니다.');
  const w=Math.ceil(width/2);
  await session.send('Browser.setWindowBounds',{windowId,bounds:{windowState:'normal'}});
  await session.send('Browser.setWindowBounds',{windowId,bounds:{left:left+width-w,top,width:w,height}});
  await session.send('Target.activateTarget',{targetId});
  const {bounds}=await session.send('Browser.getWindowBounds',{windowId});
  if(!bounds || bounds.windowState!=='normal' || ![bounds.left,bounds.width].every(Number.isFinite) || Math.abs(bounds.left-(left+width-w))>16 || Math.abs(bounds.width-w)>16)
    throw Error('브라우저 창의 오른쪽 표시를 확인하지 못했습니다.');
  return bounds;
}
