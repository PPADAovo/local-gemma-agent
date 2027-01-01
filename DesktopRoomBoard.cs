using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

// 폴더의 "개발목표.md"를 보고 할 일을 하나씩 이어서 개발합니다 (2026-12-27, Claude).
// - 계기: "해결될 때까지"로 두었는데도 보낸 말 한 줄이 끝나면 "다 됐습니다, 하실 일 없습니다"로 닫음(회의실 112).
//   앱은 그 부탁이 끝났는지만 보고, 전체 목표에서 남은 일은 보지 않았습니다.
// - 할 일은 한 줄에 하나: "- [ ] 3 제목". 표시는 빈칸 대기, ~ 하는 중, x 끝, ! 막힘. 번호 없는 줄은 사람이 할 일이라 건드리지 않습니다.
// - 화면과 상관없는 규칙만 둡니다. 이어서 보내는 일은 DesktopRailPages.cs의 boardNext가 합니다.
sealed class RoomTodo {
    public string Id="",Mark=" ",Title="",Note="";
    public int Tries;
}
static class RoomBoard {
    public const string FileName="개발목표.md",Line="개발 목표 · ";
    static readonly Regex Item=new Regex(@"^- \[(?<mark>[ xX~!])\] (?<id>\d{1,9}) (?<title>.+?)[ \t]*$",RegexOptions.CultureInvariant);
    static readonly Regex Result=new Regex(@"^  - (?<text>.*?)(?: \(시도 (?<tries>\d+)번\))?[ \t]*$",RegexOptions.CultureInvariant);

