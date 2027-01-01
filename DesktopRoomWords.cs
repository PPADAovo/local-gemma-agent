using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

// 회의실 화면의 글을 쓰는 사람이 바로 알아듣는 말로 바꾸는 규칙입니다. 화면 요소는 없습니다(2026-12-23, 초안: 제미나이, 검토·수정: Claude).
// 저장된 기록은 바꾸지 않고 화면에 보일 때만 씁니다. 이어 하기와 시험이 원래 글을 보고 판단하기 때문입니다.
static class RoomWords {
    static string Clock(DateTime t){return t.Hour+"시"+(t.Minute==0?"":" "+t.Minute+"분");}
    // "몇 월 며칠 몇 시 기준"에 쓰는 시각입니다.
    public static string Stamp(DateTime t){return t.Month+"월 "+t.Day+"일 "+Clock(t);}
    // 앞으로 올 시각은 오늘과 내일을 말로 씁니다.
    public static string Moment(DateTime t,DateTime now){
        return (t.Date==now.Date?"오늘":t.Date==now.Date.AddDays(1)?"내일":t.Month+"월 "+t.Day+"일")+" "+Clock(t);
    }
    public static string Span(long seconds){
        if(seconds<60)return seconds+"초";
        return seconds/60+"분"+(seconds%60==0?"":" "+seconds%60+"초");
    }

    // 답변 머리글의 "CLI · 1회차 · 최종 결론"에서 연결 방식은 뺍니다. 어느 방식인지는 화면 오른쪽 위에 이미 보입니다.
    // 기록에는 원래 이름이 남고, 화면에서만 구분선("각자 답했습니다", "서로 확인했습니다")과 같은 말로 보여 줍니다.
    public static string Phase(string phase){return Regex.Replace(phase??"",@"^(?:CLI|API|앱|웹|앱·웹) · ","").Replace("독립 답변","각자 답변").Replace("교차 검토","서로 확인").Replace("최종 종합","최종 결론");}

    // 잔여량 말풍선 한 줄: 이름, 굵게 쓸 값, 뒤에 붙는 말. 한 화면에 주간과 5시간을 같이 보여 줍니다.
    public sealed class Usage {
        public string Name,Value,Tail,Extra;
        public string Line(){return Name+" "+Value+Tail+Extra;}
    }
    public static List<Usage> UsageLines(string[] names,string[] left,DateTime[] resets,DateTime[] seen,DateTime now,out string asOf){
        var known=seen.Where(t=>t!=DateTime.MinValue).ToArray();
        // 두 값을 다른 때 확인했으면 줄마다 적고, 같은 때면 맨 아래 한 번만 적습니다.
        bool apart=known.Length>1&&(known.Max()-known.Min()).TotalMinutes>1;
        asOf=known.Length==0||apart?"":Stamp(known.Max())+" 기준";
        var lines=new List<Usage>();
        for(int i=0;i<names.Length;i++){
            string raw=(left[i]??"").Trim();
            bool amount=Regex.IsMatch(raw,@"^[<>]?\d+%$");
            lines.Add(new Usage{Name=names[i],
                Value=raw=="해당 없음"?"제한 없음":raw=="조회 중"?"확인하는 중":raw==""||raw=="미확인"?"아직 확인하지 못함":raw,
                Tail=amount?" 남음":"",
                Extra=(amount&&resets[i]!=DateTime.MinValue?" · "+Moment(resets[i],now)+" 초기화":"")+
                    (apart&&seen[i]!=DateTime.MinValue?" · "+Stamp(seen[i])+" 기준":"")});
        }
        return lines;
    }
    public static string UsageText(string[] names,string[] left,DateTime[] resets,DateTime[] seen,string note,DateTime now){
        string asOf;
        var parts=UsageLines(names,left,resets,seen,now,out asOf).Select(x=>x.Line()).ToList();
        if(asOf!="")parts.Add(asOf);
        if(!String.IsNullOrEmpty(note))parts.Add(note);
        return String.Join(". ",parts);
    }

    // 끝난 작업 카드에 "결과를 검증하고 있습니다."가 남아 아직 하는 중으로 보이던 것을, 실제로 끝난 일로 바꿉니다.
    public static string Settled(string summary,ICollection<string> files,bool tested){
        string text=(summary??"").Trim();
        if(!text.EndsWith("고 있습니다."))return summary??"";
        if(files.Count>0)
            return (files.Count==1?files.First()+" 파일을":"파일 "+files.Count+"개를")+" 고치고 저장된 내용을 확인했습니다."+(tested?"":" 시험은 돌리지 않았습니다.");
        return Regex.Replace(text,@"하고 있습니다\.$","했습니다.");
    }

