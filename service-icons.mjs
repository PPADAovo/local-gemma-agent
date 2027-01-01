// 서비스 공식 아이콘 받기 (2026-12-03 사용자 요청: "유튜브나 드라이브같은거 아이콘 정식 공식아이콘으로 바꿔")
// plugin-icons 폴더의 아이콘은 비슷하게 그린 그림이었습니다. 로고를 따라 그리지 않고, 각 서비스가 자기 사이트에서 직접 내려 주는
// 아이콘 파일(사이트 아이콘)을 그대로 받아 바꿉니다. 받은 주소와 결과는 plugin-icons\공식아이콘.json 에 남깁니다.
// - PNG이고 32px 이상인 것만 씁니다. 못 받으면 원래 아이콘을 그대로 둡니다.
// - 원래 아이콘은 복구기록\원래아이콘\ 에 한 번 보관합니다.
// - 직접 실행: node service-icons.mjs  (다시 받기: node service-icons.mjs --force)
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const ROOT=path.dirname(fileURLToPath(import.meta.url));
const DAY=24*60*60*1000;

// page: 그 서비스의 공식 사이트(여기 적힌 아이콘 링크를 읽음), direct: 공식 도메인이 직접 주는 아이콘 주소(먼저 시도).
export const SOURCES={
  'youtube':{page:'https://www.youtube.com/'},
  'gmail':{direct:['https://www.gstatic.com/images/branding/product/2x/gmail_2020q4_48dp.png'],page:'https://workspace.google.com/products/gmail/'},
  'google-drive':{direct:['https://www.gstatic.com/images/branding/product/2x/drive_2020q4_48dp.png'],page:'https://workspace.google.com/products/drive/'},
  'google-calendar':{direct:['https://www.gstatic.com/images/branding/product/2x/calendar_2020q4_48dp.png'],page:'https://workspace.google.com/products/calendar/'},
  'github':{direct:['https://github.githubassets.com/favicons/favicon.png'],page:'https://github.com/'},
  'slack':{page:'https://slack.com/'},
  'notion':{direct:['https://www.notion.so/images/logo-ios.png'],page:'https://www.notion.so/'},
  'outlook-email':{page:'https://outlook.live.com/mail/'},
  'dropbox':{page:'https://www.dropbox.com/'},
  'hubspot':{page:'https://www.hubspot.com/'},
  'icloud-mail':{page:'https://www.icloud.com/mail/'},
  'icloud-calendar':{page:'https://www.icloud.com/calendar/'},
  'elevenlabs':{page:'https://elevenlabs.io/'},
  'sonos':{page:'https://www.sonos.com/'},
  'hevy':{page:'https://www.hevyapp.com/'},
  'tripsy':{page:'https://tripsy.app/'}
};

// PNG 머리에서 가로·세로를 읽습니다. PNG가 아니면 null.
export function pngSize(bytes){
  if(!bytes || bytes.length<24)return null;
  const magic=[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a];
  for(let i=0;i<8;i++)if(bytes[i]!==magic[i])return null;
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  return {width:view.getUint32(16),height:view.getUint32(20)};
}