    public static string PathOf(string root){return Path.Combine(root??"",FileName);}
    public static bool Has(string root){
        try{return !String.IsNullOrWhiteSpace(root)&&File.Exists(PathOf(root));}catch(Exception){return false;}
    }
    static string[] Rows(string text){return (text??"").Split('\n');}
    public static List<RoomTodo> Parse(string text){
        var list=new List<RoomTodo>();bool code=false;
        var rows=Rows(text);
        for(int i=0;i<rows.Length;i++){
            string row=rows[i].TrimEnd('\r');
            if(row.StartsWith("```"))code=!code;
            var m=code?Match.Empty:Item.Match(row);
            if(!m.Success||list.Any(t=>t.Id==m.Groups["id"].Value))continue; // 같은 번호가 두 번 나오면 앞의 것만 씁니다.
            var todo=new RoomTodo{Id=m.Groups["id"].Value,Mark=m.Groups["mark"].Value.ToLowerInvariant(),Title=m.Groups["title"].Value};
            var note=i+1<rows.Length?Result.Match(rows[i+1].TrimEnd('\r')):Match.Empty;
            if(note.Success){todo.Note=note.Groups["text"].Value;Int32.TryParse(note.Groups["tries"].Value,out todo.Tries);}
            list.Add(todo);
        }
        return list;
    }
    // 하다 만 것부터, 없으면 첫 대기.
    public static RoomTodo Next(List<RoomTodo> list){
        return list.FirstOrDefault(t=>t.Mark=="~")??list.FirstOrDefault(t=>t.Mark==" ");
    }
    // 막힌 항목은 포기하지 않고 다른 일과 번갈아 확인합니다. 사람이 표시한 ! 는 보존합니다.
    public static RoomTodo NextCycle(List<RoomTodo> list){
        return list.FirstOrDefault(t=>t.Mark=="~")??
            list.Where(t=>t.Mark==" "||t.Mark=="!"&&t.Tries>0).OrderBy(t=>t.Tries).FirstOrDefault();
    }
    // 그 할 일의 표시와 바로 아래 결과 한 줄만 바꿉니다. 다른 줄과 줄바꿈은 그대로 둡니다. 번호를 못 찾으면 원문 그대로입니다.
    public static string Mark(string text,string id,string mark,string note,int tries){
        var rows=Rows(text).ToList();bool code=false;
        for(int i=0;i<rows.Count;i++){
            string end=rows[i].EndsWith("\r")?"\r":"",row=rows[i].TrimEnd('\r');
            if(row.StartsWith("```"))code=!code;
            var m=code?Match.Empty:Item.Match(row);
            if(!m.Success||m.Groups["id"].Value!=id)continue;
            rows[i]="- ["+mark+"] "+id+" "+m.Groups["title"].Value+end;
            bool had=i+1<rows.Count&&Result.IsMatch(rows[i+1].TrimEnd('\r'));
            if(note!=null){
                string line="  - "+Regex.Replace(note,@"\s+"," ").Trim()+(tries>0?" (시도 "+tries+"번)":"");
                if(note.Trim()==""&&tries==0){if(had)rows.RemoveAt(i+1);}
                else if(had)rows[i+1]=line+(rows[i+1].EndsWith("\r")?"\r":"");
                else{
                    // 파일 끝에 줄바꿈이 없던 마지막 줄이면 앞줄에 줄바꿈 모양을 맞춥니다.
                    if(end==""&&i==rows.Count-1&&text.Contains("\r\n"))rows[i]+="\r";
                    rows.Insert(i+1,line+end);
                }
            }
            break;
        }
        return String.Join("\n",rows);
    }
    // 화면에는 "제목: 설명"에서 제목만 보입니다.
    public static string Name(RoomTodo todo){int cut=todo.Title.IndexOf(": ",StringComparison.Ordinal);return todo.Id+"번 "+Short(cut>1?todo.Title.Substring(0,cut):todo.Title,50);}
    public static string Progress(List<RoomTodo> list){
        int done=list.Count(t=>t.Mark=="x"),stuck=list.Count(t=>t.Mark=="!");
        return list.Count+"개 중 "+done+"개 끝"+(stuck>0?" · 막힘 "+stuck+"개":"");
    }
    // 목표 문서를 보고 이어서 개발하라는 말. "목표 문서 고쳐줘"나 "보여줘"는 아닙니다.
    public static bool Starts(string message){
        string t=(message??"").Trim();
        if(t.Length==0||t.Length>200||Regex.IsMatch(t,@"멈춰|멈추|그만|중지|보여\s*줘|알려\s*줘|요약|설명|\?"))return false;
        bool goal=Regex.IsMatch(t,@"개발\s*목표|개발\s*판|목표\s*(?:문서|파일)");
        bool go=Regex.IsMatch(t,@"계속|이어서|이어\s*가|시작|진행|개발\s*해|만들어|끝까지|될\s*때까지");
        return goal&&go||Regex.IsMatch(t,@"(?:계속|이어서|끝까지|될\s*때까지)\s*(?:서로\s*)?개발\s*(?:해|하|진행)");
    }
    public static string Request(RoomTodo todo,string root){
        if(todo.Tries>0&&todo.Note.StartsWith(OnlyOpinion))
            return "\""+root+"\" 폴더의 「"+FileName+"」 "+todo.Id+"번을 구현해줘.\n할 일: "+todo.Title+
                "\n이 일은 이미 만들어 저장했고 시험도 모두 통과했으니 다시 만들지 마. 다른 AI가 남긴 이 의견 하나만 지금 파일과 대조해서, 맞으면 그 부분만 고치고 아니면 고치지 말고 까닭을 적어줘.\n남은 의견: "+todo.Note.Substring(OnlyOpinion.Length)+
                "\n목표 문서의 표시는 앱이 바꾸니 건드리지 마.";
        return "\""+root+"\" 폴더의 「"+FileName+"」 "+todo.Id+"번을 구현해줘.\n할 일: "+todo.Title+
            (todo.Note!=""&&todo.Tries>0?"\n지난번에 못 끝낸 까닭: "+todo.Note+"\n같은 방법을 되풀이하지 말고 다른 방법으로 풀어줘.":"")+
            "\n먼저 「"+FileName+"」의 원하는 것과 꼭 지킬 것을 읽고, 지금 코드를 확인한 다음 필요한 파일을 고치고 시험도 함께 만들어줘. "+
            "이번에는 이 번호만 하고, 목표 문서의 표시는 앱이 바꾸니 건드리지 마.";
    }
    // 적어 둔 일을 다 했으면, 목표에 비춰 모자란 것을 찾아 할 일을 더 적게 합니다.
    public static RoomTodo Refill(List<RoomTodo> list){
        int last=list.Select(t=>Int32.Parse(t.Id)).DefaultIfEmpty(0).Max();
        return new RoomTodo{Id="",Title="지금 코드를 목표와 견줘 보고 실제 사용을 막는 결함, 빠진 시험, 불편한 화면, 정밀도가 낮은 부분을 실측 근거와 함께 찾아서, 「"+FileName+"」의 '## 할 일' 맨 아래에 '- [ ] "+(last+1)+" 제목: 무엇이 되면 끝인지' 모양으로 번호를 이어 적기. 기존 항목을 되풀이하거나 근거 없이 일을 만들지 않습니다. 없다면 검사한 범위를 보고합니다. 코드는 고치지 않습니다."};
    }
    // 앱이 대신 보낸 긴 부탁은 화면에 한 줄로만 보입니다. 기록과 AI에게는 원문이 그대로 갑니다.
    public static string Shown(string text){
        var one=Regex.Match(text??"",@"^""[^""]+"" 폴더의 「"+Regex.Escape(FileName)+@"」 (\d+)번을 구현해줘\.\r?\n할 일: ([^\r\n:]+)");
        if(one.Success)return "개발 목표 "+one.Groups[1].Value+"번 · "+one.Groups[2].Value.Trim();
        return Regex.IsMatch(text??"",@"^""[^""]+"" 폴더의 「"+Regex.Escape(FileName)+"」에 다음 할 일을 더해줘")?"개발 목표 · 다음 할 일 정하기":text??"";
    }
    public static string RefillRequest(RoomTodo todo,string root){return "\""+root+"\" 폴더의 「"+FileName+"」에 다음 할 일을 더해줘.\n"+todo.Title;}

