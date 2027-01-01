// 한 사이트를 지목한 조회에서 추측한 도메인·게시물 번호로 접속하지 않는다.
// 직접 지정한 주소와 여러 사이트를 오가는 요청은 가로채지 않는다.
const HOME='https://www.wevity.com/';
const LIST=HOME+'?c=find&s=1&gub=1';
const MOVES=new Set(['browser_open','browser_navigate','open_url','show_page','web_read']);
function official(value){
  try{
    const u=new URL(value);
    if(!/^https?:$/.test(u.protocol)||u.username||u.password||u.port||!/^(?:www\.)?wevity\.com$/.test(u.hostname))return '';
    u.protocol='https:';u.hostname='www.wevity.com';
    return u.href;
  }catch{return '';}
}
export function siteTarget(input){
  if(!/(?:위\s*비\s*티|(?<![a-z])wevity(?![a-z]))/i.test(input)||
     !/공모전|대외활동|콘테스트|찾아|들어|접속|열어|검색|추천|조회|방문|가서|가봐|링크|사이트/.test(input)||
     /https?:\/\/|(?:[\w-]+\.)+(?:org|com|net|kr|io|ai)\b|비교|다른\s*(?:곳|사이트)|대신|제외|말고|여러\s*사이트|(?:링커리어|올콘|캠퍼스픽|씽굿)|수정|디버그|고쳐|코드|설치|로그인|제출|신청해|접수해/i.test(input))return null;
  const contests=/공모전|콘테스트/.test(input);
  const ai=contests&&/(?:\bai|인공\s*지능)/i.test(input);
  const entry=ai?LIST+'&mode=ing&sp=name&sw=AI':contests?LIST:HOME;
  const known=new Set([HOME,LIST,entry]);
  function remember(value){
    const url=official(value);
    if(!url)return;
    known.add(url);
    // 목록의 view를 열면 같은 공고 번호의 viewok로 이동한다.
    // 리디렉션을 자동으로 따라가지 않고 별도 web_read를 허용한다.
    if(/[?&]gbn=view(&|$)/.test(url)&&/[?&]ix=\d+(&|$)/.test(url))
      known.add(url.replace(/([?&])gbn=view(?=&|$)/,'$1gbn=viewok'));
  }
  return {
    entry,
    simpleList:contests&&/^(?:위비티|wevity)(?:에서|에|사이트에서|사이트에)?(?:들어가서|접속해서)?(?:ai|인공지능)?공모전(?:을|좀|목록|리스트)*(?:찾아|검색|조회|알려|보여)(?:해|해줘|해봐|줘|봐|주세요|해주세요|해보세요|되는지직접확인해봐)?[.!?]*$/i.test(input.replace(/\s/g,'')),
    listing(page){
      if(official(page?.url)!==entry||!Array.isArray(page.links))return [];
      const found=new Map();
      for(const row of page.links){
        const href=official(row?.url);
        if(!href)continue;
        const url=new URL(href),id=url.searchParams.get('ix');
        if(url.pathname!=='/'||url.searchParams.get('gbn')!=='view'||!/^\d+$/.test(id))continue;
        const name=String(row.title||'').replace(/[\r\n\[\]]/g,' ').trim().slice(0,170);
        if(!/공모전|콘테스트|경진대회|챌린지|어워즈|competition|challenge/i.test(name)||/교정 서비스|자원봉사자|멘토 모집/.test(name)||ai&&!/ai|인공지능/i.test(name))continue;
        found.set(id,'['+name+']('+HOME+'?c=find&s=1&gub=1&gbn=viewok&ix='+id+')');
      }
      return [...found.values()];
    },
    guide:'위비티 공식 주소는 '+entry+' 입니다. 이 주소를 직접 읽으세요. 목록과 공고 URL은 web_read의 links에서 확인하세요. 브라우저 연결이 안 되면 같은 공식 URL을 web_read로 읽고 직접 확인한 공고만 답하세요. 검색 결과만 본 경우 사이트에 들어갔다고 하지 마세요.',
    prepare(action){
      if(action.tool==='web_search'){
        const q=String(action.text||'').replace(/\bsite:\S+/gi,'').trim();
        action.text='site:www.wevity.com '+q;
      }
      if(!MOVES.has(action.tool))return;
      const key=action.text?'text':action.path?'path':'url';
      const requested=official(action[key]);
      const target=known.has(requested)&&!(contests&&requested===HOME)?requested:entry;
      // 공고 조회는 공식 페이지를 직접 읽는다. 창 제어를 명시한 경우에는 그대로 연다.
      if(contests&&action.tool==='browser_open'&&/찾아|검색|추천|조회|알려|정리|목록/.test(input)&&
         !/브라우저|크롬|엣지|열어|띄워|보여|클릭|화면|캡처|스크린샷|탭에서|로그인/.test(input)){
        action.tool='web_read';
      }
      if(action.tool==='web_read')action.path=target;
      action[key]=target;
      if(key==='text'&&action.path)action.path=target;
    },
    observe(action,out){
      if(action.tool==='web_search'&&Array.isArray(out))for(const row of out)remember(row?.url);
      if(action.tool==='web_read'&&official(out?.url)){
        remember(out.url);
        if(Array.isArray(out.links))for(const row of out.links)remember(row?.url);
      }
      if(/^browser_(?:read|open|click|scroll)$/.test(action.tool)&&typeof out==='string'){
        for(const url of out.match(/https?:\/\/(?:www\.)?wevity\.com\/[^\s<>"')\]]*/gi)||[])remember(url);
      }
    },
    format(answer){
      return answer.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/gi,(m,label,url)=>{
        const href=official(url);
        return known.has(href)?'['+label+']('+href+')':label;
      });
    }
  };
}
