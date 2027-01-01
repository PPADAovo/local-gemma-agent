// 날씨 예보 (초안: 제미나이, 검토·보완: Claude, 2026-12-23)
// 로컬 모델이 보는 검색 결과에는 제목과 주소만 있어, 숫자를 하나도 못 보고 "비 소식이 없으니 우산은 필요 없다"고 지어냈습니다.
// 날씨를 찾는 검색어면 Open-Meteo(무료, 키 없음, 비상업용, CC BY 4.0)의 실제 예보를 검색 결과 맨 앞에 붙입니다. 보내는 것은 지역 이름과 좌표뿐입니다.
const ASKS=/날씨|기온|강수|강우|일기\s*예보|우산|몇\s*도(?![가-힣])|(?:비|눈)(?:가|이)?\s*(?:오|올|와|내리|소식|예보)|weather|forecast/i;
// 날씨라는 낱말이 들어간 다른 일(영화 제목, 앱 만들기, 지난 날씨, 뉴스)입니다.
const OTHER=/영화|노래|가사|드라마|소설|앱|어플|위젯|만들|만드|코드|api|주가|주식|작년|지난|어제|그저께|평년|평균|역대|미세\s*먼지|매출/i;
// 광주는 광역시로 봅니다. 경기도 광주는 "경기 광주"라고 했을 때만입니다.
const CITIES={서울:[37.567,126.978],부산:[35.180,129.076],인천:[37.456,126.705],대구:[35.871,128.601],대전:[36.350,127.385],광주:[35.160,126.853],울산:[35.538,129.311],세종:[36.480,127.289],
  수원:[37.264,127.029],용인:[37.241,127.178],성남:[37.420,127.127],고양:[37.658,126.832],일산:[37.658,126.770],분당:[37.383,127.119],의정부:[37.738,127.034],안양:[37.394,126.957],안산:[37.322,126.831],부천:[37.503,126.766],광명:[37.479,126.865],평택:[36.992,127.113],화성:[37.200,126.831],동탄:[37.200,127.097],시흥:[37.380,126.803],김포:[37.615,126.716],파주:[37.760,126.780],이천:[37.272,127.435],하남:[37.539,127.215],구리:[37.594,127.130],남양주:[37.636,127.217],군포:[37.361,126.935],의왕:[37.345,126.968],오산:[37.150,127.077],양주:[37.785,127.046],여주:[37.298,127.637],안성:[37.008,127.280],포천:[37.895,127.200],동두천:[37.904,127.061],과천:[37.429,126.988],가평:[37.831,127.510],양평:[37.492,127.488],
  청주:[36.642,127.489],충주:[36.991,127.926],제천:[37.133,128.191],천안:[36.815,127.114],아산:[36.790,127.002],공주:[36.447,127.119],서산:[36.785,126.450],당진:[36.890,126.646],논산:[36.187,127.099],보령:[36.333,126.613],
  춘천:[37.881,127.730],원주:[37.342,127.920],강릉:[37.752,128.876],속초:[38.207,128.592],동해:[37.525,129.114],삼척:[37.450,129.165],태백:[37.164,128.986],평창:[37.371,128.390],
  전주:[35.824,127.148],군산:[35.968,126.737],익산:[35.948,126.958],정읍:[35.570,126.856],목포:[34.812,126.392],여수:[34.760,127.662],순천:[34.951,127.487],광양:[34.940,127.696],나주:[35.016,126.711],
  포항:[36.019,129.344],경주:[35.856,129.225],구미:[36.120,128.344],안동:[36.568,128.730],김천:[36.140,128.114],영주:[36.806,128.624],경산:[35.825,128.741],창원:[35.228,128.681],진주:[35.180,128.108],김해:[35.228,128.889],양산:[35.335,129.037],거제:[34.881,128.621],통영:[34.854,128.433],밀양:[35.504,128.747],
  제주:[33.500,126.531],제주도:[33.500,126.531],서귀포:[33.254,126.560],울릉도:[37.484,130.906],독도:[37.241,131.867]};
const SKY={0:'맑음',1:'대체로 맑음',2:'구름 조금',3:'흐림',45:'안개',48:'서리 안개',51:'약한 이슬비',53:'이슬비',55:'강한 이슬비',56:'어는 이슬비',57:'강한 어는 이슬비',61:'약한 비',63:'비',65:'강한 비',66:'어는 비',67:'강한 어는 비',
  71:'약한 눈',73:'눈',75:'강한 눈',77:'싸락눈',80:'약한 소나기',81:'소나기',82:'강한 소나기',85:'약한 소낙눈',86:'강한 소낙눈',95:'뇌우',96:'우박을 동반한 뇌우',99:'강한 우박을 동반한 뇌우'};