    // 앱이 저장된 파일과 시험 결과를 다시 읽어 만든 확인 내역으로만 판단합니다. AI가 "다 했다"고 쓴 말은 보지 않습니다.
    public static bool RetryNodeTest(string label,string error){
        return label=="기능 테스트 · npm run test"&&
            (error??"").Contains("Unable to deserialize cloned data due to invalid or unsupported version")&&
            !Regex.IsMatch(error,@"AssertionError|ERR_ASSERTION|expected:|actual:",RegexOptions.IgnoreCase);
    }
    public static bool Unresolved(string text){
        return Regex.IsMatch(text??"",@"못\s*(?:했|하였|끝|함|합|해|받)|애매(?:합|하|했)|안\s*(?:됐|되었|됩니다)|미완료|미해결|확인 불가|검증 보류|자료 부족|(?:오류|에러)(?!\s*(?:0|없|해결))|실패하던 시험 [1-9]|실패 [1-9]|\[계속\]|\[개입\]");
    }
    public static bool Passed(string receipt){
        string r=receipt??"";
        if(Unresolved(r)||Regex.IsMatch(r,@"검사 실패|검토 의견 남음|종료 미확인|미완료|보류|고친 파일의 시험 없음|시험 0건"))return false;
        return Regex.IsMatch(r,@"^(?:\d+개 파일 변경 확인|바꾼 파일 없음)")&&Regex.IsMatch(r,@"기능 테스트 [1-9]\d*개 통과");
    }
    // 시험은 모두 통과했고 다른 AI의 의견만 남았으면 그 의견을 돌려줍니다. 처음부터 다시 하지 않고 의견만 확인하게 합니다
    // (2026-12-27 회의실 116: 다섯 조각을 모두 끝내고 시험 116개가 통과했는데 의견 하나 때문에 9번을 처음부터 다시 함).
    public static string Opinion(string receipt,string report){
        if(!(receipt??"").Contains("검토 의견 남음")||!Passed(receipt.Replace("검토 의견 남음","")))return "";
        var said=Regex.Matches(report??"",@"(?m)^남은 의견 · ([^\r\n]+)").Cast<Match>().Select(m=>m.Groups[1].Value.Trim()).ToArray();
        return said.Length==0?"":OnlyOpinion+Short(String.Join(" / ",said),1200);
    }
    // 검토 글에서 고칠 곳과 고칠 방법이 적힌 부분만 한 줄로 뽑습니다. 첫 줄만 넘기면 "항목 2가 미충족"만 남아 무엇을 고칠지 알 수 없습니다(회의실 116).
    public static string Defect(string text,int most){
        string t=Regex.Replace(text??"",@"\[([^\]\n]+)\]\((?:file|https?):[^)\n]*\)","$1");
        string head=Regex.Match(t,@"^완료 검증 미통과 · ").Value;t=t.Substring(head.Length);
        var from=Regex.Match(t,@"(?m)^[ \t>#*-]*(?:\d+[.)][ \t]*)?(?:\*\*)?[ \t]*(?:(?:남은|실제|확인된)[ \t]*)?(?:결함|누락|수정 필요|문제점|미충족 항목)(?![^\r\n]{0,12}(?:없|아님))");
        if(from.Success)t=t.Substring(from.Index);
        t=Regex.Replace(t,@"(?m)^[ \t]*(?:\*\*)?참고(?:\*\*)?[ \t]*[:：][^\r\n]*|\[계속\]|\*\*|`","");
        return head+Short(t,most);
    }
    // 작업별 상태를 먼저 확인합니다. 시험명이나 과거 기록에 인용된 오류는 현재 실패가 아닙니다.
    public static string Outstanding(string report){
        var m=Regex.Match(report??"",@"(?m)^(?:\d+\.\s*\[(?:확인 못 함|보류|미완료|실패)\]|남은 일 · |검증 보류 · )[^\r\n]*");
        return m.Success?Short(m.Value,240):"";
    }
    // 추가 변경이 없더라도 검사가 끝나야 완료입니다.
    public static bool NothingLeft(RoomTodo todo,string receipt){
        return todo.Tries>0&&todo.Note.StartsWith(OnlyOpinion)&&Already(receipt);
    }
    // 이미 만들어져 있어 고칠 것이 없던 일은, 앱이 직접 돌린 기능 시험이 통과했을 때만 끝난 것으로 봅니다
    // (2026-12-28, 초안: 제미나이, 검토: Claude. 회의실 116: 다 된 29번을 시험하지 않아 세 번 되풀이한 뒤 "막힘"으로 적음).
    public static bool Already(string report){
        string head=(report??"").Split('\n')[0];
        return !Unresolved(head)&&head.StartsWith("추가 변경 없음 · ",StringComparison.Ordinal)&&!Regex.IsMatch(head,@"검사 실패|미확인|승인 꺼짐|기능 테스트 미실행|실패하던 시험| 실패 [1-9]")&&
            Regex.IsMatch(head,@"기능 테스트 · [^\r\n]*? 통과 · 전체 \d+ · 통과 [1-9]");
    }
    public const string OnlyOpinion="검토 의견만 남음 · ";
    public static bool Busy(string reason){
        return Regex.IsMatch(reason??"",@"사용량|한도|quota|rate.?limit|로그인 만료|연결이? (?:끊|실패)|응답 시간 초과|ECONN|ETIMEDOUT|응답할 수 있는 AI|응답 가능한 AI",RegexOptions.IgnoreCase);
    }
    // 회의를 시작하지 못한 까닭이 사람이 정할 일(폴더 승인, 사라진 폴더)이면 멈추고, 아니면 잠시 뒤 다시 합니다
    // (2026-12-28, 초안: 제미나이, 검토: Claude. 회의실 116: 앱이 자기 코드를 고치던 순간의 오류 한 번으로 밤새 멈춤).
    public static bool GivesUp(string fault,bool folder){return !folder||Regex.IsMatch(fault??"",@"승인|거절|거부");}
    public static int RetrySeconds(int tries){return tries<=1?60:tries==2?300:tries==3?900:1800;}
    // AI가 못한 것이 아니라 앱의 코드를 불러오지 못한 것입니다. 할 일의 시도 횟수로 세지 않습니다.
    public static bool AppBroken(string reason){return Regex.IsMatch(reason??"",@"does not provide an export named|ERR_MODULE_NOT_FOUND|Cannot find module",RegexOptions.IgnoreCase);}
    // 이어 가던 방과 폴더. 방마다 한 줄(방, 탭, 폴더)이고, 예전 모양(방 한 줄, 폴더 한 줄)도 읽습니다.
    public static List<KeyValuePair<string,string>> Goals(string text){
        var list=new List<KeyValuePair<string,string>>();
        var rows=Rows(text).Select(r=>r.Trim()).Where(r=>r!="").ToArray();
        for(int i=0;i<rows.Length;i++){
            int cut=rows[i].IndexOf('\t');Guid id;string folder;
            if(cut>0){if(!Guid.TryParse(rows[i].Substring(0,cut).Trim(),out id))continue;folder=rows[i].Substring(cut+1).Trim();}
            else{if(!Guid.TryParse(rows[i],out id)||i+1>=rows.Length||rows[i+1].Contains("\t"))continue;folder=rows[++i];}
            if(folder=="")continue;
            list.RemoveAll(g=>g.Key==id.ToString());list.Add(new KeyValuePair<string,string>(id.ToString(),folder));
        }
        return list;
    }
    public static string KeepGoals(string text,string key,string folder){
        var list=Goals(text);Guid id;
        if(!Guid.TryParse(key,out id))return text??"";
        list.RemoveAll(g=>g.Key==id.ToString());
        if(!String.IsNullOrWhiteSpace(folder))list.Add(new KeyValuePair<string,string>(id.ToString(),folder.Trim()));
        return String.Join("\n",list.Select(g=>g.Key+"\t"+g.Value));
    }
    public static string Short(string text,int most){
        string t=Regex.Replace(text??"",@"\s+"," ").Trim();
        return t.Length<=most?t:t.Substring(0,most).TrimEnd()+"…";
    }

