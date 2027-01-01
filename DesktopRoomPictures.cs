using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Xml.Linq;
using Markdig;
using Map=System.Collections.Generic.Dictionary<string,object>;

// AI 회의실에서 그림을 부탁하면 참여한 AI가 각자 그려 답변 안에 바로 보여 줍니다 (2026-12-25, 초안: 제미나이, 검토·재구성: Claude).
// 회의실 101: "스케치 시안 여러 개 줘", "이런 스타일도 하나 그려주고"에 셋 다 그림 없이 설명과 글자 그림만 답하고 "다 됐습니다"로 끝났습니다.
// 그림을 만드는 일은 room-picture.mjs가 하고, 여기에는 그림 부탁인지 알아보는 규칙과 화면만 둡니다.
static class RoomPictures {
    const RegexOptions Any=RegexOptions.IgnoreCase;
    const string Things=@"그림|이미지|일러스트(?!레이터)|스케치|러프|시안|캐릭터|삽화|도안|원화|초상화|캐리커처|풍경화|로고|엠블럼|마스코트|이모티콘|아이콘|배경\s*화면|컨셉\s*아트|콘셉트\s*아트|만화|사진|컷",
        Give=@"\s*(?:줘(?!서|야|도|라고)|주(?:세요|라(?!고)|고\s*[.!~]*\s*$|면\s*(?:돼|되|된다|됩니다|좋))|줄래|달라(?:고)?|놔|봐(?!도|야)|라(?!는)|(?=\s*(?:$|[.!~,\r\n])))",
        Count=@"(?:\d{1,2}|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|여러|몇)\s*(?:장|가지|개|컷|종|종류|마리|점)";
    // 그리라는 말은 무엇을 그릴지만 알면 그림 부탁입니다.
    static readonly Regex Draw=new Regex(@"(?:그려|(?:스케치|채색|드로잉|일러스트)(?:만|좀|를|도|으로)?\s*(?:한번\s*)?해)"+Give+
        // "세 가지를 그려야지", "세 개를 그리라는 거야"처럼 다그치는 말도 그리라는 말입니다(2026-12-25 회의실 101: 이 말에 토론만 함).
        @"|그려야(?:지|겠지|죠|돼|되|된|한|하|해)(?![^.!\n]*\?)|그리(?:라(?:고|니까|는(?!\s*(?:게|것이|거|건)\s*아니))|란\s*말)(?![^.!\n]*\?)|그려\s*달라",Any);
    static readonly Regex Make=new Regex(@"(?:"+Things+@")[^.!?\n]{0,40}?(?:만들어|만들고\s*싶|뽑아|제작해|디자인해|(?:생성|제작|디자인)(?:을|를|도|까지|만|좀)?\s*(?:좀\s*)?해)"+@"(?:\s*싶|"+Give+")",Any);
    // "여러가지 시안을 줘", "총 9가지의 사진을 나한테 전송해 주면 돼"
    static readonly Regex Hand=new Regex(@"(?:(?:"+Count+@"|다양한|여러)[^.!?\n]{0,14}(?:"+Things+@")|(?:"+Things+@")[^.!?\n]{0,12}"+Count+@")[^.!?\n]{0,30}?(?:(?:보내|보여|뽑아|전송(?:을|를)?\s*해|전달해)"+Give+@"|(?:을|를|만|도|좀|나한테|씩)?\s*(?:줘(?!서|야|도|라고)|주세요|주라(?!고)|달라|부탁|줘야(?:지|겠지|죠|돼|되|된|한|하|해)))|(?:시안|스케치|러프|일러스트)(?:을|를|만|도|좀)?\s*(?:더\s*)?(?:줘(?!서|야|도|라고)|주세요|보내\s*줘|보여\s*줘)",Any);
    // 첨부한 그림을 두고 "이런 동물 샘플도 만들어줘"
    static readonly Regex Like=new Regex(@"(?:이런|이렇게|이\s*(?:느낌|스타일|그림체|화풍)|비슷(?:한|하게))[^.!?\n]{0,30}?(?:만들어|뽑아|생성해|제작해)"+Give,Any);
    // 그림 이야기지만 그림을 만들어 달라는 말이 아닌 것
    static readonly Regex Not=new Regex(@"(?:그리|만드|만들|그려|생성하|뽑)는\s*(?:법|방법|앱|프로그램|사이트|툴|도구|과정|순서)|방법(?:만|을|좀)?\s*알려|추천|나열|목록|(?:특징|장단점|차이|이름)[^.!?\n]{0,8}(?:말해|알려|적어)|설명(?:만|해|좀)|분석|비교해|평가|요약|"+
        @"왜\s[^.!?\n]*(?:야|지|까|냐|나요|죠|어|데)\s*[.?~]*\s*$|(?:뭐|뭔|무엇|누구|어때|어떤\s*게|무슨\s*뜻)[^.!?\n]{0,12}[?.]*\s*$|이유|프롬프트(?:만|를|도|로)?\s*(?:써|적어|만들|알려|줘)|"+
        @"차트|그래프|도표|다이어그램|순서도|흐름도|플로우|마인드\s*맵|구조도|(?<![아까하되으먹너차])지도|수식|와이어\s*프레임|목업|"+
        @"버튼|메뉴|뷰어|갤러리|기능|업로드|다운로드|코드|소스|스크립트|함수|컴포넌트|화면에|크기\s*(?:바|줄|키|맞)|오류|에러|버그|깨져|안\s*(?:떠|보여|나와|돼)|"+
        @"(?:회의실|에이전트|앱|어플|프로그램|사이트|홈페이지|페이지|게임|봇|UI)(?:을|를|의|에|에서|도)?\s*[^.!?\n]{0,14}(?:고쳐|고치|수정|바꿔|추가|넣어|만들어|개발|구현|적용)|"+
        @"[a-z]:[\\/]|\.(?:cs|xaml|[cm]?js|tsx?|jsx|py|html?|css|json|md|pptx?|docx?|xlsx?|pdf)(?![A-Za-z0-9])|영상|동영상|비디오|쇼츠|릴스|움짤|gif|피피티|발표|찾아|검색|다운",Any);
    static IEnumerable<string> Parts(string text){return Regex.Split(text??"",@"(?<=[.!?~])\s+|[\r\n]+|,\s*(?=왜\s)|(?<=라고|니까|잖아|거든|는데)\s+(?=왜\s)").Select(x=>x.Trim()).Where(x=>x!="");}
    // "이미지 생성하라고", "그림 만들라니까", "사진 뽑으란 말이야", "캐릭터 그려 달라고 했잖아"처럼 다그치는 말(2026-12-25: "이미지 생성하라고"에 셋 다 못 만든다는 글만 답함).
    static readonly Regex Urge=new Regex(@"(?:"+Things+@")(?:을|를|도|만|좀|나|이나)?\s*[^.!?\n]{0,20}?(?:(?:생성|제작|전송|첨부|디자인|출력)(?:을|를|도|만|좀)?\s*(?:하|해|시키)|만들|만드|뽑으?|그리|그려|보내|보여|내놓?으?)\s*(?:라(?:고|니까|구|니|잖|는\s*(?:말|거|소리))|란\s*(?:말|거|소리)|달라|달란|랬|줘야|야\s*(?:지|할\s*거)|자고|자니까)(?![^.!\n]*(?:게\s*아니|거\s*아니|\?))",Any);
    static readonly Regex Never=new Regex(@"(?:생성하|그리|만들|뽑|보내|전송하)지\s*(?:마|말|않아도)|안\s*(?:그려|만들어|생성해|보내)도\s*(?:돼|되|괜찮)|(?:그릴|만들|보낼|생성할)\s*필요\s*(?:는\s*|가\s*)?없",Any);

