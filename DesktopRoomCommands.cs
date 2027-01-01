using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

// AI 회의실에서 말로 하는 설정과, 끝났을 때 보여 줄 짧은 안내 (2026-12-23, 초안: 제미나이, 검토·재구성: Claude)
// - 계기: "할수있는 최대모델로 설정"이라고 했더니 설정은 안 바꾸고 AI 세 명이 4분 동안 토론한 뒤 "검증 보류 · 2회 연속 미해결 · …"로 끝남.
// - 설정하라는 말만 있을 때 앱이 바로 바꿉니다. 아는 낱말로만 된 글이어야 하고, 다른 말이 하나라도 남으면 설정으로 보지 않습니다
//   ("최대 모델로 설정하는 버튼 넣어줘", "자동차 모델 비교해줘", "최고 모델이 뭐야?"는 예전처럼 회의로 갑니다).
// - 화면과 상관없는 규칙만 둡니다. 화면은 DesktopRoomSettings.cs에 있습니다.
sealed class RoomWish {
    public List<int> Seats=new List<int>();          // 자리 번호. 비어 있으면 모두
    public string Model="",Version="",Effort="";     // Model: "" 그대로, max, min, default, 또는 계열 이름(opus 등)
}
static class RoomCommands {
    public const string Undo="undo",Menu="menu";
    static readonly string[][] Families={
        new[]{"hydrogen","0","하이드로젠|hydrogen"},new[]{"helium","0","헬륨|helium"},new[]{"neon","0","네온|neon"},new[]{"carbon","0","카본|carbon"},
        new[]{"haiku","1","하이쿠|haiku"},new[]{"sonnet","1","소넷|소네트|sonnet"},new[]{"opus","1","오푸스|오퍼스|opus"},new[]{"fable","1","페이블|fable"},
        new[]{"luna","2","루나|luna"},new[]{"terra","2","테라|terra"},new[]{"astra","2","아스트라|astra"},new[]{"sol","2","솔(?=\\s*(?:로|모델|\\d|$))|sol(?![a-z])"},
        new[]{"instant","2","인스턴트|instant"},new[]{"thinking","2","씽킹|띵킹|thinking"},new[]{"pro","2","프로(?=\\s*(?:로|모델|$))|pro(?![a-z])"}};
    const string Service="(?<gemini>제미나이|제미니|잼민이|gemini)|(?<claude>클로드|claude)|(?<gpt>챗\\s*지피티|지피티|쥐피티|챗\\s*gpt|gpt)";
    static readonly Regex Token=new Regex("\\G(?:"+Service+
        "|(?<family>"+String.Join("|",Families.Select(f=>f[2]))+")"+
        "|(?<think>생각하는\\s*(?:수준|정도)|(?:생각|추론|사고)(?:\\s*(?:수준|등급|강도|깊이|정도|단계))?|effort|reasoning|답변\\s*지침)"+
        "|(?<noun>모델(?:명|들)?|두뇌|model)"+
        "|(?<undo>원래(?:\\s*(?:대로|쓰던|있던|걸|거))?|되돌려|되돌리|이전(?:\\s*(?:걸|거|것))?|아까(?:\\s*(?:걸|거|것))?|복구|복원|취소)"+
        "|(?<default>기본(?:값|\\s*설정)?|디폴트|초기(?:값|화)?|default)"+
        "|(?<ultra>울트라|ultra)|(?<xhigh>x\\s*high|엑스\\s*하이|(?:매우|아주|엄청)\\s*(?:높(?:게|음|은)|깊(?:게|은)))"+
        "|(?<max>(?:제일|가장|젤|최대한)\\s*(?:좋은|똑똑한|쎈|센|강한|강력한|높(?:은|게)|큰|비싼|깊(?:은|게)|위)|최대(?:한|치)?|최고(?:급)?|최상(?:위|급)?|최강|상위|맥스|max(?:imum)?|풀(?=\\s*(?:로|파워)))"+
        "|(?<min>(?:제일|가장|젤|최대한)\\s*(?:빠른|가벼운|싼|저렴한|작은|낮(?:은|게)|얕(?:은|게))|빠른|빠르게|가벼운|가볍게|저렴한|최소|최저|min(?:imum)?)"+
        "|(?<high>높(?:게|음|은)|깊(?:게|은)|하이(?!드|쿠)|high|좋은|똑똑한)|(?<medium>중간|보통|미디엄|medium)|(?<low>낮(?:게|음|은)|얕(?:게|은)|로우|low)"+
        "|(?<number>\\d+(?:\\.\\d+)?)"+
        "|(?<order>설정|세팅|셋팅|변경|바꿔|바꾸|바꿈|교체|전환|적용|맞춰|맞추|올려|올리|내려|내리|낮춰|낮추|높여|높이|사용|써|쓰|돌려|돌리|지정|선택|골라|고르|박아|부탁|가자|ㄱㄱ+|고고|해|하)"+
        "|(?<all>모두|전부|전원|다들|다같이|셋\\s*다|넷\\s*다|[세네]\\s*명\\s*(?:다|모두)|각자|각각|싹|모든|다(?![가-힣]))"+
        "|(?<filler>(?:할|쓸|고를|선택할|사용할|될)\\s*수\\s*있는|가능한|지금|이제|다음\\s*부터|다음부턴|앞으로(?:는)?|그냥|일단|걍|제발|빨리|바로|한\\s*번에|이번(?:엔|에는)?|좀|이\\s*방|여기|회의실|회의|참여자(?:들)?|참가자(?:들)?|에이전트(?:들)?|로컬|ai(?:들)?|에이아이(?:들)?|제공(?:되는|하는)|있는|중(?:에서|에)?|버전|등급|성능|수준|단계|급|것|걸|거|꺼|"+
            "으로|에서|부터|까지|한테|에게|에는|에|로|은|는|이|가|을|를|의|도|만|과|와|랑|하고|그리고|및|줄\\s*수\\s*있(?:어|나|니)(?:요)?|주세요|줄래(?:요)?|줘(?:요)?|주라|라|자|놔|둬|봐|요|고|"+
            "[\\s,.!~·/\\-+&]+))",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
    static readonly string[] Levels={"max","min","default","high","medium","low","xhigh","ultra"};

    // 설정하라는 말이면 무엇을 바꿀지, 아니면 null. names는 자리마다 사용자가 붙인 이름입니다("검토는 오푸스로").
    public static List<RoomWish> Read(string text,string[] names,int seats){
        string line=(text??"").Normalize().Trim();
        if(line.Length==0||line.Length>90||line.IndexOf('\n')>=0||line.IndexOf('?')>=0)return null;
        // "모델은 바꾸지 말고 생각 수준만 최대로"는 하지 말라는 부분만 뺍니다.
        line=Regex.Replace(line,@"(?:제미나이|클로드|지피티)?(?:은|는)?\s*(?:모델|생각(?:\s*수준)?)(?:은|는|을|를)?\s*(?:그대로\s*(?:두고|놔두고)|(?:바꾸|변경하|건드리)지\s*말고)\s*,?\s*","");
        if(Regex.IsMatch(line,@"지\s*(?:마|말|않)"))return null;
        var called=(names??new string[0]).Select((name,slot)=>new{name=name??"",slot}).Where(x=>x.name.Length>0).OrderByDescending(x=>x.name.Length).ToArray();
        var wishes=new List<RoomWish>();var wish=new RoomWish();
        bool order=false,noun=false,think=false,thinking=false,undo=false,toward=false;string pending="";
        Action close=()=>{
            if(pending!=""){Put(wish,pending,false);pending="";}
            if(wish.Model!=""||wish.Effort!="")wishes.Add(wish);
            wish=new RoomWish();thinking=false;
        };
        for(int at=0;at<line.Length;){
            var mine=called.FirstOrDefault(x=>String.Compare(line,at,x.name,0,x.name.Length,StringComparison.OrdinalIgnoreCase)==0);
            int service=-1,seat=-1,length;
            Match m=null;
            if(mine!=null){seat=mine.slot;length=mine.name.Length;}
            else{
                m=Token.Match(line,at);
                if(!m.Success||m.Length==0)return null;
                length=m.Length;
                service=m.Groups["gemini"].Success?0:m.Groups["claude"].Success?1:m.Groups["gpt"].Success?2:-1;
            }
            at+=length;
            if(service>=0||seat>=0){
                // "gpt-6.3-astra"의 숫자는 버전이고, "클로드 2"의 숫자는 두 번째 자리입니다.
                if(service>=0){
                    var second=Regex.Match(line.Substring(at),@"^\s*([2-9])(?=\s*(?:은|는|이|가|을|를|도|만|의|[,\s]))(?!\s*\.)");
                    seat=service;if(second.Success){seat=service+3*(Int32.Parse(second.Groups[1].Value)-1);at+=second.Length;}
                }
                if(pending!=""&&(wish.Seats.Count>0||wish.Model!="")||wish.Model!=""||wish.Effort!="")close();
                if(seat>=seats&&seats>0)return null;
                if(!wish.Seats.Contains(seat))wish.Seats.Add(seat);
                continue;
            }
            if(m.Groups["family"].Success){
                var family=Families.First(f=>Regex.IsMatch(m.Value,"^(?:"+f[2].Replace("(?=\\s*(?:로|모델|\\d|$))","").Replace("(?=\\s*(?:로|모델|$))","")+")$",RegexOptions.IgnoreCase));
                if(wish.Model!=""&&wish.Model!=family[0])close();
                if(pending!=""){wish.Effort=pending;pending="";}
                wish.Model=family[0];thinking=false;
                if(wish.Seats.Count==0)wish.Seats.Add(-1-Int32.Parse(family[1])); // 그 회사 자리 모두
                continue;
            }
            if(m.Groups["think"].Success){think=true;thinking=true;if(pending!=""){wish.Effort=pending;pending="";}continue;}
            if(m.Groups["noun"].Success){noun=true;thinking=false;if(pending!=""){Put(wish,pending,false);pending="";}continue;}
            if(m.Groups["undo"].Success){undo=true;continue;}
            if(m.Groups["number"].Success){wish.Version=m.Value;continue;}
            if(m.Groups["order"].Success){order=true;continue;}
            string level=Levels.FirstOrDefault(name=>m.Groups[name].Success);
            if(level!=null){
                if(thinking||wish.Model!=""&&wish.Model!=level)wish.Effort=level;
                else if(noun&&wish.Model=="")Put(wish,level,false);
                else pending=level;
                if(m.Value.EndsWith("게"))toward=true; // "생각 수준 낮게"
                continue;
            }
            toward=Regex.IsMatch(m.Value,"^(?:으로|로)$");
        }
        bool named=wish.Seats.Count>0||wishes.Count>0;
        close();
        if(undo)return wishes.Count==0&&(noun||think||order||toward)?new List<RoomWish>{new RoomWish{Model=Undo}}:null;
        if(!order&&!toward&&!line.EndsWith("대로"))return null;
        // "최대로 설정"처럼 무엇을 최대로 할지 없으면 설정으로 단정하지 않습니다.
        if(!noun&&!think&&!named&&!wishes.Any(w=>Families.Any(f=>f[0]==w.Model)))return null;
        if(wishes.Count==0)return noun&&order?new List<RoomWish>{new RoomWish{Model=Menu}}:null;
        // 모델만 말했으면 생각 수준은 그대로 둡니다(사용량이 크게 늘 수 있어 말한 것만 바꿉니다). 기본값은 둘 다 처음으로 돌립니다.
        foreach(var w in wishes)if(w.Effort==""&&w.Model=="default")w.Effort="default";
        if(wishes.Count==1&&wishes[0].Seats.Count==0&&wishes[0].Version!="")return null;
        return wishes;
    }
    // 방금 설정을 바꾼 바로 다음에만 씁니다. 그때가 아니면 무엇을 되돌리라는 말인지 알 수 없습니다.
    public static bool IsUndo(string text){
        return Regex.IsMatch((text??"").Trim(),@"^(?:아니\s*|다시\s*|방금\s*(?:거|것|걸)?\s*)*(?:원래(?:\s*대로)?|되돌려|되돌리|취소|복구|원상\s*복구)(?:로)?\s*(?:되돌려|되돌리|해|하|바꿔)?\s*(?:놔|둬)?\s*(?:줘(?:요)?|주세요|라|자)?\s*[.!~]*$");
    }
    static void Put(RoomWish wish,string level,bool effort){
        if(!effort&&(level=="max"||level=="min"||level=="default"))wish.Model=level;
        else if(!effort&&level=="high")wish.Model="max";
        else if(!effort&&level=="low")wish.Model="min";
        else wish.Effort=level;
    }
    // 이 말이 이 자리에 해당하는지. -1, -2, -3은 회사 전체입니다.
    public static bool For(RoomWish wish,int slot){
        return wish.Seats.Count==0||wish.Seats.Contains(slot)||wish.Seats.Contains(-1-slot%3);
    }

    // ── 모델 고르기 ──
    public const string Opus56="claude-opus-5-6";
    public static bool IsOpus56(string want,string version){return want=="opus"&&version=="5.6";}
    // 버전은 "gpt-6.3-astra"의 6.3, "claude-opus-5-5"의 5.5입니다. 날짜(20251001)는 버전이 아닙니다.
    public static double VersionOf(string id){
        var m=Regex.Match(id??"",@"(?<![\d.])(\d{1,2})(?:[.-](\d{1,2}))?(?![\d])");
        return m.Success?Double.Parse(m.Groups[1].Value+"."+(m.Groups[2].Success?m.Groups[2].Value:"0"),System.Globalization.CultureInfo.InvariantCulture):0;
    }
    static readonly string[] GradeNames={"낮음","보통","조금 높음","높음"};
    // grade는 앱의 모델 등급표(ModelLabel)를 그대로 씁니다. 등급을 모르는 새 모델은 멋대로 고르지 않고 맨 뒤에 둡니다.
    public static string Pick(IEnumerable<string> ids,Func<string,string> grade,string want,string version){
        if(IsOpus56(want,version))return ids.FirstOrDefault(id=>id==Opus56);
        var known=ids.Where(id=>!String.IsNullOrEmpty(id)).Select(id=>new{id,rank=Array.IndexOf(GradeNames,grade(id)),version=VersionOf(id)}).ToArray();
        if(want=="max")return known.OrderByDescending(x=>x.rank).ThenByDescending(x=>x.version).ThenBy(x=>x.id,StringComparer.Ordinal).Select(x=>x.id).FirstOrDefault();
        if(want=="min")return known.Where(x=>x.rank>=0).OrderBy(x=>x.rank).ThenByDescending(x=>x.version).Select(x=>x.id).FirstOrDefault();
        return known.Where(x=>x.id.Split('-').Any(part=>String.Equals(part,want,StringComparison.OrdinalIgnoreCase)))
            .Where(x=>String.IsNullOrEmpty(version)||Math.Abs(x.version-VersionOf(version))<0.001||version.IndexOf('.')<0&&(int)x.version==(int)VersionOf(version))
            .OrderByDescending(x=>x.version).Select(x=>x.id).FirstOrDefault();
    }
    static readonly string[] EffortOrder={"none","minimal","low","medium","high","xhigh","max","ultra"};
    // supported는 "low medium high"처럼 그 모델이 받는 수준입니다. 없는 수준을 고르면 가장 가까운 낮은 쪽으로 맞춥니다.
    public static string PickEffort(string supported,string want,string current){
        var list=(supported??"").Split(new[]{' '},StringSplitOptions.RemoveEmptyEntries).Where(EffortOrder.Contains).OrderBy(x=>Array.IndexOf(EffortOrder,x)).ToArray();
        if(want=="")return list.Contains(current)?current:"";
        if(want=="default"||list.Length==0)return "";
        if(want=="max")return list[list.Length-1];
        if(want=="min")return list.FirstOrDefault(x=>x!="none")??list[0];
        return list.LastOrDefault(x=>Array.IndexOf(EffortOrder,x)<=Array.IndexOf(EffortOrder,want))??list[0];
    }

    // ── 이름과 역할 ── "클로드 이름을 검토로 바꿔줘", "제미나이는 조사 맡아줘". {자리, "name"|"role", 값} 또는 null
    public static object[] ReadPersona(string text,string[] names,string[] roles){
        string line=(text??"").Normalize().Trim().TrimEnd('.','!','~',' ');
        if(line.Length>70||line.IndexOf('\n')>=0||line.IndexOf('?')>=0||Regex.IsMatch(line,@"지\s*(?:마|말|않)"))return null;
        string who="(?:"+Service+(names==null?"":String.Concat(names.Select((n,i)=>String.IsNullOrEmpty(n)?"":"|(?<seat"+i+">"+Regex.Escape(n)+")")))+@")(?:\s*(?<nth>[2-9])(?=\s|의|은|는|을|를|이|가))?";
        const string end=@"\s*(?:바꿔|변경|설정|정해|지정|불러|해|하자|부탁|시켜|맡겨|맡아|맡게\s*해|둬)?\s*(?:해)?\s*(?:줘|주세요|줄래|라|봐|놔|둬)?$";
        var m=Regex.Match(line,"^"+who+@"(?:의|은|는|을|를)?\s*이름(?:을|은|는)?\s*[""'“‘]?(?<name>[^""'”’]{1,16}?)[""'”’]?\s*(?:이?라고|으로|로)"+end,RegexOptions.IgnoreCase);
        string kind="name";
        if(!m.Success){
            kind="role";
            string known=String.Join("|",roles.OrderByDescending(r=>r.Length).Select(r=>Regex.Escape(r).Replace("\\ ","\\s*")));
            m=Regex.Match(line,"^"+who+@"(?:의|은|는|을|를|이|가|한테|에게)?\s*(?:역할(?:을|은|는)?\s*)?(?<name>"+known+@")\s*(?:역할|담당)?\s*(?:으로|로|을|를)?"+end,RegexOptions.IgnoreCase);
            if(!m.Success||!Regex.IsMatch(line,"역할|담당|맡|시켜"))return null;
        }
        int slot=m.Groups["gemini"].Success?0:m.Groups["claude"].Success?1:m.Groups["gpt"].Success?2:-1;
        for(int i=0;names!=null&&slot<0&&i<names.Length;i++)if(m.Groups["seat"+i].Success)slot=i;
        if(m.Groups["nth"].Success)slot+=3*(Int32.Parse(m.Groups["nth"].Value)-1);
        string value=m.Groups["name"].Value.Trim();
        if(kind=="role")value=roles.First(r=>Regex.Replace(r,@"\s","")==Regex.Replace(value,@"\s",""));
        return slot<0||value==""?null:new object[]{slot,kind,value};
    }

    // ── 고칠 대상이 이 앱인지 ── 폴더를 고르지 않은 회의에서 "에이전트 말투 바꿔줘"의 에이전트는 이 앱입니다.
    public static bool ThisApp(string text){
        string t=text??"";
        return Regex.IsMatch(t,@"(?:^|[\s,])(?:(?:이|우리|내|지금|현재|여기|로컬)\s*)?(?:에이전트|회의실|이\s*(?:앱|프로그램)|로컬\s*젬마)(?:에서도|에서|에도|에|의|이|가|을|를|은|는|도)?(?=[\s,.!]|$)")&&
            !Regex.IsMatch(t,@"다른\s*(?:앱|프로젝트|폴더|파일|에이전트)|(?:내가|제가)\s*(?:만든|작성한)|[A-Za-z]:[\\/]|https?://|부동산|여행\s*에이전트|에이전트\s*(?:란|이란|가\s*뭐|뜻)");
    }
    // "응답 제한 시간 10분으로 설정해줘", "알림 꺼줘"도 앱을 바꾸라는 말입니다.
    public static bool SetsUp(string text){
        string t=text??"";
        return !Regex.IsMatch(t,@"\?\s*$|어떻게(?!든)|(?:하는|바꾸는|설정하는)\s*(?:방)?법|방법(?:만|을|좀)?\s*알려|알려\s*(?:줘|주세요)|지\s*(?:마|말|않)|의견|토론|추천")&&
            Regex.IsMatch(t,@"(?:설정|세팅|셋팅|구성|지정|조정|제한|고정|통일)(?:을|를|도|좀|까지)?\s*(?:새로\s*|다시\s*)?(?:해|바꿔|변경|고쳐|맞춰)?\s*(?:줘(?!서|야|도|라고)|주세요|주라(?!고)|줄래|놔|둬|하자|하라(?!고)|(?=[.!~]*\s*$))|(?:켜|꺼|끄게|숨겨|보이게\s*해|안\s*보이게\s*해)\s*(?:줘(?!서|야|도|라고)|주세요|주라(?!고)|줄래|놔|둬|(?=[.!~]*\s*$))");
    }

    // 폴더를 고른 회의에서 "퍼센트 볼드로", "안내가 너무 길어", "전송 버튼이 안 눌려"처럼 짧게 시키거나 불편을 말한 글도 고쳐 달라는 말입니다.
    // "고쳐줘", "추가해줘"가 없다고 의견만 주고받고 끝났습니다(2026-12-23). 묻는 말, 답변을 두고 하는 말, 읽기만 하라는 말은 아닙니다.
    const string Part=@"퍼센트|잔여량|숫자|번호|제목|툴팁|말풍선|안내|문구|알림|팝업|창(?![가-힣]*\s*(?:밖|고))|칸|줄(?=[을를이가도은는\s])|목록|버튼|단추|메뉴|화면|색|글자|글씨|폰트|글꼴|볼드|굵기|배경|테두리|모서리|여백|간격|그림자|아이콘|로고|카드|탭(?=[을를이가도은는에\s])|스크롤|입력|검색|설정|모드|테마|기능|로딩|진행|상태|표시|(?<![A-Za-z])(?:ui|ux|css)(?![A-Za-z])|디자인|레이아웃|네모|채팅|회의실|사이드바|미리보기|전송|앱|에이전트|로그인|단축키|효과|애니메이션|게임|점수|캐릭터|사이트|페이지|링크|항목|코드|프로그램|(?<![가-힣])응답";
    const string Give=@"\s*(?:줘(?!서|야|도|라고)|주세요|주라(?!고)|줄래|놔(?!도|야)|둬|봐(?!도|야)|라(?!고|는)|(?=[.!~]*\s*$))";
    static readonly Regex Replies=new Regex(@"답변|대답|(?<!응)답을|(?<!응)답이|설명|요약|말투|의견|결론|토론|회의록|보고서|발표|과제|대본|일정|약속|메일|카톡|문자|사진|노래|날씨|뉴스|가격");
    static readonly Regex Wonders=new Regex(@"\?\s*$|(?:까|나요|는지|은지|을지|던데|잖아)\s*[.!~]*$|왜\s|왜$|어때|어떤|어떨|무슨|어느|어떻게(?!든|\s*좀|\s*해\s*(?:봐|줘))|(?:뭐|뭔|무엇|누구|언제|어디)(?:야|지|데|냐|니|임|가|에|인|예)|알려|추천|비교|분석|찾아|조사|검토|리뷰|확인|원인|이유|방법|있어\s*[.!~]*$|나아|낫|지\s*(?:마|말|않)");
    static readonly Regex Told=new Regex(
        @"(?:표시|강조|통일|통합|교체|제거|삭제|정렬|고정|분리|이동|확대|축소|적용|반영|추가)(?:을|를|도|좀)?\s*(?:해|시켜)"+Give+
        @"|(?:만들어|지워|없애|띄워|달아|넣어|붙여|맞춰|바꿔|키워|줄여|늘려|옮겨|숨겨|가려|빼)"+Give+
        @"|(?:때|면|옆에|위에|아래에|밑에|마다)\s.*(?:보여|나와|뜨게|나오게|보이게)"+Give,RegexOptions.IgnoreCase);
    static readonly Regex Manner=new Regex(@"[가-힣A-Za-z0-9](?:으로|로|게|처럼|만큼)\s*(?:좀\s*)?(?:해|하고|가자|표시|표시해|통일|변경|맞춰|보여|나와)?(?:줘|주세요|주라)?\s*[.!~]*$");
    static readonly Regex Trouble=new Regex(
        @"너무\s*(?:길|긴|짧|작|크|커|느|많|적|어둡|어두|밝|복잡|딱딱|촌스|흐리|흐려|빨|진하|진해|연하|연해|멀|좁|넓|뚱뚱|헷갈|뻔|시끄)"+
        @"|(?:안|못)\s*(?:되(?:고|네|는데|요|어|ㅁ)|돼|됨|된다|됩니다|눌|열려|열린|닫혀|닫힌|보여|보인|떠|뜬|뜸|뜨네|나와|나온|나옴|움직|저장|켜|꺼|들려|먹|바뀌|바뀜|넘어가|이어)"+
        @"|(?:자꾸|계속|맨날|또)\s*[^.!?\n]{0,12}(?:꺼|멈|튕|사라|떠|뜨|나와|나오|실패|끊|바뀌|풀려)"+
        @"|(?:겹쳐|겹침|겹친|깨져|깨짐|깨진|잘려|잘림|잘린|밀려|밀림|사라져|사라짐|튕겨|튕김|멈춰|멈춤|느려|느림|버벅|끊겨|끊김|이상해|이상함|못생|불편|삐뚤|어긋|흐릿)|(?:오류|에러|버그)(?:가|이)?\s*(?:나|떠|뜸|뜬|남|있음|생)");
    static readonly Regex NotWorking=new Regex(@"(?:(?:작동|동작|반응|실행|클릭|저장|표시|인식|재생|연결|적용)(?:이|을|도|은)?\s*(?:되|하)|열리|눌리|보이|뜨|나오|바뀌|움직이|닫히|켜지|꺼지|넘어가|먹히)지(?:도|를|가)?\s*않(?!아도|고\s*싶|으면|도록|게\s*(?:해|하|좀)|는\s*(?:게|편|걸)\s*(?:좋|나))[가-힣]*|(?:작동|동작|반응|실행|클릭)(?:이|을|도|은)?\s*(?:전혀\s*|잘\s*|아예\s*|제대로\s*)?(?:안\s*(?:해|함|하|한|돼|되|됨)|없)[가-힣]*|먹통[가-힣]*|씹(?:혀|힘|힌|히)[가-힣]*");
    public static bool Changes(string text){
        bool trouble=false,asks=false;
        foreach(string part in Regex.Split(text??"",@"(?<=[.!?~])\s+|[\r\n]+")){
            // "작동하지 않아", "눌리지 않아"는 하지 말라는 말이 아니라 안 된다는 말입니다(2026-12-25 회의실 103: 물음으로 보고 토론만 함).
            string line=NotWorking.Replace(part.Trim()," 안 돼 ");if(line.Trim()=="")continue;
            bool about=Regex.IsMatch(line,Part,RegexOptions.IgnoreCase),reply=Replies.IsMatch(line)&&!Regex.IsMatch(line,@"버튼|메뉴|화면|기능|툴팁|에이전트|앱");
            if(reply)continue;
            // "로딩 중일 때 뭐 하는지 보여줘"처럼 물음 낱말이 들어 있어도 끝이 시키는 말이면 시킨 일입니다.
            bool shows=Regex.IsMatch(line,@"(?:때|면|옆에|위에|아래에|밑에|마다)\s.*(?:보여|표시해|나오게\s*해|보이게\s*해)\s*(?:줘|주세요)?\s*[.!~]*$");
            if(Wonders.IsMatch(line)&&!shows){asks=true;continue;}
            if(Regex.IsMatch(line,@"어떻게\s*(?:좀\s*)?(?:해\s*(?:봐|줘)|좀\s*해)")||about&&(Told.IsMatch(line)||Manner.IsMatch(line)))return true;
            if(about&&Trouble.IsMatch(line))trouble=true;
        }
        // 불편을 적고 "왜 그래?", "원인 알려줘"로 끝냈으면 물어본 것입니다.
        return trouble&&!asks;
    }
    // 고친 직후의 "아니 아직 안되잖아", "그대로야" · 의논하라는 말이 아니라 앞에서 부탁한 일을 마저 고치라는 말입니다(초안: 제미나이).
    // 2026-12-23 11:20 회의: 이 말을 새 질문으로 보고 12분 동안 의논만 두 번 한 뒤 "검증 보류"로 끝났습니다.
    static readonly Regex NotRetry=new Regex(
        @"왜|이유|원인|설명|알려|어떻게|뭐야|무엇|뭔|안\s*해\s*봤|해\s*보지|지\s*(?:마|말)|그대로\s*(?:둬|두|놔|적용|반영|유지|진행|해|가)|똑같이|(?:줘|주세요)\s*[.!~]*$|(?:^|[^안못]\s)잘\s*(?:돼|되|됨|됐)|(?:안\s*)?(?:되|바뀌)면|이해|(?:답|말|결과|내용|대답)(?:이|은|도)\s*똑같|될까|되나|안\s*(?:돼|되)도|상관|괜찮|고마|(?:인|는|은)\s*거\s*(?:맞|아니)");
    static readonly Regex Retry=new Regex(
        @"(?:아직|여전히|다시|계속|또|이거|이게|그거|그게|지금도|역시)(?:도|은|는)?\s*(?:똑같이\s*)?(?:잘\s*)?(?:안\s*(?:돼|되|됨|됐|된)|못\s*(?:해|하)|안\s*(?:나와|떠|보여|바뀌|고쳐)|그래|그러|이래|이러|똑같|그대로)"+
        @"|(?:하나도|전혀|아무것도)\s*안\s*[가-힣]|안\s*(?:바뀌|바뀜|바꼈|변했|고쳐|고쳐졌|없어졌|달라)|(?:바뀐|변한|달라진|고쳐진)\s*(?:게|거|것|건|점)(?:이|가)?\s*(?:하나도\s*)?없|(?:고쳐|해결|바뀌)(?:지지|되지|지)\s*않|해결(?:이|은)?\s*(?:안|못)\s*(?:됐|돼|되|된|했)"+
        @"|(?:^|\s)(?:그대로(?:야|네|인데|임|다|잖아|예요)|똑같(?:은데|아|네|음|잖아|다|아요))|^(?:아니\s*)?안\s*(?:돼|되|됨|된다)(?:요|네|네요|는데|는데요|잖아|잖아요|니까|고|던데)?\s*[?.!~ㅠㅜ]*$|안\s*된다니까|안\s*되잖아");
    public static bool StillBroken(string text){
        string t=Regex.Replace((text??"").Trim(),@"\n?📎.*$","",RegexOptions.Singleline).Trim();
        return t!=""&&t.Length<=60&&!NotRetry.IsMatch(t)&&Retry.IsMatch(t);
    }
    public static string RetryRequest(string previous,string complaint){
        string before=(previous??"").Trim();if(before.Length>6000)before=before.Substring(0,6000);
        return "앞에서 부탁한 일이 아직 안 됩니다. 이미 들어간 수정을 되풀이하지 말고, 지금 코드와 첨부 화면에서 왜 안 되는지 원인을 찾아 파일을 마저 고쳐줘.\n"+
            "사용자가 방금 한 말 · "+(complaint??"").Trim()+"\n앞에서 부탁한 일 · "+before;
    }

    // "마우스 올려놨을 때", "메시지 보내면 꺼져", "전송이 안 돼"는 밖으로 보내라는 말이 아닙니다. "툴팁에 5시간 잔여량도 표시하고 적용해"를 전송 부탁으로 보고
    // 막아, 셋이 의논만 한 채 파일을 하나도 고치지 않았습니다(2026-12-23 10:41 회의). 스친 말만 떼고, "메일로 보내줘"처럼 남은 부탁은 그대로 확인을 거칩니다.
    static readonly Regex Mention=new Regex(
        @"(?:마우스|커서|포인터|손가락|손)(?:를|을|만|로)?\s*(?:그\s*)?(?:위에\s*|살짝\s*|갖다\s*|잠깐\s*)?올(?:려|리)[가-힣]*(?:\s*때(?:마다)?)?"+
        @"|올려\s*(?:놨|놓|뒀|두|둘|둔)[가-힣]{0,4}?(?:\s*때(?:마다)?|면)"+
        @"|(?:위로|위쪽으로|한\s*칸|한\s*줄|조금|살짝)\s*(?:더\s*)?올려"+
        @"|(?:보내|올리|(?:전송|발송|업로드|게시|공유|배포|제출|푸시)\s*하)(?:면(?!\s*(?:돼|되|된|좋겠|안\s*[되돼]))|는데|다가|자마자|는\s*(?:중|동안|도중)|려고\s*(?:하면|할\s*때|누르|하는데|했는데))"+
        @"|(?:보낼|올릴|(?:전송|발송|업로드|게시|공유|배포|제출|푸시)\s*할)\s*때(?:마다)?"+
        @"|(?:전송|발송|업로드|게시|공유|배포|제출|푸시)(?:이|가|은|는|도)?\s*(?:안\s*(?:되|돼|됨|된)|못\s*하|잘\s*안|자꾸|계속|실패|오류|에러|중(?![가-힣])|완료\s*(?:후|되|된|시|메시지|화면|표시|문구|안내|알림)|된|됐|되|돼|보류|기록|내역|상태|칸|시간|속도)"+
        @"|(?:전송|업로드|공유|게시|배포|제출)(?:을|를)?\s*(?:누르면|누를\s*때|눌렀|눌러도|클릭하면)",RegexOptions.IgnoreCase);
    public static string WithoutMention(string text){return Mention.Replace(text??""," ");}
    // "그대로 적용해", "2번으로 해줘", "아까 말한 대로 해" · 앞에서 나온 안을 실제로 하라는 말
    public static bool Agrees(string text){
        const string go=@"(?:(?:적용|반영|진행|수정|변경|구현|실행)(?:을|를)?\s*(?:해|하자|하고|시켜)?|고쳐|바꿔|해|하자|가자|가|ㄱㄱ|고고|부탁해)\s*(?:줘|주세요|주라|봐|라)?";
        return Regex.IsMatch((text??"").Trim(),@"^(?:(?:응|어|그래|좋아|좋네|오케이|오키|ok|ㅇㅋ|ㅇㅇ|네|예)[\s,.!~]*)?(?:그럼\s*|이제\s*|바로\s*)?"+
            @"(?:(?:(?:위에?서?|아까|방금|네가|니가|너희가)?\s*(?:말한|얘기한|제안한|정한|추천한|적은)\s*(?:거\s*)?(?:대로|걸로|것으로)|그대로|그렇게|이대로|이렇게|그걸로|이걸로|그\s*(?:안|방법|방식)(?:대로|으로)|(?:[1-9]|첫|두|세)\s*(?:번(?:째)?|안)(?:\s*(?:안|방법|방식|거|걸|것))?(?:으로|로|대로))\s*(?:다\s*|전부\s*|바로\s*|좀\s*|한번\s*)?"+go+@"|(?<=^[^가-힣]*(?:응|어|그래|좋아|오케이|오키|ok|ㅇㅋ|ㅇㅇ|네|예)[\s,.!~]*)"+go+@")\s*[.!~]*$",RegexOptions.IgnoreCase);
    }

    // ── 끝났을 때 보여 줄 안내 ── {표시(ok, ask, no), 제목, 한 줄 설명, 하실 일} 또는 null(안내가 아님)
    static string Plain(string text,int limit){
        string t=Regex.Replace(Regex.Replace(text??"",@"\*\*|`|^\[[^\]]{1,8}\]\s*",""),@"\s+"," ").Trim();
        t=t.Replace("교차 검토","서로 확인").Replace("미검증","확인 전").Replace("검증","확인").Replace("쟁점","문제");
        if(t.Length<=limit)return t;
        int cut=-1;
        for(int i=Math.Min(limit,t.Length-1);i>limit/3&&cut<0;i--)if((t[i]=='.'||t[i]=='!')&&(i+1==t.Length||t[i+1]==' '))cut=i+1;
        if(cut>0)return t.Substring(0,cut);
        for(cut=limit;cut>limit/2&&t[cut]!=' ';)cut--;
        return t.Substring(0,cut<=limit/2?limit:cut).TrimEnd(' ',',','·')+"…";
    }
    static string Row(string raw,string label){
        var m=Regex.Match(raw,"(?m)^"+label+@" · (.+?)\s*$");
        return m.Success?m.Groups[1].Value:"";
    }
    public const string AnswerLine="답변 있음",StepLine="하실 일",SettingLine="설정 완료";
    public static string[] Closing(string raw){
        string text=(raw??"").Trim();
        Func<string,bool> starts=head=>text.StartsWith(head,StringComparison.Ordinal);
        if(starts(SettingLine+" · ")){
            var rows=text.Split('\n');
            return new[]{"ok",rows[0].Substring(SettingLine.Length+3),String.Join("\n",rows.Skip(1).Where(r=>!r.StartsWith(StepLine+" · "))),Row(text,StepLine)};
        }
        // 목표가 남아 있으면 끝났다고 하지 않습니다(2026-12-27 회의실 112).
        if(starts(RoomBoard.Line)){
            string rest=text.Substring(RoomBoard.Line.Length);int cut=rest.IndexOf(" · 다음 · ",StringComparison.Ordinal);
            if(rest.StartsWith("멈췄습니다"))return new[]{"no","개발을 멈췄습니다","여기까지 한 일은 저장했습니다.","이어서 하려면 “계속 해”라고 보내 주세요."};
            if(rest.StartsWith("시작하지 못했습니다"))return new[]{"no","개발을 시작하지 못했습니다",Plain(rest.Substring(rest.IndexOf(" · ")+3),160),"고친 뒤 “계속 해”라고 보내 주세요."};
            if(cut<0)return new[]{"ok","적어 둔 할 일을 모두 했습니다",rest.Substring(rest.LastIndexOf(" · ")+3),"막힌 일이 있으면 「"+RoomBoard.FileName+"」에서 까닭을 볼 수 있습니다."};
            return new[]{rest.Substring(0,cut).Contains(" 못 끝냄 · ")?"ask":"ok","계속 개발하고 있습니다",rest.Substring(0,cut)+"\n다음 · "+rest.Substring(cut+8),""};
        }
        if(starts("회의 끝 · 답변 완료"))return new[]{"ok","끝났습니다","결과는 바로 위에 있습니다.",""};
        if(starts("회의 끝 · 남은 일 · "))return new[]{"ask","끝났지만 남은 일이 있습니다",Plain(text.Substring(14),170),"“계속”이라고 보내면 이어서 합니다."};
        if(starts("설정 못 함 · "))return new[]{"no","설정을 바꾸지 못했습니다",Plain(text.Split('\n')[0].Substring(text.IndexOf(" · ")+3),120),Row(text,StepLine)};
        if(starts("검증 보류 · 2회 연속 미해결")){
            string step=Plain(Row(text,StepLine),110),answer=Row(text,AnswerLine),issue=Plain(Row(text,"남은 쟁점"),70);
            if(step!="")return new[]{"ask","하실 일이 하나 있습니다",answer!=""?"답은 바로 위에 있습니다.":"",step};
            if(answer!="")return new[]{"ok","답은 바로 위에 있습니다",issue==""?"":"확인하지 못한 것 · "+issue,""};
            return new[]{"no","검증 보류",issue==""?"현재 자료로는 결론을 확인할 수 없습니다.":"남은 쟁점 · "+issue,""};
        }
        if(starts("검증 보류 · 검토 응답 누락"))return new[]{"no","검토 응답 대기","재시도 후에도 검토 답이 없어 기존 결과를 보존했습니다.",""};
        if(starts("검토 보류 · 원인 분석"))return new[]{"ask","AI가 한 명 더 필요합니다","파일은 바꾸지 않았습니다.","참여 AI를 2명 이상 켜고 다시 보내 주세요."};
        // 그림 부탁. 그림이 한 장도 없으면 다 됐다고 하지 않습니다.
        if(starts("그림 완료 · ")||starts("그림 일부 · ")){
            bool whole=starts("그림 완료 · ");string count=text.Split('\n')[0].Substring(8),missing=Plain(String.Join(" ",text.Split('\n').Skip(1)),150);
            return new[]{whole?"ok":"ask",whole?"그림 "+count+"을 그렸습니다":"그림이 "+count+"만 나왔습니다",(missing==""?"":missing+"\n")+"그림을 누르면 크게 보고 저장할 수 있습니다.","고치고 싶으면 “5번 채색해줘”처럼 번호로 말해 주세요."};
        }
        if(starts("그림 실패 · "))return new[]{"no","그림을 받지 못했습니다",Plain(text.Substring(8),170),"“계속”이라고 보내면 같은 그림을 다시 그립니다."};
        if(starts("의논 완료 · 파일을 고쳐야"))return new[]{"ask","의논만 하고 끝난 부탁입니다","파일은 아직 고치지 않았습니다.","“이대로 고쳐줘”라고 보내면 폴더는 알아서 찾아 고칩니다."};
        if(starts("자료 확인 미완료 · "))return new[]{"ask","자료 확인이 남았습니다","작업을 완료하지 못했습니다.","“계속”을 보내면 이전 제안과 보관 자료를 다시 확인합니다."};
        if(starts("사용자 조치 필요 · "))return new[]{"ask","하실 일이 하나 있습니다","",Plain(text.Substring(text.IndexOf(" · ")+3),140)};
        if(starts("프로그램 작업 미완료 · "))return new[]{"no","작업 보류",Plain(text.Substring(text.IndexOf(" · ")+3),140),""};
        if(starts("검토 미완료 · "))return new[]{"no","검토 보류",Plain(text.Substring(text.IndexOf(" · ")+3),140),""};
        if(starts("검토 종료 · 참여자 판정 완료")||starts("검토가 끝났습니다")||starts("최종 담당자 검토 종료 · ")||text=="작업이 완료되었습니다.")
            return new[]{"ok","다 됐습니다",text.Contains("파일 변경은 실행하지 않았습니다")?"파일은 바꾸지 않았습니다.":"",""};
        if(starts("최종 결과를 확인하지 못해"))return new[]{"no","결과 확인 보류","위 기록에서 마지막으로 확인한 단계와 원인을 볼 수 있습니다.",""};
        if(text.Contains("‘계속’을 보내면"))return new[]{"no","잠시 멈췄습니다","여기까지 한 일은 저장했습니다.","이어서 하려면 “계속”이라고 보내 주세요."};
        if(text=="작업이 중단되었습니다."||starts("예기치 않은 오류로 작업이"))return new[]{"no","멈췄습니다",starts("예기치")?"앱에서 오류가 났습니다.":"","다시 하려면 같은 말을 한 번 더 보내 주세요."};
        if(starts("응답 가능한 AI가 남아"))return new[]{"no","답할 수 있는 AI가 없습니다","사용량을 다 썼거나 연결이 끊겼습니다.","잠시 뒤 다시 보내거나 ‘＋’에서 다른 AI를 추가해 주세요."};
        if(starts("일부 답변을 받지 못한 채"))return new[]{"ok","일부 AI 답 없이 끝났습니다","받은 답은 위에 있습니다.",""};
        if(starts("결과 기록을 저장하지 못"))return new[]{"no","결과를 저장하지 못했습니다","답은 위에 있지만 앱을 끄면 사라질 수 있습니다.","필요한 답은 지금 복사해 두세요."};
        return null;
    }
    // 결론을 못 낸 회의의 기록에 덧붙이는 두 줄. 답이 나왔는지와, 사용자만 할 수 있는 일입니다.
    public static string HeldDetails(string step,string summary){
        string gist=AnswerGist(summary);
        return (gist==""?"":"\n"+AnswerLine+" · "+gist)+(String.IsNullOrEmpty(step)?"":"\n"+StepLine+" · "+step);
    }
    // 파일을 고친 뒤의 확인 내역("2개 파일 변경 확인 · 빌드 통과 · 기능 테스트 8개 통과(시험 139건) · …")을 한 문장으로 줄입니다.
    public static string Receipt(string receipt){
        string r=receipt??"";
        var files=Regex.Match(r,@"^(\d+)개 파일 변경 확인");
        bool tested=Regex.IsMatch(r,@"기능 테스트 \d+개 통과"),built=r.Contains("빌드 통과"),untested=tested&&r.Contains("고친 파일의 시험 없음");
        if(!files.Success&&!r.StartsWith("바꾼 파일 없음"))return r;
        string text=files.Success?"파일 "+files.Groups[1].Value+"개를 고쳤"+(untested?"습니다. 앱 기본 시험은 통과했지만 이번에 고친 파일을 직접 확인하는 시험은 없었습니다. 한 번 써 보고 이상하면 알려 주세요.":tested?"고 시험도 통과했습니다.":built?"고 빌드도 됩니다.":"습니다."):"고친 파일은 없"+(tested?"고 시험은 통과했습니다.":"습니다.");
        if(!tested)text+=" 시험은 돌리지 않았으니 한 번 써 보고 이상하면 알려 주세요.";
        if(r.Contains("검토 의견 남음"))text+=" 다른 AI가 남긴 의견은 전체 답변에 있습니다.";
        var older=Regex.Match(r,@"수정 전부터 실패하던 시험 (\d+)건");
        if(older.Success)text+=" 전부터 실패하던 시험 "+older.Groups[1].Value+"건은 그대로입니다.";
        if(r.Contains("종료 미확인"))text+=" 일부 시험은 끝났는지 확인하지 못했습니다.";
        return text+(tested&&!untested&&!r.Contains("검토 의견 남음")&&!older.Success&&!r.Contains("종료 미확인")?" 하실 일은 없습니다.":"");
    }
    // 단계 구분선. "1회차 · 최종 종합 완료"의 초록 표시가 일이 다 된 것처럼 보이던 것도 막습니다.
    public static string Stage(string raw){
        var m=Regex.Match(raw??"",@"^(\d+)회차 · (독립 답변|교차 검토|최종 종합) 완료$");
        if(!m.Success)return raw??"";
        string what=m.Groups[2].Value=="독립 답변"?"각자 답했습니다":m.Groups[2].Value=="교차 검토"?"서로 확인했습니다":"세 답을 합쳐 위에 적었습니다";
        return (m.Groups[1].Value=="1"?"":m.Groups[1].Value+"번째 · ")+what;
    }
    // 진행 중에 지나가는 한 줄. 바꿀 말이 없으면 원문 그대로입니다.
    public static string Passing(string raw){
        string text=raw??"";
        var all=Regex.Match(text,@"^(\d+)명 모두 해결 확인$");
        if(all.Success)return all.Groups[1].Value+"명 모두 같은 결론입니다";
        if(text.StartsWith("최종 정리로 해결 확인 · "))return "의견을 하나로 정리했습니다";
        if(text.StartsWith("검토 종료 · 최종 담당자가"))return "의논을 마치고 이제 직접 처리합니다";
        if(Regex.IsMatch(text,@"^\d+회차 미해결 · "))return "아직 결론이 안 나 한 번 더 확인합니다";
        if(Regex.IsMatch(text,@"^\d+회차 의논 완료 · 구현이 남아"))return "의논을 마치고 이제 파일을 고칩니다";
        var next=Regex.Match(text,@"^(\d+)회차 · 이전 (?:제안을 이어서 검토|결과를 바탕으로)");
        if(next.Success){
            string left=Plain(Row(text,"남은 쟁점"),80);
            return next.Groups[1].Value+"번째 확인"+(left==""?" · 남은 것만 이어서 봅니다":" · 남은 것\n"+left);
        }
        return text;
    }
    // 못 한다는 말뿐인 정리는 답으로 치지 않습니다.
    public static string AnswerGist(string summary){
        string t=Plain(summary,80);
        return t==""||Regex.IsMatch(t,@"적용되지 않|바꾸지 못|변경하지 못|할 수 없|수 없습니다|못했습니다|확인되지 않았습니다\.?$|미확인입니다")&&!Regex.IsMatch(t,@"\*\*|입니다\.|이에요|예요")?"":t;
    }
}