    const string Heading=@"실패\s*원인|(?:이전과\s*다른\s*)?해결\s*방법|확인\s*방법|원인(?:\s*분석)?|파일\s*확인|참고(?:\s*사항)?|결론|요약|판정";
    static string Bare(string line){
        string text=Regex.Replace(line,@"\[([^\]\n]+)\]\([^)\n]*\)","$1").Replace("**","").Replace("`","");
        text=Regex.Replace(text,@"^\s*(?:#+\s*|[-*•]\s+|\d+[.)]\s+)","");
        text=Regex.Replace(text,@"^(?:"+Heading+@")(?=\s|[:：·]|$)\s*[:：·]?\s*","");
        // "검증 결과: …", "[조사원] …", "— …"처럼 앞에 붙은 표시도 뗍니다.
        text=Regex.Replace(text,@"^(?:\[[^\]\n]{1,16}\]\s*|[—–-]\s+|[가-힣]{2,6}(?: [가-힣]{2,4})?[:：]\s+)","");
        return Regex.Replace(text,@"\s{2,}"," ").Trim();
    }
    // "독립 완료 검증 결과(조사원)", "파일 확인"처럼 제목뿐인 줄은 내용이 아닙니다. 맺음이 있는 첫 문장을 고릅니다.
    public static string FirstSentence(string body,int limit){
        string spare="";
        foreach(string raw in (body??"").Split('\n')){
            string line=Bare(raw);
            line=Regex.Replace(line,@"\[(?:해결|계속|개입)\]","").Trim();
            if(line.Length<6)continue;
            // 파일 이름의 점("index.html 8행")에서는 자르지 않습니다.
            string first=Regex.Split(line,@"(?<=[다요음임함됨]\.)\s+|(?<=[!?])\s+")[0].Trim();
            if(Regex.IsMatch(first,@"(?:다|요|음|임|함|됨)[.!?]?$"))return Short(first,limit);
            if(spare==""&&first.Length>=24&&!raw.TrimStart().StartsWith("#"))spare=first;
        }
        return Short(spare,limit);
    }
    // 더 고칠 것이 있다는 글에서 잘된 점("시험 통과를 확인했습니다")이 아니라 모자란 점을 고릅니다.
    static string Complaint(string body,int limit){
        foreach(string raw in (body??"").Split('\n'))
            foreach(string part in Regex.Split(Bare(raw),@"(?<=[다요음임함됨]\.)\s+")){
                string line=part.Trim();
                // 기록이 길어 중간에 끊긴 문장은 쓰지 않습니다.
                if(line.Length>9&&Regex.IsMatch(line,@"(?:다|요|음|임|함|됨)[.!?]?$")&&Regex.IsMatch(line,@"않|못|없[다는어습고으]|빠[졌진뜨]|아직|틀[렸린리]|실패|결함|미확인|다릅|어긋|모자|부족|누락|남[아았은]|잘못|깨[지졌]|차단|거절")&&
                    !Regex.IsMatch(line,@"(?:문제|결함|이상|남은 것)(?:가|이|은|는|도)? 없|실패 0|(?:바꾸|변경하|수정하|반복하|실행하)지 않았"))return Short(line,limit);
            }
        return "";
    }
    // 가운데를 자르지 않고 낱말 끝에서 멈춥니다.
    public static string Short(string text,int limit){
        if(text.Length<=limit)return text;
        int cut=text.LastIndexOf(' ',limit-1);
        return text.Substring(0,cut>limit/2?cut:limit-1).TrimEnd(' ',',','·',':',';')+"…";
    }
    // 다른 AI의 완료 확인 글. 판정은 글의 맨 끝에 있습니다.
    public static string Verdict(string who,string body){
        string end=String.Join("\n",(body??"").TrimEnd().Split('\n').Reverse().Take(4));
        bool good=end.Contains("[해결]"),more=end.Contains("[계속]");
        if(good&&!more)return who+" 확인 · 부탁한 대로 됐습니다.";
        string first=more&&!good?Complaint(body,120):FirstSentence(body,120);
        if(more&&!good)return who+" 확인 · 아직 고칠 것이 있습니다."+(first==""?"":" "+first);
        return first==""?"":who+" 확인 · "+first;
    }
    public static string Cause(string who,string body){
        string first=FirstSentence(body,130);
        return first==""?"":who+" 원인 분석 · "+first;
    }
    // 앱 안에서만 쓰는 말로 적힌 까닭은 뜻을 풀어 씁니다.
    static readonly string[][] Reasons={
        new[]{@"^변경안 대조 실패|정확히 한 곳에서 일치하는","AI가 고치려던 자리가 지금 파일과 맞지 않았습니다."},
        new[]{@"^변경안 범위 오류|^자동 적용 범위 밖|^교정(?:은|에서는| 범위)|^자동 점검은","자동으로 고칠 수 없는 파일이 섞여 있어 뺐습니다."},
        new[]{@"^파일 (?:동시 편집|충돌)","고치는 사이에 같은 파일이 바뀌어 다시 합니다."},
        new[]{@"^작업 목록 형식|^작업 상태와 변경 목록","AI 답의 형식이 맞지 않아 다시 받습니다."},
        new[]{@"읽을 수 있도록 허용|읽기 권한을 (?:열|허용)","고칠 파일을 읽지 못했습니다."},
        new[]{@"읽기 전용(?:입니다|이라|이어서|으로)","파일에 쓸 수 없는 상태였습니다."}};
    static readonly string[] Nth={"","첫 번째","두 번째","세 번째","네 번째","다섯 번째"};
    // "해결될 때까지 · 2차 원인 검토 · 검증 미완료 ·  실제 파일 변경 없음 · 까닭" → "두 번째 시도에서는 고치지 못했습니다. 까닭"
    public static string Attempt(string text){
        var m=Regex.Match(text??"",@"^해결될 때까지 · (\d+)차 원인 검토 · ([\s\S]*)$");
        // 시험이나 빌드가 실패한 줄은 어느 시험인지 보여 주는 원래 요약이 더 낫습니다.
        if(!m.Success||Regex.IsMatch(m.Groups[2].Value,@"검사 실패|실패한 시험 · |통과하지 못"))return "";
        int n;Int32.TryParse(m.Groups[1].Value,out n);
        string nth=n>0&&n<Nth.Length?Nth[n]:n+"번째";
        if(m.Groups[2].Value.StartsWith("완료 검증 미통과")){
            string left=Complaint(m.Groups[2].Value.Substring("완료 검증 미통과".Length).Trim(' ','·'),120);
            return nth+" 확인에서 더 고칠 것이 나왔습니다."+(left==""?"":" "+left);
        }
        string why=Regex.Replace(m.Groups[2].Value,@"(?:검증 미완료|실제 파일 변경 없음|\[(?:권한부여|대상선택|로그인|본인인증)\])\s*(?:·\s*)?","");
        // 가운데가 생략된 긴 기록에서는 생략 표시 앞까지만 씁니다.
        why=Regex.Split(why,@"\n?…\s*\[중간 생략\]\s*…\n?")[0];
        foreach(var known in Reasons)if(Regex.IsMatch(why,known[0])){why=known[1];return nth+" 시도에서는 고치지 못했습니다. "+why;}
        // 이미 고쳐 둔 것을 다시 본 시도입니다. "남은 파일 수정은 없습니다"는 실패가 아닙니다.
        if(Regex.IsMatch(why,@"(?:추가(?:로)?|남은|더(?: 이상)?)\s*(?:파일\s*)?(?:수정|고칠|변경)[^.\n]{0,14}(?:없|불필요|필요하지 않)"))
            return nth+" 확인에서는 더 고칠 것이 없었습니다."+(Regex.IsMatch(why,@"(?:빌드|테스트|시험|검사)[^.\n]{0,28}(?:없|미실행|실행하지)")?" 이 폴더에는 돌려 볼 빌드나 시험이 없어 더 확인하지는 못했습니다.":"");
        why=Complaint(why.Replace("\n"," "),120);
        // "변경한 파일이 없습니다"는 같은 말이라 덧붙이지 않습니다.
        if(Regex.IsMatch(why,@"^(?:이번에는 )?(?:변경|수정|고친|저장)[^.]{0,12}(?:없습니다|없음|못했습니다)\.?$|파일을 (?:고치지|수정하지) (?:못했|않았)습니다\.?$|^\{|직접 적용합니다"))why="";
        return nth+" 시도에서는 고치지 못했습니다."+(why==""?"":" "+why);
    }