    // attached: 이번 말에 그림을 붙였는지
    static readonly Regex Critique=new Regex(@"검토|리뷰|피드백|짚어|보완할\s*점|헷갈리는|헷갈릴|구별(?:되는지|하기)|파일(?:은|을)?\s*그대로\s*둬",Any);
    public static bool Wants(string request,bool attached){
        return Parts(Regex.Replace(request??"",@"\n?📎.*$","",RegexOptions.Singleline)).Any(line=>
            !Not.IsMatch(line)&&!Never.IsMatch(line)&&(!Critique.IsMatch(line)||Draw.IsMatch(line)||Make.IsMatch(line))&&(Draw.IsMatch(line)||Make.IsMatch(line)||Hand.IsMatch(line)||Urge.IsMatch(line)||attached&&Like.IsMatch(line)));
    }

    // "시안 10가지를 각자 만들고 하나를 대표로": 자료를 찾아보라거나 블렌더 이야기가 섞여 있어도 그림 시안 부탁입니다(2026-12-29).
    // 검색이라는 말 때문에 토론으로, 블렌더라는 말 때문에 한 명만 실행하는 작업으로 넘어갔습니다.
    public static bool Drafts(string request){
        string text=Regex.Replace(request??"",@"\n?📎.*$","",RegexOptions.Singleline);
        return Regex.IsMatch(text,@"시안",Any)&&Regex.IsMatch(text,@"각자|각각|저마다|한\s*(?:명|AI)\s*당|씩",Any)&&Regex.IsMatch(text,Number,Any)&&!PickOnly(text)&&!Never.IsMatch(text)&&
            (!Critique.IsMatch(text)||Draw.IsMatch(text)||Make.IsMatch(text))&&
            !Regex.IsMatch(text,@"(?:코드|스크립트|사이트|홈페이지|영상|버튼|메뉴|UI)(?:로|를|을)?\s*(?:각자\s*)?(?:짜|작성|만들|구현|고쳐)|시안(?:을|은)?\s*(?:검토|평가|비교)만",Any);
    }
    // 여럿 가운데 하나를 스스로 골라 내라는 말
    public static bool Picks(string request){return Regex.IsMatch(request??"",@"대표|(?:가장|제일)\s*자신|하나만\s*(?:골라|뽑아)|베스트",Any);}
    // 이미 그린 것 가운데 고르기만 하라는 말
    public static bool PickOnly(string request){
        string text=request??"";
        return Picks(text)&&!Regex.Matches(text,Number,Any).Cast<Match>().Any(m=>Read(m.Groups[1].Value)>1)&&Regex.IsMatch(text,@"골라|고르|뽑아|표시|정해|선정|제출",Any)&&!Regex.IsMatch(text,@"그려|그리|만들|생성|더\s*줘|채색|고쳐|수정",Any);
    }
    public static bool Pins(string request){return Regex.IsMatch(request??"",@"핀터레스트|pinterest",Any);}
    // 옷에 가린 몸을 정하는 설정 그림인지
    public static bool Body(string request){return Regex.IsMatch(request??"",@"(?:몸|바디|전신)\s*(?:쪽\s*)?(?:의\s*)?털|몸털|옷(?:으로|에)\s*가려",Any);}
    // 글에 적힌 PC 안의 그림. 원화나 지금 모습을 첨부하지 않고 경로로 알려 줄 때 씁니다.
    public static string[] Files(string request){
        return Regex.Matches(request??"",@"[A-Za-z]:\\[^\r\n""<>|?*]+?\.(?:png|jpe?g|webp)(?![A-Za-z0-9])",Any).Cast<Match>().Select(m=>m.Value).Where(File.Exists).Distinct(StringComparer.OrdinalIgnoreCase).Take(6).ToArray();
    }

