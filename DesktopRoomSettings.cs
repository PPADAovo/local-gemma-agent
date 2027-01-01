using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;
using Map=System.Collections.Generic.Dictionary<string,object>;

// AI 회의실의 설정을 말로 바꾸고, 끝났을 때 "됐는지 / 하실 일"만 보여 주는 화면 (2026-12-23, 초안: 제미나이, 검토·재구성: Claude)
// 어떤 말을 설정으로 볼지, 긴 원문을 어떤 글로 바꿀지는 DesktopRoomCommands.cs가 정합니다.
partial class DesktopChat {
    // 방 → 바꾸기 전 {모델, 생각 수준}. "원래대로"에 씁니다. 앱을 다시 켜면 비워집니다.
    readonly Dictionary<string,string[][]> roomSettingBefore=new Dictionary<string,string[][]>();
    const string NoList="쓸 수 있는 모델 목록을 받지 못했습니다";

    async Task<Dictionary<string,Map>> RoomModelLists(string mode){
        var lists=new Dictionary<string,Map>();
        if(mode=="browser"){
            string[] names={"Hydrogen Neon Carbon Helium","Haiku Opus Fable Sonnet","Instant Thinking Pro"};
            for(int i=0;i<roomNames.Length;i++)lists[roomNames[i]]=names[i].Split(' ').ToDictionary(x=>x,x=>(object)"low medium high");
            return lists;
        }
        try{
            // 목록은 창 스레드에서 하나씩 채워집니다. 25초가 지나면 그때까지 받은 것만 씁니다.
            bool late=false;
            var reading=ReadRoomModels(mode,entry=>{if(!late&&entry.ContainsKey("models"))lists[ReviewField(entry,"name")]=(Map)entry["models"];});
            await Task.WhenAny(reading,Task.Delay(25000));
            late=true;
            if(reading.IsFaulted)Debug.WriteLine(reading.Exception.GetBaseException().Message);
        }catch(Exception ex){Debug.WriteLine(ex.Message);}
        return lists;
    }
    static string SettingText(RoomSelection choice,int slot){
        bool web=choice.Mode=="browser"&&choice.Profile(slot)==""||choice.Google(slot)!="";
        string model=String.IsNullOrEmpty(choice.Models[slot])?"기본 모델":choice.Models[slot];
        return choice.Name(slot)+" · "+model+(choice.Efforts[slot]==""?"":" · "+(web?"답변 ":"생각 ")+RoomSelection.LevelLabel(choice.Efforts[slot],web));
    }
    // 돌려주는 글은 기록에 남고, RoomCommands.Closing이 화면에 보여 줄 짧은 안내로 바꿉니다.
    async Task<string> ApplyRoomWishes(string key,RoomSelection choice,List<RoomWish> wishes){
        var seats=Enumerable.Range(0,choice.Models.Length).Where(choice.Has).ToArray();
        string[][] old;
        if(wishes[0].Model==RoomCommands.Undo){
            if(!roomSettingBefore.TryGetValue(key,out old))
                return "설정 못 함 · 되돌릴 설정이 없습니다.\n"+RoomCommands.StepLine+" · 처음 설정으로 돌아가려면 “모델 기본값으로”라고 보내 주세요.";
            roomSettingBefore.Remove(key);
            foreach(int i in seats)if(i<old[0].Length&&old[0][i]!=null){choice.Models[i]=old[0][i];choice.Efforts[i]=old[1][i]??"";}
            RememberModels(key,choice,seats);UpdateRoomBrand();
            return RoomCommands.SettingLine+" · 전에 쓰던 설정으로 되돌렸습니다\n"+String.Join("\n",seats.Select(i=>SettingText(choice,i)));
        }
        old=new[]{choice.Models.ToArray(),choice.Efforts.ToArray()};
        var lists=await RoomModelLists(choice.Mode);
        var fallback=new Map();
        try{if(choice.Mode!="browser")fallback=(Map)((Map)json.Deserialize<Map>(File.ReadAllText(Path.Combine(BaseDir,"room-models.json"))))[choice.Mode];}
        catch(Exception ex){Debug.WriteLine(ex.Message);}
        var defaults=new RoomSelection(choice.Mode);
        var why=new List<string>();var changed=new List<int>();var touched=new List<int>();var applied=new List<int>();
        Func<int,RoomWish> wanted=i=>wishes.FirstOrDefault(w=>RoomCommands.For(w,i));
        foreach(int i in seats){
            var wish=wanted(i);
            if(wish==null)continue;
            touched.Add(i);
            Map list=null;object raw;
            if(choice.Google(i)!="")list=GoogleWebModels();
            else if(!lists.TryGetValue(Service(i),out list)&&wish.Model!="max"&&wish.Model!="min"&&fallback.TryGetValue(Service(i),out raw))list=raw as Map;
            list=choice.ModelOptions(i,list,wish);
            string model=choice.Models[i];
            if(wish.Model!=""){
                if(wish.Model=="default")model=i<3?defaults.Models[i]:model;
                else{
                    // 계정에서 실제로 쓸 수 있는지 모르면 짐작으로 가장 큰 모델을 고르지 않습니다. 다음 요청이 통째로 실패합니다.
                    if(list==null){why.Add(choice.Name(i)+" · "+NoList);continue;}
                    // 같은 계정의 두 자리가 같은 모델을 쓰지 않게 합니다. 아직 차례가 안 온 자리는 곧 바뀌므로 세지 않습니다.
                    var used=seats.Where(k=>k!=i&&choice.Key(k)==choice.Key(i)&&(k<i||wanted(k)==null||wanted(k).Model=="")).Select(k=>choice.Models[k]);
                    model=RoomCommands.Pick(list.Keys.Except(used,StringComparer.OrdinalIgnoreCase),id=>RoomSelection.ModelLabel(id).Split(new[]{" · "},StringSplitOptions.None).Last(),wish.Model,wish.Version);
                    if(model==null){why.Add(choice.Name(i)+" · 이 계정에는 "+(wish.Model=="max"||wish.Model=="min"?"고를 수 있는 다른":wish.Model+(wish.Version==""?"":" "+wish.Version))+" 모델이 없습니다");continue;}
                }
            }
            string effort=choice.Efforts[i];
            if(i<3&&wish.Model=="default"&&wish.Effort=="default")effort=defaults.Efforts[i];
            else if(list!=null||wish.Effort=="default"||model==""){
                string target=choice.Mode=="cli"&&i==0&&wish.Model!=""&&wish.Effort==""?"max":wish.Effort;
                effort=RoomCommands.PickEffort(choice.Levels(i,model,list),target,effort);
            }
            else if(wish.Effort!=""){why.Add(choice.Name(i)+" · "+NoList);continue;}
            applied.Add(i);
            if(model==choice.Models[i]&&effort==choice.Efforts[i])continue;
            choice.Models[i]=model;choice.Efforts[i]=effort;changed.Add(i);
        }
        if(touched.Count==0)return "설정 못 함 · 그 AI는 지금 이 방에 없습니다.\n"+RoomCommands.StepLine+" · ‘＋’에서 AI를 추가한 뒤 다시 보내 주세요.";
        if(changed.Count==0&&why.Count>0)return "설정 못 함 · "+String.Join(". ",why.Distinct())+".\n"+RoomCommands.StepLine+" · "+
            (why.Any(x=>x.EndsWith(NoList))?"그 서비스의 로그인 상태를 확인하고 다시 보내 주세요.":"“모델 바꿔줘”라고 보내면 고를 수 있는 모델이 나옵니다.");
        string now=String.Join("\n",touched.Select(i=>SettingText(choice,i)));
        RememberModels(key,choice,applied);UpdateRoomBrand();
        if(changed.Count==0)return RoomCommands.SettingLine+" · 이미 그렇게 되어 있습니다\n"+now;
        roomSettingBefore[key]=old;
        var first=wishes[0];
        bool same=wishes.Count==1;
        string title=same&&first.Model=="max"?"가장 좋은 모델로 바꿨습니다":same&&first.Model=="min"?"가장 빠른 모델로 바꿨습니다":
            same&&first.Model=="default"?"처음 설정으로 되돌렸습니다":same&&first.Model==""?"생각 수준을 바꿨습니다":"모델을 바꿨습니다";
        return RoomCommands.SettingLine+" · "+title+"\n"+now+(why.Count>0?"\n그대로 둔 AI · "+String.Join(", ",why.Distinct()):"")+
            "\n다음에 보내는 말부터 적용됩니다."+(first.Model=="max"||wishes.Any(w=>w.Effort=="max"||w.Effort=="ultra")?" 사용량은 더 빨리 줄어듭니다.":"")+
            "\n되돌리기 “원래대로”"+(same&&first.Model=="max"&&first.Effort==""?" · 더 올리기 “생각 수준도 최대로”":"");
    }
    const string NoChecksGuide="이 폴더에는 등록된 빌드나 시험이 없으니 원인 진단을 되풀이하지 말고, 저장된 파일을 읽어 요청대로 바뀌었는지만 확인하세요. 맞으면 done과 확인한 근거(파일·변경 내용)를 적으세요. 화면으로 직접 보지 못한 것은 실패나 blocked 이유가 아니니 reason에 한 줄로만 남기세요. 틀리거나 빠진 것이 있으면 그것만 고치고, 실행하지 않은 시험을 통과했다고 쓰지 마세요.";
    // 승인 칸에서 받은 폴더와 권한만 대화기록에 남깁니다. 대화기록은 참여자가 고칠 수 없는 보호 폴더라, 여기 적힌 것만 승인으로 믿습니다.
    static object[] RoomGrantNote(Map scope){
        if(scope==null)return new object[0];
        return RoomQuestionList(scope,"folders").OfType<Map>().Where(entry=>ReviewField(entry,"path")!="").Select(entry=>(object)new Map{
            {"path",ReviewField(entry,"path")},{"kind",ReviewField(entry,"kind")},{"permission",ReviewField(entry,"permission")},{"readable",entry.ContainsKey("readable")&&Equals(entry["readable"],true)}}).ToArray();
    }
    // 이 방의 앞선 승인을 모읍니다. 새 방에서는 비어 있어 처음 한 번 묻습니다.
    static object[] RoomGrants(List<Map> rows){
        var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        return rows.Where(row=>ReviewField(row,"role")=="user"&&ReviewField(row,"transport")=="cli").Reverse()
            .SelectMany(row=>RoomQuestionList(row,"folderGrant")).OfType<Map>()
            .Where(entry=>seen.Add(ReviewField(entry,"kind")+"|"+ReviewField(entry,"permission")+"|"+ReviewField(entry,"readable")+"|"+ReviewField(entry,"path")))
            .Cast<object>().ToArray();
    }
    // 이 방에서 마지막으로 일한 폴더입니다(초안: 제미나이). 방금 승인한 폴더를 잊고 "저장 버튼 글씨 크게"에 폴더를 또 고르라고 했습니다(2026-12-23).
    // 그 폴더가 지금 없으면 더 옛 폴더로 넘어가지 않습니다. 드라이브 전체나 사용자 폴더 전체는 너무 넓어 쓰지 않습니다. 승인 칸은 그대로 뜹니다.
    static string LastRoomFolder(List<Map> rows){
        try{
            for(int i=rows.Count-1;i>=0;i--){
                if(ReviewField(rows[i],"role")!="user"||ReviewField(rows[i],"transport")!="cli")continue;
                string raw=ReviewField(rows[i],"leadRoot").Trim();
                if(raw=="")continue;
                if(!Path.IsPathRooted(raw))return "";
                string folder=Path.GetFullPath(raw),bare=folder.TrimEnd('\\','/');
                string home=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile).TrimEnd('\\','/');
                if(Path.GetPathRoot(folder).TrimEnd('\\','/')==bare||String.Equals(bare,home,StringComparison.OrdinalIgnoreCase))return "";
                return Directory.Exists(bare)?bare:"";
            }
        }catch(Exception){}
        return "";
    }
    // 고칠 폴더를 사용자에게 묻지 않고 알아냅니다. 이 앱 이야기면 이 앱 폴더, 아는 폴더 이름이 나오면 그 폴더, 아니면 이 방에서 마지막으로 일한 폴더입니다.
    // "이대로 고쳐줘"처럼 가리키는 말만 있으면 앞서 한 부탁에서 찾습니다. 모르면 ""이고, 그때는 로컬 에이전트가 직접 찾습니다(2026-12-25).
    string FindRoomFolder(string request,List<Map> rows){
        var said=new List<string>{request??""};
        if((request??"").Trim().Length<=60)said.AddRange(rows.Where(r=>ReviewField(r,"role")=="user"&&ReviewField(r,"transport")=="cli").Select(r=>ReviewField(r,"content")).Reverse().Take(4));
        foreach(string text in said){
            if(AsksAboutThisApp(text)||ShowsThisApp(text)||NamesThisApp(text)||RoomCommands.ThisApp(text))return BaseDir;
            string guess=GuessRoomProject(text);
            if(guess!="")return guess;
        }
        return LastRoomFolder(rows);
    }
    // "아니 아직 안되잖아"가 가리키는 앞 부탁과 그 폴더를 찾습니다. 고치는 일이 아니었거나 폴더가 다르면 null(예전처럼 답만 합니다).
    static Tuple<string,string> RetryTarget(List<Map> rows,string root){
        bool saved=false;
        for(int i=rows.Count-1;i>=0;i--){
            var row=rows[i];
            if(ReviewField(row,"transport")!="cli")continue;
            string body=ReviewField(row,"content");
            if(body.Contains("적용 및 대조 완료"))saved=true;
            if(ReviewField(row,"role")!="user"||RoomContinueText(body)||RoomCommands.StillBroken(body)||RoomCommands.Read(body,null,0)!=null)continue;
            string folder=ReviewField(row,"leadRoot");
            if(folder==""||root!=""&&!SameProjectRoot(folder,root)||RoomReadOnly(body))return null;
            return saved||SourceEditRequest(body,"",false)||RoomCommands.Changes(body)||RoomCommands.SetsUp(body)?Tuple.Create(body,folder):null;
        }
        return null;
    }
    string ApplyPersonaOrder(string key,RoomSelection choice,object[] wish){
        int slot=(int)wish[0];string value=(string)wish[2];
        if(!choice.Has(slot))return "설정 못 함 · 그 AI는 지금 이 방에 없습니다.\n"+RoomCommands.StepLine+" · ‘＋’에서 AI를 추가한 뒤 다시 보내 주세요.";
        if((string)wish[1]=="name"){
            string called=CleanPersonaName(value),problem=PersonaNameProblem(choice,slot,called);
            if(problem!="")return "설정 못 함 · "+problem+"\n"+RoomCommands.StepLine+" · 다른 이름으로 다시 보내 주세요.";
            choice.SetPersona(slot,called==SeatName(slot)?"":called,choice.Role(slot),choice.Guide(slot));
            RememberModels(key,choice);UpdateRoomBrand();
            return RoomCommands.SettingLine+" · 이름을 바꿨습니다\n"+SeatName(slot)+" → "+choice.Name(slot);
        }
        // 직접 쓴 할 일은 지우지 않습니다. 비었거나 기본 문장일 때만 새 역할의 문장으로 바꿉니다.
        string guide=choice.Guide(slot);
        if(guide==""||PersonaPresets.Any(p=>p[1]!=""&&p[1]==guide))guide=PersonaPresets.First(p=>p[0]==value)[1];
        choice.SetPersona(slot,choice.Renamed(slot)?choice.Name(slot):"",value,guide);
        RememberModels(key,choice);UpdateRoomBrand();
        return RoomCommands.SettingLine+" · 역할을 바꿨습니다\n"+choice.Name(slot)+" · "+value+"\n"+PersonaEffect(value);
    }

    // 끝났을 때 보여 주는 칸: 됐는지, 한 줄 설명, 하실 일. 긴 원문은 "자세히"를 눌렀을 때만 보입니다.
    Border RoomClosingCard(string[] closing,string raw,params Button[] actions){
        string tone=closing[0]=="ok"?"#11644F":closing[0]=="ask"?"#8A4B08":"#A33030";
        var panel=new StackPanel();
        var title=ReviewText((closing[0]=="ok"?"✓  ":closing[0]=="ask"?"●  ":"✕  ")+closing[1],15,tone,true);
        title.TextWrapping=TextWrapping.Wrap;panel.Children.Add(title);
        if(closing[2]!=""){
            var detail=ReviewText(closing[2],13,"#45596F");
            detail.TextWrapping=TextWrapping.Wrap;detail.LineHeight=20;detail.Margin=new Thickness(0,5,0,0);panel.Children.Add(detail);
        }
        if(closing[3]!=""||closing[0]=="ok"&&actions.Length==0){
            var todo=new TextBlock{FontSize=14,Foreground=ReviewInk("#162331"),TextWrapping=TextWrapping.Wrap,LineHeight=21,Margin=new Thickness(0,8,0,0)};
            todo.Inlines.Add(new System.Windows.Documents.Run("하실 일  "){FontWeight=FontWeights.SemiBold,Foreground=ReviewInk(tone)});
            todo.Inlines.Add(new System.Windows.Documents.Run(closing[3]==""?"없습니다.":closing[3]));
            panel.Children.Add(todo);
        }
        if(actions.Length>0){
            var bar=new WrapPanel{Margin=new Thickness(0,10,0,0)};
            foreach(var action in actions){action.Background=Brushes.White;action.Foreground=ReviewInk("#1E4D87");action.FontWeight=FontWeights.SemiBold;action.Margin=new Thickness(0,0,8,0);bar.Children.Add(action);}
            panel.Children.Add(bar);
        }
        // 화면에 이미 다 나온 내용이면 "자세히"를 두지 않습니다.
        string rest=(raw??"").Trim();
        if(rest.Length>40&&!rest.StartsWith(RoomCommands.SettingLine)&&rest.Contains("\n")){
            var body=ReviewText(rest,12,"#5D6B7E");body.TextWrapping=TextWrapping.Wrap;body.LineHeight=18;
            var more=new Expander{Header="자세히",Foreground=ReviewInk("#5D6B7E"),FontSize=12,Margin=new Thickness(0,8,0,0),Content=body,IsExpanded=false};
            var template=window==null?null:window.TryFindResource("ActivityTemplate") as ControlTemplate;
            if(template!=null)more.Template=template;
            more.Expanded+=(s,e)=>more.Header="접기";more.Collapsed+=(s,e)=>more.Header="자세히";
            panel.Children.Add(more);
        }
        var card=new Border{Tag="roomNotice",Child=panel,MaxWidth=620,MinWidth=300,HorizontalAlignment=HorizontalAlignment.Center,CornerRadius=new CornerRadius(14),
            Background=ReviewInk(closing[0]=="ok"?"#EDF8F3":closing[0]=="ask"?"#FFF6E5":"#FDF1F0"),Padding=new Thickness(18,13,18,13),Margin=new Thickness(0,8,0,12)};
        AutomationProperties.SetName(card,closing[1]+". "+closing[2].Replace('\n',' ')+(closing[3]==""?"":" 하실 일. "+closing[3]));
        AutomationProperties.SetLiveSetting(card,AutomationLiveSetting.Polite);
        return card;
    }
}
