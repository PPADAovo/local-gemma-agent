using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;

// 답변이 근거로 든 파일, 줄 번호, 식별자를 앱이 실제 파일과 대조합니다. 모델을 부르지 않습니다.
// - 고른 프로젝트 폴더 안만 봅니다. 파일 내용은 결과에 넣지 않습니다.
// - 있다는 확인이지 주장이 옳다는 확인은 아닙니다. 새로 만들자는 파일은 틀린 근거로 세지 않습니다.
sealed class RoomCitation {
    public string Text="",State="";
    public bool Broken;
}
static class RoomEvidence {
    const int MostRefs=40,MostFiles=20000;
    const long MostBytes=4194304;
    static readonly Regex Ref=new Regex(@"(?<![\w/\\.:-])(?<file>(?:[\w가-힣.-]+[/\\])*[\w가-힣.-]+\.(?:mjs|cjs|js|tsx|ts|jsx|cs|xaml|ps1|py|json|html|css|md))(?![A-Za-z0-9_])(?:(?::|#L)(?<line>\d{1,6})(?!\d)|(?:의|에서)?\s+(?<line>\d{1,6})\s*(?:행|줄|번째 줄))?",RegexOptions.IgnoreCase);
    static readonly Regex Symbol=new Regex(@"`(?<name>[A-Za-z_$][\w$]{3,60})(?:\(\))?`");
    static readonly Regex Proposed=new Regex(@"새로|새\s*파일|신규|신설|추가할|만들|생성|작성할|제안|없는\s*파일|없습니다|삭제");
    static readonly HashSet<string> Skip=new HashSet<string>(StringComparer.OrdinalIgnoreCase){".git","node_modules","bin","obj","build-check","대화기록","기억","작업로그","복구기록","캡처"};

    static Dictionary<string,List<string>> Index(string root){
        var found=new Dictionary<string,List<string>>(StringComparer.OrdinalIgnoreCase);
        var dirs=new Queue<string>();dirs.Enqueue(root);
        int count=0;
        while(dirs.Count>0&&count<MostFiles){
            string dir=dirs.Dequeue();
            try{
                foreach(string sub in Directory.GetDirectories(dir))
                    if(!Skip.Contains(Path.GetFileName(sub))&&(File.GetAttributes(sub)&FileAttributes.ReparsePoint)==0)dirs.Enqueue(sub);
                foreach(string file in Directory.GetFiles(dir)){
                    if((File.GetAttributes(file)&FileAttributes.ReparsePoint)!=0)continue;
                    List<string> same;string name=Path.GetFileName(file);
                    if(!found.TryGetValue(name,out same))found[name]=same=new List<string>();
                    same.Add(file);
                    if(++count>=MostFiles)break;
                }
            }catch(IOException){}catch(UnauthorizedAccessException){}
        }
        // 다 훑지 못했으면 "없음"이라고 말할 수 없습니다.
        return count>=MostFiles?null:found;
    }
    public static List<RoomCitation> Check(string root,IEnumerable<string> answers){
        var result=new List<RoomCitation>();
        if(String.IsNullOrWhiteSpace(root)||!Directory.Exists(root))return result;
        root=Path.GetFullPath(root).TrimEnd('\\','/');
        var index=Index(root);
        if(index==null)return result;
        var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach(string line in answers.Where(a=>a!=null).SelectMany(a=>a.Split('\n'))){
            var refs=Ref.Matches(line).Cast<Match>().ToArray();
            foreach(var hit in refs){
                string given=hit.Groups["file"].Value.Replace('\\','/');
                int number;bool lined=Int32.TryParse(hit.Groups["line"].Value,out number);
                // 한 줄에 파일이 하나일 때만 식별자를 그 파일의 것으로 봅니다.
                string[] symbols=refs.Length==1?Symbol.Matches(line).Cast<Match>().Select(m=>m.Groups["name"].Value).Distinct().Take(4).ToArray():new string[0];
                string label=given+(lined?":"+number:"");
                if(given.StartsWith("회의요청")||!seen.Add(label+"|"+String.Join(",",symbols)))continue;
                if(result.Count>=MostRefs)return result;
                List<string> same;
                index.TryGetValue(given.Substring(given.LastIndexOf('/')+1),out same);
                var matches=(same??new List<string>()).Where(f=>{
                    string relative=f.Substring(root.Length+1).Replace('\\','/');
                    return relative.Equals(given,StringComparison.OrdinalIgnoreCase)||relative.EndsWith("/"+given,StringComparison.OrdinalIgnoreCase);
                }).ToArray();
                var item=new RoomCitation{Text=label};result.Add(item);
                if(matches.Length==0){
                    bool proposal=Proposed.IsMatch(line);
                    item.State=proposal?"새 파일 제안 또는 부재 언급":"파일 없음";
                    // 결과물은 다른 폴더에 저장될 수 있어, 줄 번호까지 든 인용만 틀린 근거로 셉니다.
                    item.Broken=!proposal&&lined;
                    continue;
                }
                if(matches.Length>1){item.State="같은 이름 "+matches.Length+"개 · 경로 필요";continue;}
                string text;
                try{
                    if(new FileInfo(matches[0]).Length>MostBytes){item.State="파일 있음 · 너무 커서 줄 미확인";continue;}
                    text=File.ReadAllText(matches[0]);
                }catch(IOException){item.State="읽지 못함";continue;}
                catch(UnauthorizedAccessException){item.State="읽지 못함";continue;}
                int total=text.Length==0?0:text.Count(c=>c=='\n')+(text.EndsWith("\n")?0:1);
                if(lined&&(number<1||number>total)){item.State="줄 없음 · 전체 "+total+"줄";item.Broken=true;continue;}
                var missing=symbols.Where(s=>!Regex.IsMatch(text,@"(?<![\w$])"+Regex.Escape(s)+@"(?![\w$])")).ToArray();
                if(missing.Length>0&&!Proposed.IsMatch(line)){item.State="식별자 없음 · "+String.Join(", ",missing);item.Broken=true;continue;}
                item.State=lined?"파일과 줄 있음":"파일 있음";
            }
        }
        return result;
    }
    public static string Report(List<RoomCitation> checks){
        if(checks.Count==0)return "";
        var broken=checks.Where(c=>c.Broken).ToArray();
        return "근거 대조 · "+checks.Count+"건 중 "+checks.Count(c=>c.State.StartsWith("파일과 줄")||c.State=="파일 있음")+"건 존재 확인"+
            (broken.Length==0?"":" · 틀린 근거 "+broken.Length+"건: "+String.Join(" / ",broken.Take(6).Select(c=>c.Text+" ("+c.State+")")));
    }
}
