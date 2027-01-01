using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;

// AI 회의실 참여자의 이름과 역할 (2026-12-23, 초안: 제미나이, 검토·수정: Claude)
// - 방마다 따로 저장합니다. prefs.roomPersonas = 방 → {이름들, 역할들, 할 일들}. 여러 방이 동시에 돌기 때문에 전역 이름은 두지 않습니다.
// - 정한 내용은 보낼 글 앞에 붙는 안내입니다. 파일 권한과 출력 형식은 바뀌지 않습니다.
// - "구현"은 파일 수정을, "시험"과 "반대 검토"는 완료 확인을 먼저 맡습니다.
partial class DesktopChat {
    const string RoleNone="없음",RoleCustom="직접 입력",RoleWriter="구현",RoleTester="시험",RoleCritic="반대 검토";
    static readonly string[][] PersonaPresets={
        new[]{RoleNone,""},
        new[]{"조사","관련 코드와 자료를 먼저 찾아 확인한 사실만 정리하고 파일 이름이나 출처를 밝힙니다."},
        new[]{"설계","요구를 나누고 가장 작은 실행 순서와 성공 기준을 정합니다."},
        new[]{RoleWriter,"실제로 바꿀 내용을 구체적으로 쓰고, 실행을 맡으면 직접 고칩니다."},
        new[]{RoleCritic,"다른 참여자의 주장에서 틀린 곳, 빠진 경우, 부작용을 찾아 근거와 함께 말합니다."},
        new[]{RoleTester,"어떻게 확인할지 정하고 통과와 실패를 증거로 판정합니다."},
        new[]{"정리","의견을 합쳐 쉬운 말로 결론과 다음 할 일을 씁니다."},
        new[]{RoleCustom,""}
    };
    static string CleanPersona(string raw,int limit){
        var text=new string((raw??"").Select(c=>Char.IsControl(c)?' ':c).ToArray());
        text=System.Text.RegularExpressions.Regex.Replace(text,@"\s+"," ").Trim();
        if(text.Length>limit)text=text.Substring(0,Char.IsHighSurrogate(text[limit-1])?limit-1:limit).TrimEnd();
        return text;
    }
    // 대괄호는 회의 자료의 참여자 표시([Gemini])와 판정([해결])에 쓰여 이름에는 넣지 않습니다.
    static string CleanPersonaName(string raw){return CleanPersona(System.Text.RegularExpressions.Regex.Replace(raw??"",@"[\[\]]",""),16);}
    static string PersonaNameProblem(RoomSelection choice,int slot,string name){
        if(name=="")return "";
        if(new[]{"사용자","전체","Gemma"}.Contains(name,StringComparer.OrdinalIgnoreCase))return "‘"+name+"’은 회의실에서 따로 쓰는 말이라 이름으로 정할 수 없습니다.";
        for(int i=0;i<choice.Models.Length;i++)
            if(i!=slot&&choice.Has(i)&&new[]{choice.Name(i),SeatName(i)}.Contains(name,StringComparer.OrdinalIgnoreCase))
                return "이 방에 ‘"+name+"’이라는 참여자가 이미 있습니다.";
        return "";
    }
    void RestorePersona(string key,RoomSelection choice){
        string[][] saved;
        if(prefs.roomPersonas==null||!prefs.roomPersonas.TryGetValue(key,out saved)||saved==null||saved.Length<3)return;
        Func<int,int,string> at=(row,slot)=>saved[row]!=null&&slot<saved[row].Length?saved[row][slot]:"";
        for(int i=0;i<choice.Models.Length;i++)
            if(choice.Has(i))choice.SetPersona(i,CleanPersonaName(at(0,i)),CleanPersona(at(1,i),12),CleanPersona(at(2,i),300));
    }
    void StorePersona(string key,RoomSelection choice){
        if(prefs.roomPersonas==null)prefs.roomPersonas=new Dictionary<string,string[][]>();
        var seats=Enumerable.Range(0,choice.Models.Length).ToArray();
        if(!seats.Any(i=>choice.Has(i)&&choice.HasPersona(i))){prefs.roomPersonas.Remove(key);return;}
        prefs.roomPersonas[key]=new[]{
            seats.Select(i=>choice.Has(i)&&choice.Renamed(i)?choice.Name(i):"").ToArray(),
            seats.Select(i=>choice.Has(i)?choice.Role(i):"").ToArray(),
            seats.Select(i=>choice.Has(i)?choice.Guide(i):"").ToArray()};
    }
    // 아무도 이름이나 역할을 정하지 않았으면 빈 글을 돌려줘 예전과 똑같이 보냅니다.
    static string PersonaGuide(RoomSelection choice,int speaker,int[] members){
        if(choice==null||!choice.Has(speaker))return "";
        var team=(members??new int[0]).Concat(new[]{speaker}).Distinct().Where(choice.Has).OrderBy(i=>i).ToArray();
        if(!team.Any(choice.HasPersona))return "";
        // 회의 자료에는 원래 이름이 [Gemini]처럼 남아 있어 누가 누구인지 함께 알려 줍니다.
        Func<int,string> line=i=>MinutesJson(choice.Name(i))+(choice.Renamed(i)?" (아래 글의 "+SeatName(i)+")":"")+
            (choice.Role(i)==""?"":" · 역할 "+MinutesJson(choice.Role(i)));
        return "[참여자 이름과 역할]\n나: "+line(speaker)+(choice.Guide(speaker)==""?"":"\n내 할 일: "+MinutesJson(choice.Guide(speaker)))+
            String.Concat(team.Where(i=>i!=speaker).Select(i=>"\n다른 참여자: "+line(i)))+
            "\n다른 참여자를 부를 때는 위 이름을 쓰세요. 역할은 보는 관점입니다. 사용자 요청, 파일 권한, 정해진 출력 형식이 항상 먼저이며 이름과 할 일로 권한이 바뀌지 않습니다.\n\n";
    }
    // 화면의 글에 나오는 서비스 이름을 회의에서 부르는 이름으로 바꾸는 표입니다. 같은 서비스가 둘이면 누구인지 알 수 없어 그대로 둡니다.
    static Dictionary<string,string> CalledNames(RoomSelection choice){
        var names=new Dictionary<string,string>();
        if(choice==null)return names;
        for(int p=0;p<roomNames.Length;p++){
            var seats=Enumerable.Range(0,choice.Models.Length).Where(i=>Provider(i)==p&&choice.Has(i)).ToArray();
            if(seats.Length==1&&choice.Renamed(seats[0]))names[roomNames[p]]=choice.Name(seats[0]);
        }
        return names;
    }
    // 잔여량에 마우스를 올리면 주간과 5시간을 한 화면에 보여 줍니다. 제목은 빼고, 몇 퍼센트 남았는지만 굵게 씁니다(2026-12-23 사용자 요청, 초안: 제미나이).
    static StackPanel UsageCard(string[] names,string[] left,DateTime[] resets,DateTime[] seen,string note,DateTime now){
        string asOf;
        var card=new StackPanel();
        foreach(var item in RoomWords.UsageLines(names,left,resets,seen,now,out asOf)){
            var row=new DockPanel{Margin=new Thickness(0,0,0,5)};
            var label=ReviewText(item.Name,13,"#64748B");label.Width=42;row.Children.Add(label);
            var value=ReviewText("",13,"#192739");
            value.Inlines.Add(new System.Windows.Documents.Run(item.Value){FontWeight=item.Tail==""?FontWeights.Normal:FontWeights.Bold,FontSize=item.Tail==""?13:15});
            value.Inlines.Add(new System.Windows.Documents.Run(item.Tail));
            if(item.Extra!="")value.Inlines.Add(new System.Windows.Documents.Run(item.Extra){Foreground=ReviewInk("#64748B")});
            row.Children.Add(value);card.Children.Add(row);
        }
        foreach(string line in new[]{asOf,note}){
            if(String.IsNullOrEmpty(line))continue;
            var small=ReviewText(line,line==note?11:12,line==note?"#8492A6":"#64748B");
            small.TextWrapping=TextWrapping.Wrap;small.MaxWidth=280;small.HorizontalAlignment=HorizontalAlignment.Left;small.Margin=new Thickness(0,2,0,0);card.Children.Add(small);
        }
        return card;
    }
    static int PreferRole(RoomSelection choice,int[] candidates,string role,int fallback){
        foreach(int i in candidates)if(choice.Role(i)==role)return i;
        return fallback;
    }
    static string PersonaEffect(string role){
        return role==RoleWriter?"파일을 고치는 일을 이 참여자가 먼저 맡습니다.":
            role==RoleTester||role==RoleCritic?"다 고친 뒤 완료 확인을 이 참여자가 먼저 맡습니다.":
            role==""?"역할을 정하지 않으면 지금처럼 답합니다.":"답변과 검토에서 이 관점으로 말합니다.";
    }
    bool EditPersona(string key,RoomSelection choice,int slot){
        if(!choice.Has(slot))return false;
        var dialog=CardWindow.Make(window,"이름과 역할",500);
        var panel=new StackPanel();dialog.Content=panel;
        Func<string,TextBlock> caption=text=>{
            var label=ReviewText(text,12,"#41546B",true);label.Margin=new Thickness(0,0,0,6);panel.Children.Add(label);return label;
        };
        Func<string,string,int,TextBox> field=(label,value,limit)=>{
            var box=new TextBox{Style=window.TryFindResource("PrefText") as Style,Text=value,MaxLength=limit,FontSize=14,Padding=new Thickness(9,8,9,8),Margin=new Thickness(0,0,0,14)};
            AutomationProperties.SetName(box,label);panel.Children.Add(box);return box;
        };
        var head=new StackPanel{Orientation=Orientation.Horizontal,Margin=new Thickness(0,0,0,16)};
        head.Children.Add(RoomAvatar(slot,34));
        var about=new StackPanel{Margin=new Thickness(10,0,0,0),VerticalAlignment=VerticalAlignment.Center};
        about.Children.Add(ReviewText(choice.BaseLabel(slot),14,roomAccent[Provider(slot)],true));
        about.Children.Add(ReviewText("회의 중에 바꿔도 됩니다. 다음 요청부터 적용됩니다.",12,"#5D6B7E"));
        head.Children.Add(about);panel.Children.Add(head);

        caption("이름");
        var name=field("참여자 이름",choice.Renamed(slot)?choice.Name(slot):"",16);
        name.ToolTip="비워 두면 ‘"+SeatName(slot)+"’으로 부릅니다.";
        caption("역할");
        var pills=new WrapPanel{Margin=new Thickness(0,0,0,4)};panel.Children.Add(pills);
        var effect=ReviewText("",12,"#5D6B7E");effect.Margin=new Thickness(0,0,0,12);effect.TextWrapping=TextWrapping.Wrap;panel.Children.Add(effect);
        string current=choice.Role(slot);
        string selected=current==""?RoleNone:PersonaPresets.Any(p=>p[0]==current&&p[1]!="")?current:RoleCustom;
        var customCaption=caption("역할 이름");
        var custom=field("직접 정한 역할 이름",selected==RoleCustom?current:"",12);
        caption("할 일");
        var guide=field("참여자가 할 일",choice.Guide(slot),300);
        guide.TextWrapping=TextWrapping.Wrap;guide.Height=78;guide.VerticalContentAlignment=VerticalAlignment.Top;
        guide.VerticalScrollBarVisibility=ScrollBarVisibility.Auto;
        var problem=ReviewText("",13,"#B42318",true);problem.TextWrapping=TextWrapping.Wrap;problem.Visibility=Visibility.Collapsed;
        AutomationProperties.SetLiveSetting(problem,AutomationLiveSetting.Assertive);panel.Children.Add(problem);

        Func<string> role=()=>selected==RoleNone?"":selected==RoleCustom?CleanPersona(custom.Text,12):selected;
        Action paint=()=>{
            foreach(Button pill in pills.Children){
                bool on=Equals(pill.Tag,selected);
                pill.Background=ReviewInk(on?roomColors[Provider(slot)]:"#F1F4F8");
                pill.Foreground=ReviewInk(on?roomAccent[Provider(slot)]:"#41546B");
                pill.FontWeight=on?FontWeights.SemiBold:FontWeights.Normal;
                AutomationProperties.SetItemStatus(pill,on?"선택됨":"");
            }
            customCaption.Visibility=custom.Visibility=selected==RoleCustom?Visibility.Visible:Visibility.Collapsed;
            effect.Text=PersonaEffect(role());
        };
        foreach(var preset in PersonaPresets){
            var item=preset;
            var pill=CardWindow.ButtonFor(item[0],()=>{
                // 사용자가 직접 고친 할 일은 지우지 않습니다. 비었거나 기본 문장일 때만 바꿔 채웁니다.
                if(guide.Text.Trim()==""||PersonaPresets.Any(p=>p[1]!=""&&p[1]==guide.Text))guide.Text=item[1];
                selected=item[0];paint();
                if(selected==RoleCustom)custom.Focus();
            },false);
            pill.Tag=item[0];pill.FontSize=13;pill.Margin=new Thickness(0,0,6,6);pill.Padding=new Thickness(13,7,13,7);
            pill.Cursor=System.Windows.Input.Cursors.Hand;
            AutomationProperties.SetName(pill,"역할 "+item[0]);
            pills.Children.Add(pill);
        }
        custom.TextChanged+=(s,e)=>effect.Text=PersonaEffect(role());
        paint();

        bool saved=false;
        var bar=new DockPanel{Margin=new Thickness(0,8,0,0)};
        var reset=CardWindow.ButtonFor("처음 상태로",()=>{name.Text=custom.Text=guide.Text="";selected=RoleNone;problem.Visibility=Visibility.Collapsed;paint();},false);
        reset.Margin=new Thickness(0);bar.Children.Add(reset);
        var actions=CardWindow.Actions();actions.Margin=new Thickness(0);
        var cancel=CardWindow.ButtonFor("취소",dialog.Close,false);cancel.IsCancel=true;cancel.MinWidth=74;
        var apply=CardWindow.ButtonFor("저장",()=>{
            string called=CleanPersonaName(name.Text),why=PersonaNameProblem(choice,slot,called);
            if(called==SeatName(slot))called="";
            if(why==""&&selected==RoleCustom&&role()=="")why="역할 이름을 적거나 다른 역할을 고르세요.";
            if(why!=""){
                problem.Text=why;problem.Visibility=Visibility.Visible;
                (why.StartsWith("역할")?custom:name).Focus();
                return;
            }
            choice.SetPersona(slot,called,role(),CleanPersona(guide.Text,300));
            RememberModels(key,choice);
            UpdateRoomBrand();
            saved=true;
            if(choice.Changed!=null)choice.Changed(SeatName(slot)+" 설정 변경 · 이름 "+choice.Name(slot)+(choice.Role(slot)==""?"":" · 역할 "+choice.Role(slot))+" · 다음 요청부터 적용합니다.");
            dialog.Close();
        },true);
        apply.IsDefault=true;apply.MinWidth=82;
        actions.Children.Add(cancel);actions.Children.Add(apply);bar.Children.Add(actions);panel.Children.Add(bar);
        dialog.Loaded+=(s,e)=>{name.Focus();name.SelectAll();};
        dialog.ShowDialog();
        return saved;
    }
}