    // ── 그림을 그리던 방 ── 고치라는 말투를 하나씩 적어 두는 방식은 "보내라고", "너무 진하잖아", "토끼지?"를 번번이 놓쳤습니다.
    // 그래서 거꾸로, 분명히 다른 이야기만 골라내고 나머지는 모두 그림을 다시 그리라는 말로 봅니다(2026-12-25 회의실 101. 초안: 제미나이, 검토·수정: Claude).
    static readonly Regex Stop=new Regex(@"^(?:이제\s*|아\s*|아니\s*)*(?:그만(?:\s*(?:해|그려|하자|할래|둬|둘래))?|됐(?:어|다|고|네)|스톱|stop|취소(?:해|할래)?|멈춰|중지|여기까지(?:만|야|할게)?|하지\s*마|그리지\s*마)(?:줘|요)?[\s.!~ㅋㅎㅠㅜ]*$",Any);
    static readonly Regex Thanks=new Regex(@"^(?:(?:와|오|아|헐|대박|진짜|정말|아주|완전|너무|다|이제|셋\s*다|전부|모두|그래|응|네|어|음)[\s,.!~]*)*(?:고마워|고맙[가-힣]*|감사[가-힣]*|땡큐|수고[가-힣]*|좋(?:아|네|다|아요|네요|은데|습니다)|마음에\s*들어|맘에\s*들어|완벽[가-힣]*|예쁘(?:다|네)|이쁘(?:다|네)|귀엽(?:다|네)|귀여워|멋지(?:다|네)|멋있(?:다|네|어)|잘\s*(?:했|그렸|나왔)[가-힣]*|굿|최고[가-힣]*|오케이|오키|ok|ㅇㅋ|ㅇㅇ|응|네|알겠[가-힣]*|알았[가-힣]*)[\s.!~ㅋㅎㅠㅜ^]*$",Any);
    static readonly Regex Elsewhere=new Regex(@"(?:그리|만드|만들|그려|생성하|뽑|보내)는\s*(?:법|방법|앱|프로그램|사이트|툴|도구|과정|순서)|방법|추천|나열|목록|찾아(?!내서\s*고)|검색|번역|요약|비교해|분석|평가|설명|알려\s*(?:줘|주|달)|정리해|(?:이름|제목|세계관|설정|스토리|줄거리|대사|소개|프로필\s*글|문구|글|프롬프트)(?:을|를|도|만|이나|좀)?\s*[^.!?\n]{0,8}(?:지어|써|적어|짜|만들|정해|알려|줘)|"+
        @"버튼|메뉴|뷰어|갤러리|기능|업로드|다운로드|코드|소스|스크립트|함수|오류|에러|버그|로그인|잔여량|사용량|클릭|눌리|(?:회의실|에이전트|앱|어플|프로그램|사이트|홈페이지|페이지|게임|봇|캘린더|진열장)(?:을|를|의|에|에서|에다|도|이|가)?\s*[^.!?\n]{0,14}(?:고쳐|고치|수정|바꿔|추가|넣어|올려|만들어|개발|구현|적용|안\s|이상)|"+
        @"[a-z]:[\\/]|\.(?:cs|xaml|[cm]?js|tsx?|jsx|py|html?|css|json|md|pptx?|docx?|xlsx?|pdf)(?![A-Za-z0-9])|영상|비디오|쇼츠|릴스|피피티|발표|날씨|일정|메일|카톡",Any);
    static readonly Regex Asking=new Regex(@"[?？][\s.!~ㅋㅎㅠㅜ]*$|(?:뭐야|뭐지|뭔데|뭐임|누구야|누구지|언제야|어디야|얼마야|몇\s*(?:살|개|장|명)(?:이야|이지|인데)?|어때|나을까|좋을까|될까|있을까|맞나|인가|건가|일까|궁금해|나아|낫지)[\s.!~]*$",Any);
    // 묻는 꼴이어도 그림이 마음에 안 든다는 말이거나 왜 안 주느냐는 말
    static readonly Regex Grumble=new Regex(@"왜\s*(?:이래|이렇게|또|자꾸|맨날|계속|아직|안|못|아무|말|답|대답|다|웬|[가-힣]+\s*(?:그려|있|없|들어|나와|나왔|달려|붙|빠|안|못|진하|흐리|크|작|길|짧|바뀌|다르|이래|이렇게))|웬\s|무슨\s*[가-힣]+(?:이|가)\s|아니(?:고|라|잖|지)|잖아|너무|이상(?:해|하|한)|별로|제대로|말귀|(?:그려|생성|보내|만들어|해)\s*(?:달라|주(?:라|면)|줘야)|언제\s*(?:줘|주|보내|그려|나와|돼|되)|(?:안|못)\s*(?:그려|그리|보내|주|줘|만들|생성|해|하)|빠졌|빼먹|빼라|하라(?:고|니까)|라니까|라고\s*(?:했|몇)|(?:그림|사진|이미지|시안)(?:은|는|이|가)?\s*(?:어디|언제|없)|다시|바꿔|고쳐|해\s*줄래|줄\s*수|해\s*줄",Any);
    public static bool Talk(string request){
        string text=Regex.Replace(request??"",@"\n?📎.*$","",RegexOptions.Singleline).Trim();
        if(text==""||text.Length>1500)return false;
        if(Stop.IsMatch(text))return false;
        if(Wants(text,false))return true;
        if(Critique.IsMatch(text)||Thanks.IsMatch(text)||Never.IsMatch(text)||Elsewhere.IsMatch(text)||RoomPrograms.Handles(text))return false;
        return !Asking.IsMatch(text)||Grumble.IsMatch(text);
    }
    // 무엇을 고치라는 내용 없이 달라고만 하는 말("보내라고", "이미지 생성하라고", "다시 생성하라니까 왜 아무 말도 안 하는 건데")
    static readonly Regex Empty=new Regex(@"^(?:(?:아니|아|야|그|그니까|그러니까|그래서|그럼|좀|빨리|얼른|어서|제발|다시|또|지금|당장|그냥|일단|한번|한\s*번|더|계속|나한테|나에게|내게|여기(?:에다|에|다)?|채팅(?:창)?(?:에|으로)?|이미지|그림|사진|시안|스케치|결과물?|총|모두|전부|다|각자|\d{1,2}\s*장(?:씩)?|(?:한|두|세|네|아홉)\s*장(?:씩)?|(?:을|를|은|는|이|가|도|만|부터)(?=[\s.,!?~]|$)|(?:생성|제작|전송|첨부|출력)(?:을|를)?|하[가-힣]{0,6}|해[가-힣]{0,5}|했[가-힣]{0,4}|시키[가-힣]*|시켜[가-힣]*|보내[가-힣]*|보냈[가-힣]*|그리(?:라|란|자|지|기)[가-힣]*|그려[가-힣]*|만들[가-힣]*|만드[가-힣]*|뽑[가-힣]*|내놔[가-힣]*|줘[가-힣]*|주[가-힣]{0,5}|달라[가-힣]*|왜|안|못|아무|말도?|말이야|대답도?|답도?|건데|거야|거냐|뭐|뭐야|뭐해|뭐하는)[\s.,!?~…;ㅡㅋㅎㅠㅜ]*)+$",Any);
    public static bool Bare(string request){return Empty.IsMatch((request??"").Trim());}
    // 새 그림이 아니라 앞 그림을 고쳐 달라는 말인지. 새로 무엇을 그리라는 말이 분명할 때만 새로 그립니다.
    public static bool Redraws(string request){return Edits(request)||Bare(request)||!Afresh.IsMatch(request??"")&&(!Wants(request,false)||Grumble.IsMatch(request??""));}
    public static bool Counted(string request){return Regex.IsMatch(request??"",Number+@"|여러|다양|시안들|몇\s*(?:장|가지|개)|이것저것",Any);}
    // 마지막 그림 뒤에 나온 말 가운데 아직 그림에 반영하지 못한 것까지 묶어 그리는 AI에게 줍니다. 말만 하고 그림이 안 나온 뒤 "보내라고"라고 하면 그 앞의 지적이 진짜 부탁입니다.
    public static string Pending(IEnumerable<string> since,string now){
        string text=(now??"").Trim();
        var left=(since??new string[0]).Select(x=>Regex.Replace(Regex.Replace(x??"",@"\n?📎.*$|\n\n\[자동 적용\][\s\S]*$","",RegexOptions.Singleline),@"\s+"," ").Trim())
            .Where(x=>x!=""&&x!=text&&!Bare(x)&&Talk(x)).Distinct().Reverse().Take(6).Reverse().Select(x=>"- "+(x.Length>600?x.Substring(0,600)+"…":x)).ToArray();
        if(left.Length==0)return text;
        return Bare(text)?"앞 그림을 보고 사용자가 한 아래 말을 빠짐없이 반영해 다시 그립니다.\n"+String.Join("\n",left)+"\n방금 한 말: "+text:
            text+"\n\n[앞 그림을 보고 한 말 · 아직 그림에 반영되지 않았으니 함께 반영합니다. 방금 한 말과 어긋나면 방금 한 말을 따릅니다]\n"+String.Join("\n",left);
    }
    // 토론으로 잘못 넘어갔을 때의 안전장치. "이미지를 만들 수 없습니다", "9장은 아직 생성되지 않았습니다"라고 답하면 앱이 바로 그리기로 넘깁니다.
    static readonly Regex Unable=new Regex(@"(?:이미지|그림|스케치|시안|일러스트|사진|수정본|PNG|\d{1,2}\s*장)[^.!?\n]{0,50}?(?:(?:생성|제작|첨부|전송|출력|그리|그려|만들|만드|보내|보낼|보여)[^.!?\n]{0,16}?(?:수\s*(?:는\s*|가\s*)?없|못(?:했|합|하|해)|(?:되지|하지)\s*(?:는\s*)?않았|어렵)|(?:생성|그리기)\s*(?:도구|기능)(?:가|이|를|을)?\s*(?:없|쓸\s*수\s*없|사용할\s*수\s*없)|(?:제작|생성|전달)[^.!?\n]{0,14}(?:남았|남아\s*있))",Any);
    public static bool CannotDraw(string answer){return Unable.IsMatch(answer??"");}
    // 안전장치가 나서도 되는 부탁인지: 그림 이야기이고, 묻기만 하거나 다른 일을 시킨 것이 아님
    public static bool Drawable(string request,bool talking){
        return talking?Talk(request):!Critique.IsMatch(request??"")&&Regex.IsMatch(request??"",Things,Any)&&!Never.IsMatch(request??"")&&!Elsewhere.IsMatch(request??"")&&!Not.IsMatch(request??"")&&(!Asking.IsMatch(request??"")||Grumble.IsMatch(request??""));
    }
    // 바로 앞 부탁이 그림이었던 방에서 앞 그림을 고치거나 더 달라는 말
    static readonly Regex Change=new Regex(@"\d{1,2}\s*번|채색|색칠|칠해|더\s*(?!이상)[가-힣]|덜\s*[가-힣]|좀\s*(?:더|덜)|다시|다르게|다른\s*(?:구도|각도|포즈|자세|버전|느낌|스타일|표정|옷|색|걸|거)|바꿔|바꾸|고쳐|수정|키워|줄여|크게|작게|길게|짧게|굵게|얇게|진하게|연하게|귀엽|예쁘|이쁘|멋있|멋지|통통|날씬|복슬|빼|없애|지워|넣어|추가|입혀|씌워|(?:여|해|되|이|어)?야\s*(?:해|한다|돼|된다|함|하)|위주로|느낌(?:으로|나게)",Any);
    static readonly Regex Chat=new Regex(@"^(?:고마|감사|수고|좋(?:아|네|다)\s*[.!~]*$|굿|오케이|ok|ㅇㅋ|ㅇㅇ|응|네|아니야)|[?？]\s*$|왜\s|뭐야|뭔지|무슨|어때|어디|언제|누구|어떻게(?!든)|알려|설명|추천|이유|뜻",Any);
    public static bool Follows(string request){
        string text=(request??"").Trim();
        return text!=""&&text.Length<=300&&!Chat.IsMatch(text)&&!Critique.IsMatch(text)&&!Not.IsMatch(text)&&Change.IsMatch(text);
    }
    // 앞 그림을 고치는 말인지. "이런 스타일도 하나 그려줘"처럼 새로 그리라는 말이면 아닙니다.
    static readonly Regex Afresh=new Regex(@"새로운|새\s*(?:캐릭터|그림)|(?:이런|저런)\s*(?:스타일|느낌|동물)|(?:캐릭터|그림)(?:를|을)?\s*(?:하나|새로|각자)|각자|총\s*\d",Any);
    // 그림 말고 다른 말이 오간 뒤에는 그림 이야기인 것이 드러나야 이어 그립니다.
    public static bool Names(string request){return Regex.IsMatch(request??"",@"그림|이미지|스케치|시안|캐릭터|사진|구도|포즈|자세|표정|얼굴|(?:눈|코|입|귀)(?=[이가을를은는도만랑,.\s]|하고|$)|꼬리|털|선(?:이|을|만|도)|채색|명암|그림자|\d{1,2}\s*번",Any);}
    public const string FromPhoto="첨부한 사진을 참고해서 앞에서 그린 그림을 다시 그려줘. 이 사진의 선과 두께, 눈·코·입, 얼굴 윤곽을 따라줘.";
    public static bool Edits(string request){return Numbers(request).Length>0||Change.IsMatch(request??"")&&!Afresh.IsMatch(request??"");}
    public static int[] Numbers(string request){
        return Regex.Matches(request??"",@"(?<!\d)((?:\d{1,3}\s*(?:번\s*)?(?:,|이랑|랑|하고|와|과|이?나)\s*)*\d{1,3})\s*번(?!째|\s*(?:더|다시|정도|만\s*더|씩))").Cast<Match>()
            .SelectMany(m=>Regex.Matches(m.Groups[1].Value,@"\d+").Cast<Match>()).Select(m=>Int32.Parse(m.Value)).Where(n=>n>0).Distinct().Take(8).ToArray();
    }