    static string Git(string root,string args,int seconds){
        var start=new ProcessStartInfo("git","-c core.quotepath=false "+args){WorkingDirectory=root,UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8};
        start.EnvironmentVariables["GIT_TERMINAL_PROMPT"]="0";start.EnvironmentVariables["GCM_INTERACTIVE"]="never"; // 뒤에서 로그인 창을 띄우지 않습니다.
        using(var p=Process.Start(start)){
            var output=p.StandardOutput.ReadToEndAsync();var error=p.StandardError.ReadToEndAsync();
            if(!p.WaitForExit(seconds*1000)){try{p.Kill();}catch(Exception){}throw new TimeoutException("git 응답 없음");}
            if(p.ExitCode!=0)throw new Exception(Short("git "+args.Split(' ')[0]+" · "+error.Result+" "+output.Result,400));
            return output.Result;
        }
    }
    // 원격이 이전 여러 작업을 한 커밋으로 묶었고 이쪽은 그 다음 번호를 마친 경우입니다.
    // 원격의 진행 표시 하나와 새 대기 항목 외에는 문서의 모든 줄이 그대로 남아야 합니다.
    static bool CompletedBoard(string remote,string local,string id){
        var previous=Parse(remote);var done=Parse(local).FirstOrDefault(t=>t.Id==id);
        if(done==null||done.Mark!="x"||done.Note==""||done.Tries!=0||
           !previous.Any(t=>t.Id==id&&t.Mark=="~"&&t.Title==done.Title&&t.Note==""))return false;
        var expected=Rows(Mark(remote,id,"x",done.Note,0));
        int pos=0,last=previous.Max(t=>Int32.Parse(t.Id));
        foreach(var row in Rows(local)){
            if(pos<expected.Length&&row==expected[pos]){pos++;continue;}
            var item=Item.Match(row.TrimEnd('\r'));
            if(!item.Success||item.Groups["mark"].Value!=" "||Int32.Parse(item.Groups["id"].Value)<=last)return false;
            last=Int32.Parse(item.Groups["id"].Value);
        }
        return pos==expected.Length;
    }
    static string[] SnapshotFiles(string root,string head,string target){
        var task=Regex.Match(Git(root,"log -1 --format=%s "+head,20),@"^회의실: (\d{1,9})번 ");
        if(!task.Success||Git(root,"rev-list --parents -1 "+head,20).Trim().Split(' ').Length!=2)return null;
        if(!CompletedBoard(Git(root,"show "+target+":"+FileName,20),Git(root,"show "+head+":"+FileName,20),task.Groups[1].Value))return null;
        string prior=head+"^";
        var own=new HashSet<string>(Git(root,"diff --no-renames --name-only -z "+prior+" "+head,20).Split('\0'),StringComparer.OrdinalIgnoreCase);
        if(!own.Contains(FileName))return null;
        var files=Git(root,"diff --no-renames --name-only -z "+prior+" "+target,20).Split('\0')
            .Where(f=>f!=""&&f!=FileName).ToArray();
        if(files.Length==0||files.Length>48||files.Distinct(StringComparer.OrdinalIgnoreCase).Count()!=files.Length)return null;
        foreach(string f in files){
            if(own.Contains(f)||!Regex.IsMatch(f,@"^[\p{L}\p{N}_ -][\p{L}\p{N}_ ./-]*$")||f.Split('/').Any(s=>s==""||s.StartsWith(".")||s.EndsWith(".")||s.EndsWith(" ")))return null;
            string path=root;
            foreach(string part in f.Split('/')){
                path=Path.Combine(path,part);
                if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)return null;
            }
            if(!File.Exists(path))return null;
            // 새 파일도 포함합니다. Git의 줄바꿈 정규화 전후 모두 검사합니다.
            string entry=Git(root,"--literal-pathspecs ls-tree -z "+target+" -- \""+f+"\"",20);
            if(!entry.StartsWith("100644 blob ")||!entry.EndsWith("\t"+f+"\0",StringComparison.Ordinal))return null;
            string blob=entry.Split('\t')[0].Substring(12);
            if(Git(root,"hash-object --no-filters -- \""+f+"\"",20).Trim()!=blob&&
               Git(root,"hash-object -- \""+f+"\"",20).Trim()!=blob)return null;
        }
        return files;
    }
    // 충돌을 작업 폴더 밖에서 먼저 검사합니다. 다른 사람이 시작한 병합이나 스테이징을 건드리지 않습니다.
    public static string Receive(string root){
        try{
            if(!Directory.Exists(Path.Combine(root,".git"))&&!File.Exists(Path.Combine(root,".git")))return "";
            if(Git(root,"rev-parse --show-prefix",20).Trim()!="")return "저장소 최상위 폴더가 아닙니다.";
            foreach(string name in new[]{"MERGE_HEAD","CHERRY_PICK_HEAD","REVERT_HEAD","rebase-merge","rebase-apply"}){
                string marker=Path.Combine(root,Git(root,"rev-parse --git-path "+name,20).Trim());
                if(File.Exists(marker)||Directory.Exists(marker))return "기존 Git 작업 진행 중 · "+name;
            }
            if(Git(root,"ls-files -u",20)!="")return "해결하지 않은 파일 충돌이 있습니다.";
            if(!Git(root,"remote",20).Split('\n').Any(x=>x.Trim()=="origin"))return "";
            Git(root,"fetch --quiet origin refs/heads/main:refs/remotes/origin/main",60);
            string target=Git(root,"rev-parse --verify refs/remotes/origin/main^{commit}",20).Trim();
            if(!Regex.IsMatch(target,@"^[0-9a-f]{40,64}$"))return "가져온 버전을 확인하지 못했습니다.";
            if(Git(root,"rev-list --count HEAD.."+target,20).Trim()=="0")return "";
            if(Git(root,"diff --cached --name-only",20)!="")return "저장 대기 중인 변경을 보호했습니다.";
            string head=Git(root,"rev-parse HEAD",20).Trim();
            string[] same=new string[0];bool snapshot=false;
            try{Git(root,"merge-tree --write-tree --name-only HEAD "+target,60);}
            catch(Exception ex){
                string failure="병합 사전 검사 실패 · "+ex.Message;
                if(!ex.Message.Contains("CONFLICT"))return failure;
                try{same=SnapshotFiles(root,head,target);}catch(Exception){return failure;}
                if(same==null)return failure;
                snapshot=true;
            }
            // Git은 겹치는 미저장 파일이 있으면 병합을 거절합니다. 자동 덮어쓰기나 강제 취소를 하지 않습니다.
            if(!snapshot&&Git(root,"merge-base HEAD "+target,20).Trim()==head){
                // 원격과 같은 내용을 이미 작성한 파일은 인덱스만 맞춥니다. 원격과 다른 수정은 Git이 보호합니다.
                var changed=new HashSet<string>(Git(root,"diff --name-only -z --diff-filter=M HEAD "+target,20).Split('\0'));
                var different=new HashSet<string>(Git(root,"diff --name-only -z "+target,20).Split('\0'));
                same=Git(root,"diff --name-only -z --diff-filter=M",20).Split('\0')
                    .Where(f=>f!=""&&changed.Contains(f)&&!different.Contains(f)&&!f.Contains("\"")).ToArray();
            }
            string paths=String.Join(" ",same.Select(f=>"\""+f+"\""));
            if(Git(root,"rev-parse HEAD",20).Trim()!=head||Git(root,"diff --cached --name-only",20)!="")return "검사 중 변경이 있어 다시 확인합니다.";
            if(paths!="")Git(root,"--literal-pathspecs restore --staged --source="+target+" -- "+paths,20);
            try{
                string next=target;
                if(snapshot){
                    // 원격과 같은 파일만 인덱스에 올렸는지 완성된 트리로 다시 확인합니다.
                    string tree=Git(root,"write-tree",20).Trim();
                    var changed=Git(root,"diff --no-renames --name-only -z "+head+" "+tree,20).Split(new[]{'\0'},StringSplitOptions.RemoveEmptyEntries);
                    if(!new HashSet<string>(same).SetEquals(changed)||
                       Git(root,"--literal-pathspecs diff --name-only "+target+" "+tree+" -- "+paths,20)!=""||
                       Git(root,"rev-parse HEAD",20).Trim()!=head)
                        throw new Exception("동시에 바뀐 파일이 있어 병합을 보류합니다.");
                    next=Git(root,"commit-tree "+tree+" -p "+head+" -p "+target+" -m \"회의실 동기화: 원격과 일치하는 이전 작업과 완료한 목표 보존\"",20).Trim();
                    if(!Regex.IsMatch(next,@"^[0-9a-f]{40,64}$"))throw new Exception("병합 버전을 확인하지 못했습니다.");
                }
                Git(root,"-c merge.autoStash=false merge "+(paths==""?"":"--ff-only ")+"--no-edit --quiet "+next,60);
            }catch(Exception){
                if(paths!=""&&Git(root,"rev-parse HEAD",20).Trim()==head&&
                   Git(root,"--literal-pathspecs diff --cached --name-only "+target+" -- "+paths,20)=="")
                    Git(root,"--literal-pathspecs restore --staged --source="+head+" -- "+paths,20);
                throw;
            }
            return Git(root,"rev-list --count HEAD.."+target,20).Trim()=="0"?"":"병합 후 버전이 일치하지 않습니다.";
        }catch(Exception ex){return ex.Message;}
    }
    // 이번에 회의실이 고친 파일과 목표 문서만 저장합니다. 다른 대화가 고치던 파일은 넣지 않습니다. 확인을 거치도록 main이 아니라 room 가지에 올립니다.
    public static string Send(string root,string[] files,string title){
        try{
            if(!Directory.Exists(Path.Combine(root,".git")))return "";
            var names=files.Concat(new[]{FileName}).Select(f=>f.Replace('\\','/').Trim()).Where(f=>f!=""&&!f.Contains("..")&&!Path.IsPathRooted(f)&&!Regex.IsMatch(f,@"(^|/)\.env|(^|/)\.git(/|$)|(^|/)data/")).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
            string list=String.Join(" ",names.Select(f=>"\""+f+"\""));
            Git(root,"add -A -- "+list,30);
            if(Git(root,"diff --cached --name-only -- "+list,20).Trim()=="")return "";
            Git(root,"commit --quiet -m \"회의실: "+Short(title.Replace("\"","'").Replace("\\","/"),70)+"\" -- "+list,30);
            Git(root,"push --quiet origin HEAD:refs/heads/room",90);
            return "";
        }catch(Exception ex){return ex.Message;}
    }
    public static string[] Files(string report){
        var m=Regex.Match(report??"",@"(?m)^변경 파일 · ([^\r\n]+)");
        return m.Success?m.Groups[1].Value.Split(new[]{", "},StringSplitOptions.RemoveEmptyEntries).Select(f=>f.Trim()).ToArray():new string[0];
    }
}