// 페이지의 <link rel="icon|apple-touch-icon|shortcut icon"> 주소를 큰 것부터 돌려줍니다. 같은 사이트 계열 https 주소만 씁니다.
export function iconLinks(html,pageUrl){
  const found=[];
  for(const tag of String(html||'').match(/<link\b[^>]*>/gi)||[]){
    const attr=name=>{const m=tag.match(new RegExp('\\b'+name+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))','i'));return m?(m[1]??m[2]??m[3]??''):'';};
    const rel=attr('rel').toLowerCase();
    if(!/(^|\s)(icon|apple-touch-icon|apple-touch-icon-precomposed)(\s|$)/.test(rel))continue;
    const href=attr('href').replace(/&amp;/g,'&');
    if(!href)continue;
    let url;try{url=new URL(href,pageUrl);}catch{continue;}
    if(url.protocol!=='https:' && new URL(pageUrl).protocol==='https:')continue;
    if(/\.(svg|ico)(\?|$)/i.test(url.pathname))continue;
    const size=Number((attr('sizes').match(/(\d+)x\d+/i)||[])[1])||(rel.includes('apple')?180:0);
    found.push({url:url.href,size});
  }
  return found.sort((a,b)=>b.size-a.size).map(f=>f.url).filter((u,i,all)=>all.indexOf(u)===i);
}

async function get(url,kind,fetcher){
  const response=await fetcher(url,{redirect:'follow',signal:AbortSignal.timeout(12000),headers:{'user-agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36','accept':kind==='page'?'text/html':'image/png,image/*'}});
  if(!response.ok)throw Error('응답 '+response.status);
  if(kind==='page')return (await response.text()).slice(0,600000);
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(bytes.length>400000)throw Error('파일이 너무 큼');
  return bytes;
}

// 한 서비스의 공식 아이콘을 받아 {bytes,from,width} 를 돌려줍니다. 못 받으면 이유를 던집니다.
export async function fetchIcon(source,fetcher=fetch){
  const tried=[];
  const usable=async url=>{
    try{
      const bytes=await get(url,'icon',fetcher);
      const size=pngSize(bytes);
      if(!size){tried.push(url+' (PNG 아님)');return null;}
      if(size.width<32 || size.width!==size.height){tried.push(url+' ('+size.width+'x'+size.height+')');return null;}
      return {bytes,from:url,width:size.width};
    }catch(error){tried.push(url+' ('+error.message+')');return null;}
  };
  for(const url of source.direct||[]){const icon=await usable(url);if(icon)return icon;}
  if(source.page){
    let links=[];
    try{links=iconLinks(await get(source.page,'page',fetcher),source.page);}
    catch(error){tried.push(source.page+' ('+error.message+')');}
    for(const url of links.slice(0,4)){const icon=await usable(url);if(icon)return icon;}
    if(!links.length)tried.push(source.page+' (아이콘 링크 없음)');
  }
  throw Error(tried.join(' / ')||'받을 주소가 없음');
}

async function readJson(file){try{return JSON.parse(await fs.readFile(file,'utf8'));}catch{return {};}}

// 받아 둔 새 아이콘을 제자리에 놓습니다. 앱이 그 파일을 열어 두어 못 바꾸면 대기 폴더에 두고 다음에 다시 시도합니다.
async function place(dir,slug,bytes){
  const pending=path.join(dir,'대기');
  await fs.mkdir(pending,{recursive:true});
  const waiting=path.join(pending,slug+'.png');
  await fs.writeFile(waiting,bytes);
  try{await fs.copyFile(waiting,path.join(dir,slug+'.png'));await fs.rm(waiting,{force:true});return true;}
  catch{return false;}
}
export async function placePending(dir){
  const pending=path.join(dir,'대기');
  let names=[];try{names=await fs.readdir(pending);}catch{return 0;}
  let moved=0;
  for(const name of names.filter(n=>n.endsWith('.png'))){
    try{await fs.copyFile(path.join(pending,name),path.join(dir,name));await fs.rm(path.join(pending,name),{force:true});moved++;}catch{}
  }
  return moved;
}

// 전체 실행. force가 아니면 이미 공식 아이콘으로 바꾼 것은 건너뜁니다.
export async function refreshIcons({root=ROOT,force=false,fetcher=fetch,sources=SOURCES,now=Date.now()}={}){
  const dir=path.join(root,'plugin-icons');
  await fs.mkdir(dir,{recursive:true});
  await placePending(dir);
  const recordFile=path.join(dir,'공식아이콘.json');
  const record=await readJson(recordFile);
  record.icons=record.icons||{};
  const keep=path.join(root,'복구기록','원래아이콘');
  const report={done:[],failed:[],skipped:[]};
  for(const [slug,source] of Object.entries(sources)){
    if(!force && record.icons[slug]?.ok){report.skipped.push(slug);continue;}
    try{
      const icon=await fetchIcon(source,fetcher);
      const current=path.join(dir,slug+'.png');
      // 원래 아이콘은 처음 한 번만 보관합니다(두 번째부터는 이미 공식 아이콘이라 덮어쓰지 않음).
      try{await fs.mkdir(keep,{recursive:true});await fs.copyFile(current,path.join(keep,slug+'.png'),fs.constants.COPYFILE_EXCL);}catch{}
      const placed=await place(dir,slug,icon.bytes);
      record.icons[slug]={ok:true,from:icon.from,size:icon.width,at:new Date(now).toISOString(),waiting:!placed||undefined};
      report.done.push(slug);
    }catch(error){
      record.icons[slug]={ok:false,reason:String(error.message).slice(0,600),at:new Date(now).toISOString()};
      report.failed.push(slug);
    }
  }
  record.checkedAt=now;
  await fs.writeFile(recordFile,JSON.stringify(record,null,1),'utf8');
  return report;
}

// 플러그인 목록을 열 때 부르는 자동 실행: 하루에 한 번만, 화면을 붙잡지 않게 따로 떼어 실행합니다.
export async function refreshIconsInBackground({root=ROOT,now=Date.now()}={}){
  const dir=path.join(root,'plugin-icons');
  await placePending(dir).catch(()=>{});
  const record=await readJson(path.join(dir,'공식아이콘.json'));
  const all=Object.keys(SOURCES).every(slug=>record.icons?.[slug]?.ok);
  if(all || now-(Number(record.checkedAt)||0)<DAY)return false;
  const child=spawn(process.execPath,[fileURLToPath(import.meta.url)],{cwd:root,detached:true,stdio:'ignore',windowsHide:true});
  child.on('error',()=>{});child.unref();
  return true;
}

if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const report=await refreshIcons({force:process.argv.includes('--force')});
  console.log('바꿈: '+(report.done.join(', ')||'없음'));
  console.log('못 받음(원래 아이콘 유지): '+(report.failed.join(', ')||'없음'));
  if(report.skipped.length)console.log('이미 공식 아이콘: '+report.skipped.join(', '));
  console.log('자세한 내용: plugin-icons\\공식아이콘.json');
}