    static readonly string[] Words={"","한","두","세","네","다섯","여섯","일곱","여덟","아홉","열"};
    const string Number=@"(\d{1,2}|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*(?:장|가지|개|컷|종류|종|마리|점|구도|시안)";
    static int Read(string word){int n;return Int32.TryParse(word,out n)?n:Math.Max(1,Array.IndexOf(Words,word));}
    // 한 AI가 그릴 장수(1~4). "각자 3가지씩" 3, "총 9장" 셋이 나눠 3, "여러 시안" 3, 말이 없으면 1.
    public static int Each(string request,int members){
        string text=request??"";members=Math.Max(1,members);
        Func<int,int> fit=n=>Math.Max(1,Math.Min(4,n));
        if(Drafts(text)){
            var asked=Regex.Matches(text,Number,Any).Cast<Match>().Select(x=>Read(x.Groups[1].Value)).ToArray();
            if(asked.Length>0)return Math.Max(1,Math.Min(10,asked.Max()));
        }
        var m=Regex.Match(text,@"(?:각자|각각|한\s*(?:명|AI)\s*당|저마다)[^.!?\n]{0,16}?"+Number,Any);
        if(m.Success)return fit(Read(m.Groups[1].Value));
        m=Regex.Match(text,Number+@"\s*씩",Any);
        if(m.Success)return fit(Read(m.Groups[1].Value));
        m=Regex.Match(text,@"(?:총|전부|모두|합쳐서?|다\s*해서)\s*"+Number,Any);
        if(m.Success)return fit((Read(m.Groups[1].Value)+members-1)/members);
        var all=Regex.Matches(text,Number,Any).Cast<Match>().Select(x=>Read(x.Groups[1].Value)).ToArray();
        // 넷이 넘는 수는 한 AI의 몫이 아니라 모두 합한 수로 봅니다.
        if(all.Length>0){int most=all.Max();return most>4?fit((most+members-1)/members):fit(most);}
        return Regex.IsMatch(text,@"여러|다양|시안들|몇\s*(?:장|가지|개)|이것저것",Any)?3:1;
    }
    // "4가지 이미지를 한 번씩 참고해서 이미지당 하나씩": 붙인 사진마다 한 장씩, 모두 합해 그 수만큼만 그립니다(2026-12-25 회의실 104).
    static readonly Regex OneByOne=new Regex(@"(?:이미지|사진|그림|시안|스타일|그림체|화풍|캐릭터|장|개)\s*(?:한\s*(?:장|개)\s*)?(?:당|마다)\s*(?:하나|한\s*(?:장|개|번)|1\s*(?:장|개))|(?:한\s*번|하나|한\s*장|각각|따로)\s*(?:씩\s*)?(?:따로\s*)?참고|각각(?:의)?\s*(?:이미지|사진|그림|그림체|스타일|화풍)[^.!?\n]{0,14}(?:으로|로|참고|따라|버전)|(?:이미지|사진|그림|그림체|스타일)(?:을|를|은|는)?\s*(?:각각|하나씩|한\s*장씩)\s*(?:따라|참고|적용)",Any);
    // 붙인 사진 가운데 몇 장을 하나씩 참고할지. 그런 부탁이 아니면 0입니다.
    public static int PerPhoto(string request,int photos){
        if(photos<2||!OneByOne.IsMatch(request??""))return 0;
        var said=Regex.Matches(request??"",Number,Any).Cast<Match>().Select(m=>Read(m.Groups[1].Value)).Where(n=>n>1).ToArray();
        return Math.Min(6,Math.Min(photos,said.Length>0?said.Max():photos));
    }
    public static string Share(int photos,int styles,int[] mine){
        return "사용자가 이번에 사진 "+photos+"장을 줬습니다. "+(photos>styles?"그 가운데 "+styles+"장은 그림체 참고이고, 나머지는 주인공으로 그릴 사용자의 캐릭터입니다. 사진을 보고 어느 것이 주인공인지 가려내세요. ":"모두 그림체 참고입니다. 주인공은 부탁과 앞서 한 말에서 찾습니다. ")+
            "그림체 참고를 붙인 순서대로 1번부터 "+styles+"번이라고 할 때(주인공 사진은 빼고 셉니다) 당신은 "+String.Join(", ",mine.Select(n=>n+"번"))+"을 맡습니다. 다른 번호는 다른 AI가 그립니다. 맡은 그림체마다 한 장씩, 모두 "+mine.Length+"장입니다. "+
            "그 그림의 선, 채색, 명암, 눈을 그리는 방식, 화면의 분위기를 따르세요. 그 속의 캐릭터, 옷, 글자는 옮기지 않습니다. 주인공은 동물의 종류, 털색과 무늬, 얼굴이 사용자의 사진과 똑같이 알아보여야 합니다. title은 \"1번 그림체\"처럼 맡은 번호로 시작합니다.";
    }
    // 같은 방에서 사용자가 앞서 한 말. 조건을 나눠 말한 뒤 "시안 줘"라고 하는 일이 많습니다.
    public static string Before(IEnumerable<string> said){
        return String.Join("\n",said.Select(x=>Regex.Replace(Regex.Replace(x??"",@"\n?📎.*$|\n\n\[자동 적용\][\s\S]*$","",RegexOptions.Singleline),@"\s+"," ").Trim()).Where(x=>x!="").Reverse().Take(12).Reverse()
            .Select(x=>"- "+(x.Length>600?x.Substring(0,600)+"…":x)));
    }
}