    static bool Closed(string word,out bool rieul){
        char c=word.Length==0?'\0':word[word.Length-1];
        int final=c>=0xAC00&&c<=0xD7A3?(c-0xAC00)%28:0;
        rieul=final==8;return final>0;
    }
    // 화면에 "설계"로 보이는 참여자를 글에서 "ChatGPT"로 부르면 누구인지 알 수 없습니다. 바꾼 이름으로 맞추고 뒤의 조사도 고칩니다.
    public static string Renamed(string text,IDictionary<string,string> names){
        if(String.IsNullOrEmpty(text)||names==null)return text??"";
        foreach(var pair in names.OrderByDescending(p=>p.Key.Length)){
            string name=pair.Value;
            if(String.IsNullOrEmpty(name)||name==pair.Key)continue;
            bool rieul,closed=Closed(name,out rieul);
            text=Regex.Replace(text,@"(?<![A-Za-z0-9_./\\@-])"+Regex.Escape(pair.Key)+@"(?![A-Za-z0-9_/\\-]|\.\w| (?:CLI|앱|웹|계정|API|Code|Desktop)(?![A-Za-z0-9]))(?:(가|는|를|와|로|이|은|을|과|으로)(?![가-힣]))?",m=>{
                switch(m.Groups[1].Value){
                    case "가":case "이":return name+(closed?"이":"가");
                    case "는":case "은":return name+(closed?"은":"는");
                    case "를":case "을":return name+(closed?"을":"를");
                    case "와":case "과":return name+(closed?"과":"와");
                    case "로":case "으로":return name+(closed&&!rieul?"으로":"로");
                    default:return name;
                }
            });
        }
        return text;
    }
}