const NOT_PLACE=/^(?:오늘|내일|모레|글피|낼|지금|현재|이번|다음|금주|차주|주말|주간|평일|아침|점심|저녁|오전|오후|새벽|밤|낮|월|화|수|목|금|토|일|[월화수목금토일]요일|기상청|날씨누리|네이버|구글|다음날|당일|날씨|기온|온도|강수|강수량|강수확률|강우|강우량|확률|예보|일기예보|일기|최고|최저|최고기온|최저기온|체감|체감온도|습도|바람|풍속|우산|우비|비|눈|소식|여부|정보|실시간|시간별|시간대별|일별|일주일|한주|전국|필요|필요한지|챙겨|챙겨야|가져가야|가져갈까|챙길까|되나|되나요|돼|돼요|될까|될까요|해|해줘|할까|하나|좀|있나|있는지|올까|오나|오는지|와|알려줘|어때|어떤지|어떻게|검색|확인|조회|홈페이지|사이트|한국|대한민국|국내|우리|동네|근처|여기|weather|forecast|today|tomorrow|korea)$/i;
const base=word=>word.replace(/(?:특별자치시|특별자치도|특별시|광역시)$/,'').replace(/(?<=[가-힣]{2})(?:시|군|구)$/,'');
export function placeOf(query){
  const text=String(query||'').normalize('NFC').replace(/\d{4}\s*[년.\-/]\s*\d{1,2}\s*[월.\-/]\s*\d{1,2}\s*일?|\d{1,4}\s*(?:년|월|일|시|분|도|주|박|%)|\d+/g,' ').replace(/(날씨|기온|강수\s*확률|강수량|일기\s*예보|예보|우산)/g,' $1 ').replace(/[^\p{L}\s]/gu,' ');
  if(/경기(?:도)?\s*광주/.test(text))return {name:'경기 광주',at:[37.429,127.255]};
  const words=text.split(/\s+/).flatMap(word=>{const bare=word.replace(/(?:에서는|에서|에는|에|은|는|이|가|의|도|쪽|지역)$/,'');return bare!==word&&bare.length>1?[word,bare]:[word];}).filter(word=>word.length>1&&!NOT_PLACE.test(word));
  for(const word of words){const name=CITIES[word]?word:base(word);if(Object.hasOwn(CITIES,name))return {name,at:CITIES[name]};}
  return words.length?{words:[...new Set(words)].slice(0,3)}:null;
}
const json=async url=>{const r=await fetch(url,{redirect:'error',headers:{accept:'application/json'},signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error('날씨 응답 '+r.status);return r.json();};
export async function forecast(query,{fetchJson=json}={}){
  const text=String(query||'');
  if(!ASKS.test(text)||OTHER.test(text)||text.length>120)return null;
  let place=placeOf(text);
  if(!place)return null;
  if(!place.at){
    // 표에 없는 곳(해외, 구·동)은 이름이 그대로 맞을 때만 씁니다. 비슷한 이름의 엉뚱한 도시 예보를 주면 틀린 답이 됩니다.
    let found=null;
    for(const word of place.words){
      const list=(await fetchJson('https://geocoding-api.open-meteo.com/v1/search?name='+encodeURIComponent(word)+'&count=5&language=ko&format=json').catch(()=>null))?.results||[];
      const same=list.filter(hit=>[word,base(word)].map(x=>x.toLowerCase()).some(want=>[hit.name,base(String(hit.name||''))].map(x=>String(x).toLowerCase()).includes(want)));
      found=same.find(hit=>hit.country_code==='KR')||same[0];
      if(found)break;
    }
    if(!found)return null;
    place={name:[found.country_code==='KR'?'':found.country,found.name].filter(Boolean).join(' '),at:[found.latitude,found.longitude]};
  }
  const data=await fetchJson('https://api.open-meteo.com/v1/forecast?latitude='+place.at[0]+'&longitude='+place.at[1]+
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum&current=temperature_2m,weather_code&timezone=auto&forecast_days=8').catch(()=>null);
  const day=data?.daily;
  if(!Array.isArray(day?.time)||!day.time.length)return null;
  const value=(list,i,unit)=>Number.isFinite(list?.[i])?Math.round(list[i]*10)/10+unit:'정보 없음';
  const lines=day.time.map((date,i)=>date+'('+'일월화수목금토'[new Date(date+'T00:00:00Z').getUTCDay()]+(['·오늘','·내일','·모레'][i]||'')+'): '+(SKY[day.weather_code?.[i]]||'정보 없음')+
    ', 최저 '+value(day.temperature_2m_min,i,'도')+', 최고 '+value(day.temperature_2m_max,i,'도')+', 강수확률 '+value(day.precipitation_probability_max,i,'%')+', 강수량 '+value(day.precipitation_sum,i,'mm'));
  const now=Number.isFinite(data.current?.temperature_2m)?'지금 '+value([data.current.temperature_2m],0,'도')+', '+(SKY[data.current.weather_code]||'정보 없음')+'. ':'';
  return {title:place.name+' 날씨 예보 (Open-Meteo)',url:'https://open-meteo.com/',snippet:now+'아래는 '+place.name+'의 실제 예보입니다. 이 숫자로 답하고 출처(Open-Meteo)를 적으세요. 없는 날짜는 예보가 아직 없는 것입니다.\n'+lines.join('\n')};
}