partial class DesktopChat {
    // 한 AI가 낸 시안을 번호와 함께 한 장에 모읍니다. 대표를 고를 때 그 AI가 이 한 장을 보고 견줍니다.
    static string RoomDraftSheet(string[] files,string[] notes,string saveTo){
        const int across=5,cell=360,tall=520;
        int rows=(files.Length+across-1)/across;
        var art=new DrawingVisual();
        using(var draw=art.RenderOpen()){
            draw.DrawRectangle(Brushes.White,null,new Rect(0,0,across*cell,rows*tall));
            for(int i=0;i<files.Length;i++){
                double x=i%across*cell,y=i/across*tall;
                var picture=ChatBitmap(files[i],cell*2);
                double scale=Math.Min((cell-16.0)/picture.PixelWidth,(tall-56.0)/picture.PixelHeight),w=picture.PixelWidth*scale,h=picture.PixelHeight*scale;
                draw.DrawImage(picture,new Rect(x+(cell-w)/2,y+44+(tall-56-h)/2,w,h));
                draw.DrawText(new FormattedText(LineExcerpt(notes[i],24),System.Globalization.CultureInfo.CurrentCulture,FlowDirection.LeftToRight,new Typeface("Malgun Gothic"),21,Brushes.Black),new Point(x+10,y+9));
            }
        }
        var shot=new RenderTargetBitmap(across*cell,rows*tall,96,96,PixelFormats.Pbgra32);shot.Render(art);
        var png=new PngBitmapEncoder();png.Frames.Add(BitmapFrame.Create(shot));
        using(var file=File.Create(saveTo))png.Save(file);
        return saveTo;
    }
    sealed class RoomPicture {public int Number,Member;public string File,Note;public bool Latest;}
    // 이 방에서 지금까지 나온 그림. Latest는 마지막 그림 부탁에서 나온 것입니다.
    static List<RoomPicture> RoomPictureList(List<Map> rows){
        var list=new List<RoomPicture>();
        foreach(var row in rows){
            if(ReviewField(row,"role")=="user"&&ReviewField(row,"pictures")=="True")foreach(var old in list)old.Latest=false;
            int first,who;
            if(!Int32.TryParse(ReviewField(row,"pictureFrom"),out first)||!Int32.TryParse(ReviewField(row,"speaker"),out who)||who<0)continue;
            var files=RoomQuestionList(row,"previewImages").OfType<string>().ToArray();var notes=RoomQuestionList(row,"previewNotes").OfType<string>().ToArray();
            for(int i=0;i<files.Length;i++)list.Add(new RoomPicture{Number=first+i,Member=who,File=files[i],Note=i<notes.Length?notes[i]:"",Latest=true});
        }
        return list;
    }
    // 그림을 그리던 방인지. 그 사이에 말을 몇 마디 더 했어도 폴더에서 일하지 않았으면 그림 이야기가 이어지는 것으로 봅니다.
    static bool RoomPictureRecent(List<Map> rows){
        if(rows==null)return false;
        foreach(var row in rows.Where(r=>ReviewField(r,"role")=="user").Reverse().Take(20)){
            if(ReviewField(row,"pictures")=="True")return true;
            if(ReviewField(row,"leadRoot")!="")return false;
        }
        return false;
    }
    static bool RoomPictureLast(List<Map> rows){
        var user=rows==null?null:rows.LastOrDefault(r=>ReviewField(r,"role")=="user");
        return user!=null&&ReviewField(user,"pictures")=="True";
    }
    // 답변 칸 안의 그림 묶음. 한 장은 크게, 여러 장은 한 줄에 세 장까지. 누르면 크게 보고 저장할 수 있습니다.
    FrameworkElement RoomGallery(string[] files,string[] notes){
        var wall=new WrapPanel{Tag="roomGallery",Margin=new Thickness(0,10,0,2)};
        double width=files.Length==1?440:files.Length==2||files.Length==4?300:202,tallest=files.Length==1?600:files.Length==3?330:440;
        var good=files.Where(File.Exists).ToArray();
        for(int n=0;n<files.Length;n++){
            string file=files[n],note=notes!=null&&n<notes.Length?notes[n]:"";
            var cell=new StackPanel{Margin=new Thickness(0,0,9,8)};
            try{
                var picture=ChatBitmap(file,(int)(width*2));
                double scale=Math.Min(width/picture.PixelWidth,tallest/picture.PixelHeight);
                var tile=new Border{Width=picture.PixelWidth*scale,Height=picture.PixelHeight*scale,CornerRadius=new CornerRadius(12),BorderThickness=new Thickness(1),BorderBrush=ReviewInk("#D5DCE5"),
                    Background=new ImageBrush(picture){Stretch=Stretch.UniformToFill}};
                RenderOptions.SetBitmapScalingMode(tile,BitmapScalingMode.HighQuality);
                var open=new Button{Content=tile,Padding=new Thickness(0),BorderThickness=new Thickness(0),Background=Brushes.Transparent,HorizontalAlignment=HorizontalAlignment.Left,Cursor=System.Windows.Input.Cursors.Hand,ToolTip="그림 크게 보기 · 저장"};
                System.Windows.Automation.AutomationProperties.SetName(open,(note==""?"그림 "+(n+1):note)+" 크게 보기");
                int at=Array.IndexOf(good,file);
                open.Click+=(s,e)=>ShowChatPhoto(good,Math.Max(0,at),open);
                cell.Children.Add(open);
            }catch(Exception ex){
                if(!(ex is IOException||ex is NotSupportedException||ex is FileFormatException||ex is UnauthorizedAccessException||ex is ArgumentException))throw;
                cell.Children.Add(new Border{Width=width,Height=120,CornerRadius=new CornerRadius(12),Background=ReviewInk("#F1F3F6"),Child=new TextBlock{Text="그림 파일을 열지 못했습니다",FontSize=13,Foreground=ReviewInk("#5D6B7E"),HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center}});
            }
            if(note!=""){var label=ReviewText(note,13,"#34465A",true);label.TextWrapping=TextWrapping.Wrap;label.MaxWidth=width;label.HorizontalAlignment=HorizontalAlignment.Left;label.Margin=new Thickness(3,5,0,0);cell.Children.Add(label);}
            wall.Children.Add(cell);
        }
        return wall;
    }

    // ── 전체 답변 ── 굵은 글씨, 제목, 목록, 표, 링크, 사진을 글에 적힌 순서대로 보여 줍니다(2026-12-25 회의실 102: **와 ###가 그대로 보임).
    // 회의실의 드래그 복사는 TextBlock과 읽기 전용 TextBox만 읽으므로(RoomTranscriptSelection) 문단마다 TextBlock으로 만듭니다.
    static readonly Regex RoomImageLink=new Regex(@"^https://[^\s""'<>?]+\.(?:png|jpe?g|gif|webp|bmp)(?:\?[^\s""'<>]{0,300})?$",RegexOptions.IgnoreCase);
    // 답변 속 사진 주소는 AI가 적은 글입니다. 주소에 딴 정보를 실어 보내지 못하도록, 잘 알려진 사진 보관소만 바로 불러오고 나머지는 누를 때 불러옵니다.
    static readonly Regex RoomImageHost=new Regex(@"(?:^|\.)(?:wikimedia\.org|unsplash\.com|pexels\.com|pixabay\.com|imgur\.com|ytimg\.com|staticflickr\.com|nasa\.gov|pstatic\.net|daumcdn\.net|kakaocdn\.net)$",RegexOptions.IgnoreCase);
    static readonly Regex YouTubeLink=new Regex(@"^https?://(?:www\.|m\.)?(?:youtube\.com/(?:watch\?(?:[^#\s]*&)?v=|shorts/|live/|embed/)|youtu\.be/)([\w-]{11})(?![\w-])",RegexOptions.IgnoreCase);
    static readonly Regex RoomMediaHint=new Regex(@"!\[|youtu\.?be|\.(?:png|jpe?g|gif|webp|bmp)\b",RegexOptions.IgnoreCase);
    XElement RoomAnswerTree(string text){
        string marker;
        string html=Markdown.ToHtml(NormalizeAnswer(text,out marker),AnswerMarkdown.Pipeline).Replace(marker,"");
        return XElement.Parse("<root>"+html+"</root>",LoadOptions.PreserveWhitespace);
    }
    static string CodeLanguage(XElement source){return source==null?"":((string)source.Attribute("class")??"").Replace("language-","");}
    // 전체 답변을 펼치지 않아도 딸린 사진, 영상 표지가 카드에 바로 보입니다. 없으면 null입니다.
    StackPanel RoomMedia(string text){
        if(String.IsNullOrEmpty(text)||!RoomMediaHint.IsMatch(text))return null;
        try{
            var root=RoomAnswerTree(text);var panel=new StackPanel{Margin=new Thickness(0,9,0,0)};
            var own=root.Descendants("img").Select(x=>new{File=RoomLocalFile((string)x.Attribute("src")),Note=(string)x.Attribute("alt")??""}).Where(x=>x.File!=null)
                .Concat(ReplyPaths(text).Select(LocalPreviewPath).Where(p=>p!=null&&PhotoType.IsMatch(Path.GetExtension(p))).Select(p=>new{File=p,Note=""}))
                .GroupBy(x=>x.File,StringComparer.OrdinalIgnoreCase).Select(g=>g.First()).Take(12).ToArray();
            if(own.Length>0)panel.Children.Add(RoomGallery(own.Select(x=>x.File).ToArray(),own.Select(x=>x.Note).ToArray()));
            var web=root.Descendants("img").Select(x=>new{Url=(string)x.Attribute("src")??"",Note=(string)x.Attribute("alt")??""})
                .Concat(root.Descendants("a").Select(x=>new{Url=(string)x.Attribute("href")??"",Note=""}).Where(x=>RoomImageLink.IsMatch(x.Url)||YouTubeLink.IsMatch(x.Url)))
                .Where(x=>x.Url.StartsWith("http",StringComparison.OrdinalIgnoreCase)).GroupBy(x=>x.Url).Select(g=>g.First()).Take(4);
            foreach(var x in web)if(YouTubeLink.IsMatch(x.Url))AddRoomVideo(panel,x.Url);else AddRoomImage(panel,x.Url,x.Note);
            return panel.Children.Count==0?null:panel;
        }catch(Exception){return null;}
    }
    void AddRoomVideo(Panel panel,string link){
        var id=YouTubeLink.Match(link);if(!id.Success)return;
        AddRoomPicture(panel,new Uri("https://i.ytimg.com/vi/"+id.Groups[1].Value+"/mqdefault.jpg"),"▶ 유튜브에서 보기",new Uri("https://www.youtube.com/watch?v="+id.Groups[1].Value));
    }
    StackPanel RoomAnswer(string text){
        try{
            var root=RoomAnswerTree(text);
            var panel=new StackPanel();
            AddRoomBlocks(panel,root,0);
            // 글에 경로로만 적힌 PC 안의 사진과 파일도 미리보기로 붙입니다.
            var shown=new HashSet<string>(root.Descendants("img").Select(x=>RoomLocalFile((string)x.Attribute("src"))).Where(x=>x!=null),StringComparer.OrdinalIgnoreCase);
            if(!ReplyPaths(text).Select(LocalPreviewPath).Where(p=>p!=null).All(shown.Contains))AddReplyPreviews(panel,text,new List<OutFile>(),null);
            return panel.Children.Count==0?null:panel;
        }catch(Exception){return null;}
    }
    static string RoomLocalFile(string source){
        if(String.IsNullOrWhiteSpace(source))return null;
        string raw=source.Trim();
        try{if(raw.StartsWith("file:///",StringComparison.OrdinalIgnoreCase))raw=Uri.UnescapeDataString(raw.Substring(8));else if(raw.Contains("%"))raw=Uri.UnescapeDataString(raw);}catch(UriFormatException){return null;}
        string file=LocalPreviewPath(raw.Replace('/','\\'));
        return file!=null&&PhotoType.IsMatch(Path.GetExtension(file))?file:null;
    }
    TextBlock RoomLine(double size,bool bold){
        return new TextBlock{FontSize=size,FontWeight=bold?FontWeights.Bold:FontWeights.Normal,Foreground=ReviewInk("#162331"),TextWrapping=TextWrapping.Wrap,LineHeight=Math.Round(size*1.55),Margin=new Thickness(0,0,0,8)};
    }
    // 글 사이에 사진이 있으면 글, 사진, 글 순서로 나눠 놓습니다.
    void AddRoomText(Panel panel,XElement source,Func<TextBlock> fresh){
        var part=new XElement("p");
        Action flush=()=>{
            if(!String.IsNullOrWhiteSpace(part.Value)){var line=fresh();AddInlines(line.Inlines,part);panel.Children.Add(line);}
            part=new XElement("p");
        };
        foreach(var node in source.Nodes()){
            var e=node as XElement;
            var picture=e==null?null:e.Name.LocalName=="img"?e:e.Name.LocalName=="a"&&e.Elements("img").Any()&&String.IsNullOrWhiteSpace(e.Value)?e.Element("img"):null;
            if(picture==null){part.Add(node);continue;}
            flush();AddRoomImage(panel,(string)picture.Attribute("src"),(string)picture.Attribute("alt"));
        }
        // 사진 파일을 가리키는 링크만 있는 줄은 링크 아래에 사진도 보여 줍니다.
        var links=part.Descendants("a").Select(a=>(string)a.Attribute("href")).Where(x=>x!=null&&RoomImageLink.IsMatch(x)).Distinct().Take(3).ToArray();
        var videos=part.Descendants("a").Select(a=>(string)a.Attribute("href")).Where(x=>x!=null&&YouTubeLink.IsMatch(x)).Distinct().Take(3).ToArray();
        flush();foreach(string link in links)AddRoomImage(panel,link,"");foreach(string link in videos)AddRoomVideo(panel,link);
    }
    void AddRoomImage(Panel panel,string source,string note){
        string file=RoomLocalFile(source);
        if(file!=null){panel.Children.Add(RoomGallery(new[]{file},new[]{note??""}));return;}
        Uri address;
        if(source==null||!RoomImageLink.IsMatch(source)||!Uri.TryCreate(source,UriKind.Absolute,out address)||address.HostNameType!=UriHostNameType.Dns||address.IsLoopback){
            var missing=RoomLine(13,false);missing.Foreground=ReviewInk("#5D6B7E");missing.Text="사진을 열 수 없습니다"+(String.IsNullOrWhiteSpace(note)?"":" · "+note)+(String.IsNullOrWhiteSpace(source)?"":" · "+LineExcerpt(source,120));
            panel.Children.Add(missing);return;
        }
        if(RoomImageHost.IsMatch(address.Host)){AddRoomPicture(panel,address,note,address);return;}
        // 처음 보는 곳의 사진은 어디서 오는지 보여 주고, 누르면 그 자리에 불러옵니다.
        var spot=new StackPanel();var show=RailButton("🖼  사진 보기 · "+address.Host+(String.IsNullOrWhiteSpace(note)?"":" · "+LineExcerpt(note,40)),()=>{});
        show.Background=Brushes.White;show.Foreground=ReviewInk("#1E4D87");show.HorizontalAlignment=HorizontalAlignment.Left;show.Padding=new Thickness(12,6,12,6);show.Margin=new Thickness(0,4,0,4);show.ToolTip=address.AbsoluteUri;
        show.Click+=(s,e)=>{spot.Children.Clear();AddRoomPicture(spot,address,note,address);};
        spot.Children.Add(show);panel.Children.Add(spot);
    }
    static readonly Dictionary<string,BitmapSource> roomWebPictures=new Dictionary<string,BitmapSource>();
    // 사진 보관소 가운데 이름을 밝히지 않은 요청을 막는 곳(위키미디어 등)이 있어 직접 내려받습니다. 사진이 아니거나 20MB를 넘으면 받지 않습니다.
    static BitmapSource FetchRoomPicture(Uri address){
        const int most=20*1024*1024;
        var ask=(System.Net.HttpWebRequest)System.Net.WebRequest.Create(address);
        ask.UserAgent="PPADA-Agent/1.0 (Windows desktop app; picture preview)";ask.Accept="image/*";ask.Timeout=15000;ask.ReadWriteTimeout=15000;ask.MaximumAutomaticRedirections=3;
        using(var answer=(System.Net.HttpWebResponse)ask.GetResponse())using(var from=answer.GetResponseStream())using(var data=new MemoryStream()){
            if(answer.ResponseUri.Scheme!="https"||!(answer.ContentType??"").StartsWith("image/",StringComparison.OrdinalIgnoreCase)||answer.ContentLength>most)return null;
            var part=new byte[65536];
            for(int n;(n=from.Read(part,0,part.Length))>0;){data.Write(part,0,n);if(data.Length>most)return null;}
            data.Position=0;
            int wide=BitmapDecoder.Create(data,BitmapCreateOptions.DelayCreation|BitmapCreateOptions.IgnoreColorProfile,BitmapCacheOption.None).Frames[0].PixelWidth;
            data.Position=0;
            var bitmap=new BitmapImage();bitmap.BeginInit();bitmap.StreamSource=data;if(wide>1120)bitmap.DecodePixelWidth=1120;bitmap.CacheOption=BitmapCacheOption.OnLoad;bitmap.CreateOptions=BitmapCreateOptions.IgnoreColorProfile;bitmap.EndInit();bitmap.Freeze();
            lock(roomWebPictures){if(roomWebPictures.Count>=40)roomWebPictures.Clear();roomWebPictures[address.AbsoluteUri]=bitmap;}
            return bitmap;
        }
    }
    void AddRoomPicture(Panel panel,Uri address,string note,Uri open){
        var picture=new Image{Stretch=Stretch.Uniform,StretchDirection=StretchDirection.DownOnly,MaxWidth=560,MaxHeight=460,HorizontalAlignment=HorizontalAlignment.Left,Margin=new Thickness(0,4,0,4),Cursor=System.Windows.Input.Cursors.Hand,ToolTip=open.AbsoluteUri};
        System.Windows.Automation.AutomationProperties.SetName(picture,String.IsNullOrWhiteSpace(note)?"답변 사진":note);
        var label=RoomLine(13,false);label.Foreground=ReviewInk("#34465A");label.Text=note??"";
        Action failed=()=>{picture.Visibility=Visibility.Collapsed;label.Visibility=Visibility.Visible;label.Foreground=ReviewInk("#5D6B7E");label.Text="사진을 불러오지 못했습니다 · "+LineExcerpt(open.AbsoluteUri,120);};
        if(String.IsNullOrWhiteSpace(note))label.Visibility=Visibility.Collapsed;
        panel.Children.Add(picture);panel.Children.Add(label);
        BitmapSource ready;lock(roomWebPictures)roomWebPictures.TryGetValue(address.AbsoluteUri,out ready);
        if(ready!=null)picture.Source=ready;
        else System.Threading.Tasks.Task.Run(()=>FetchRoomPicture(address)).ContinueWith(done=>{
            var got=done.Status==System.Threading.Tasks.TaskStatus.RanToCompletion?done.Result:null;
            var ignored=done.Exception;
            picture.Dispatcher.BeginInvoke(new Action(()=>{if(got==null)failed();else picture.Source=got;}));
        });
        picture.MouseLeftButtonUp+=(s,e)=>{e.Handled=true;OpenPersonalChrome(open);};
    }
    static string WithoutPrototype(string text){
        return Regex.Replace(text,@"(?ims)^[ \t]*```html?[ \t]*\r?\n.+?^[ \t]*```[ \t]*\r?$","").Trim();
    }
    sealed class RoomResult {
        public string Report,Summary,Research;
    }
    static RoomResult CollectRoomResult(IEnumerable<Map> rows){
        var result=new RoomResult{Summary="",Research=""};
        var sections=new List<string>();
        var latest=rows.Where(r=>ReviewField(r,"role")=="assistant"&&ReviewField(r,"error")!="True")
            .GroupBy(r=>ReviewField(r,"phase").Split('·').Last().Trim()).Select(group=>group.Last());
        foreach(var row in latest){
            string label=ReviewField(row,"phase").Split('·').Last().Trim();
            if(!new[]{"공고 정리","초안 완성","최종 결론","출품 아이디어","기획안 구체화","기능 구성","구현 설계","시제품 제작"}.Contains(label))continue;
            var parts=RoomParts(ReviewField(row,"content"));
            string prose=WithoutPrototype(parts[1]);
            string brief=parts[0]==""?LineExcerpt(prose,180):parts[0];
            if(label=="공고 정리"||label=="최종 결론"){
                result.Research=brief;
                string intro=prose.Split('\n').FirstOrDefault(p=>Regex.IsMatch(p,@"[가-힣]{2,}(시|군|구)(에서는|에서|에선|민|의|에\s)|지역\s*조건"))??"";
                if(intro.Length>0&&intro.Length<=260&&!intro.StartsWith("|")&&!intro.Contains("http")&&!brief.Contains(intro))result.Research=intro;
            }
            if(label=="구현 설계"||label=="시제품 제작"||result.Summary=="")result.Summary=brief;
            sections.Add("## "+label+"\n\n"+(prose==""?brief:prose));
        }
        result.Report=String.Join("\n\n",sections);
        return result;
    }
    static void SaveRoomResult(string dir,RoomResult result){
        if(result.Report=="")throw new InvalidDataException("저장할 결과가 없습니다.");
        Action<string,string> write=(name,body)=>{
            string path=Path.Combine(dir,name);
            MinutesWrite(path,body);
            if(File.ReadAllText(path)!=body)throw new IOException("저장 내용 불일치");
        };
        write("결과물.md",result.Report);
    }
    FrameworkElement RoomResultCard(RoomResult result,string receipt,string dir,Action<FrameworkElement> toggle){
        var panel=new StackPanel();
        Action<string,int,string> line=(text,size,color)=>{
            var row=ReviewText(text.Replace("**",""),size,color,size==17);
            row.TextWrapping=TextWrapping.Wrap;row.LineHeight=size+7;row.Margin=new Thickness(0,0,0,6);
            panel.Children.Add(row);
        };
        line("최종 결과물",17,"#125548");
        if(result.Research!=""&&result.Research!=result.Summary)line(result.Research,15,"#162331");
        if(result.Summary!="")line(result.Summary,15,"#162331");
        var actions=new WrapPanel{Margin=new Thickness(0,3,0,6)};
        Action<string,Action> add=(name,action)=>{
            var button=RailButton(name,()=>{try{action();}catch(Exception ex){status.Text="결과물을 열 수 없습니다. "+ex.Message;}});
            button.Padding=new Thickness(12,7,12,7);button.Margin=new Thickness(0,0,8,4);
            button.Background=Brushes.White;button.Foreground=ReviewInk("#155C50");button.FontWeight=FontWeights.SemiBold;
            actions.Children.Add(button);
        };
        var details=new StackPanel{Visibility=Visibility.Collapsed};
        Button document=null;
        add("결과 문서 보기",()=>{
            if(details.Children.Count==0){
                var rich=RoomAnswer(result.Report);
                if(rich!=null)details.Children.Add(rich);
                else details.Children.Add(new TextBox{Text=result.Report,TextWrapping=TextWrapping.Wrap,IsReadOnly=true});
            }
            bool open=details.Visibility!=Visibility.Visible;
            document.Content=open?"결과 문서 접기":"결과 문서 보기";
            details.Visibility=open?Visibility.Visible:Visibility.Collapsed;
            toggle(panel);
        });
        document=(Button)actions.Children[actions.Children.Count-1];
        if(File.Exists(Path.Combine(dir,"결과물.md")))add("저장 폴더 열기",()=>System.Diagnostics.Process.Start("explorer.exe","\""+dir+"\""));
        panel.Children.Add(actions);
        if(receipt.StartsWith("기획·기능 구성·구현 설계 작성 완료"))receipt="이전 대화에서 복원"+receipt.Substring("기획·기능 구성·구현 설계 작성 완료".Length).Replace("최종 답변","조사 결과");
        line(receipt,12,"#46615E");
        panel.Children.Add(details);
        return new Border{Background=ReviewInk("#EAF7F3"),BorderBrush=ReviewInk("#BBDDD3"),BorderThickness=new Thickness(1),CornerRadius=new CornerRadius(14),Padding=new Thickness(17,14,17,10),Margin=new Thickness(0,8,0,13),Child=panel};
    }
    void AddRoomBlocks(Panel panel,XElement root,int depth){
        foreach(var e in root.Elements()){
            string tag=e.Name.LocalName;
            if(tag=="pre"){
                var source=e.Element("code");string code=(source??e).Value.TrimEnd('\n');
                string language=CodeLanguage(source);
                var box=new TextBox{Text=code,IsReadOnly=true,BorderThickness=new Thickness(0),Background=Brushes.Transparent,FontFamily=CodeFont,FontSize=13,Foreground=ReviewInk("#1D2B3A"),TextWrapping=TextWrapping.NoWrap,HorizontalScrollBarVisibility=ScrollBarVisibility.Auto,Padding=new Thickness(0)};
                var inside=new StackPanel();var head=new DockPanel{Margin=new Thickness(0,0,0,5)};
                var copy=Copy(code,"코드 복사");DockPanel.SetDock(copy,Dock.Right);head.Children.Add(copy);
                head.Children.Add(ReviewText(language==""?"코드":language,12,"#5D6B7E"));
                inside.Children.Add(head);inside.Children.Add(box);
                panel.Children.Add(new Border{Child=inside,Background=new SolidColorBrush(Color.FromArgb(150,255,255,255)),CornerRadius=new CornerRadius(10),Padding=new Thickness(12,8,12,10),Margin=new Thickness(0,2,0,10)});
                continue;
            }
            if(tag=="ul"||tag=="ol"){
                int number;if(!Int32.TryParse((string)e.Attribute("start"),out number))number=1;
                foreach(var li in e.Elements("li")){
                    var row=new Grid{Margin=new Thickness(depth==0?2:0,0,0,2)};
                    row.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(tag=="ol"?26:18)});row.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(1,GridUnitType.Star)});
                    var mark=RoomLine(15,false);mark.Text=tag=="ol"?(number++)+".":depth%2==0?"•":"◦";row.Children.Add(mark);
                    var body=new StackPanel();Grid.SetColumn(body,1);row.Children.Add(body);
                    var group=new XElement("root");var line=new XElement("p");
                    foreach(var node in li.Nodes()){
                        var child=node as XElement;
                        if(child!=null&&new[]{"ul","ol","p","blockquote","pre","table"}.Contains(child.Name.LocalName)){
                            if(line.HasElements||!String.IsNullOrWhiteSpace(line.Value))group.Add(line);line=new XElement("p");group.Add(new XElement(child));
                        }else line.Add(node);
                    }
                    if(line.HasElements||!String.IsNullOrWhiteSpace(line.Value))group.Add(line);
                    AddRoomBlocks(body,group,depth+1);
                    foreach(var text in body.Children.OfType<TextBlock>())text.Margin=new Thickness(0,0,0,3);
                    panel.Children.Add(row);
                }
                continue;
            }
            if(tag=="table"){
                var rows=e.Descendants("tr").ToArray();int columns=rows.Length==0?0:rows.Max(r=>r.Elements().Count());
                var grid=new Grid{Margin=new Thickness(0,2,0,10)};
                for(int c=0;c<columns;c++)grid.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(1,GridUnitType.Star)});
                for(int r=0;r<rows.Length;r++){
                    grid.RowDefinitions.Add(new RowDefinition{Height=GridLength.Auto});int c=0;
                    foreach(var cell in rows[r].Elements()){
                        bool head=cell.Name.LocalName=="th";
                        var inside=new StackPanel();AddRoomText(inside,cell,()=>{var t=RoomLine(14,head);t.Margin=new Thickness(0);return t;});
                        var frame=new Border{Child=inside,Padding=new Thickness(8,6,8,6),BorderBrush=ReviewInk("#CBD5E1"),BorderThickness=new Thickness(0,0,0,1),Background=head?new SolidColorBrush(Color.FromArgb(120,255,255,255)):null};
                        Grid.SetRow(frame,r);Grid.SetColumn(frame,c++);grid.Children.Add(frame);
                    }
                }
                panel.Children.Add(grid);continue;
            }
            if(tag=="blockquote"){
                var quote=new StackPanel();AddRoomBlocks(quote,e,depth);
                panel.Children.Add(new Border{Child=quote,BorderBrush=ReviewInk("#B8C4D3"),BorderThickness=new Thickness(3,0,0,0),Padding=new Thickness(12,2,0,0),Margin=new Thickness(0,2,0,8)});continue;
            }
            if(tag=="hr"){panel.Children.Add(new Border{Height=1,Background=ReviewInk("#CBD5E1"),Margin=new Thickness(0,8,0,12)});continue;}
            if(IsEquation(e)){var formula=Equation(e.Value);formula.Margin=new Thickness(0,4,0,10);panel.Children.Add(formula);continue;}
            bool title=Regex.IsMatch(tag,"^h[1-6]$");double size=tag=="h1"?19:tag=="h2"?17:title?16:15;
            AddRoomText(panel,e,()=>{var t=RoomLine(size,title);if(title)t.Margin=new Thickness(0,panel.Children.Count==0?0:10,0,5);return t;});
        }
    }
}
