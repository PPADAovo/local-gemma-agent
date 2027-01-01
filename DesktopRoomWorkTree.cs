using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

// 회의실 진행 카드의 "작업 내용 나무"(2026-12-29, Claude). room-detail.mjs가 보낸 항목
// {id, phase, kind, title, detail, output, text, files, failed}을 ChatGPT 앱처럼 종류별로 펼쳐 봅니다.
// 생각·멘트는 바로 보이고, 명령·읽기·고침·찾기·웹·할 일·경고는 항목을 펼치면 명령 본문과 결과가 보입니다.
sealed class RoomWorkTree : StackPanel {
    static readonly string[] Order={"think","say","run","test","read","edit","search","web","todo","warn"};
    static readonly Dictionary<string,string> Names=new Dictionary<string,string>{
        {"think","생각·계획"},{"say","멘트"},{"run","명령"},{"test","시험"},{"read","읽기"},{"edit","고침"},
        {"search","찾기"},{"web","웹"},{"todo","할 일"},{"warn","경고"}};
    const string Ink="#192739",Soft="#64748B",Bad="#AA2D21";
    public static string KindName(string kind){string name;return kind!=null&&Names.TryGetValue(kind,out name)?name:"기록";}

    sealed class Entry {
        public string Id,Kind,Who,Title,Detail,Output,Text,Files;
        public bool Failed;
        public int Repeat=1;
        public Expander View;
        public TextBlock Head; // 생각·멘트의 머리 한 줄
        public TextBox Body;
        public string When="";
    }
    sealed class Group {
        public string Kind;
        public Expander View;
        public StackPanel Items;
        public int Count;
    }
    readonly ControlTemplate template;
    readonly Func<string,Brush> ink;
    readonly Dictionary<string,Group> groups=new Dictionary<string,Group>();
    readonly Dictionary<string,Entry> byId=new Dictionary<string,Entry>();
    Entry last;
    public int Count{get;private set;}
    public bool IsEmpty{get{return Count==0;}}

    public RoomWorkTree(ControlTemplate expanderTemplate,Func<string,Brush> inkOf){
        template=expanderTemplate;
        ink=inkOf??(hex=>new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex)));
    }

    // JavaScriptSerializer가 준 값을 안전하게 글로 바꿉니다. 목록은 쉼표로 잇습니다.
    static string Word(Dictionary<string,object> item,string key){
        object value;
        if(item==null||!item.TryGetValue(key,out value)||value==null)return "";
        if(value is string)return (string)value;
        if(value is bool)return (bool)value?"true":"";
        var list=value as IEnumerable;
        if(list!=null)return String.Join(", ",list.Cast<object>().Where(x=>x!=null).Select(x=>Convert.ToString(x)).Where(x=>x!=""));
        return Convert.ToString(value)??"";
    }
    static bool Flag(Dictionary<string,object> item,string key){
        object value;
        if(item==null||!item.TryGetValue(key,out value)||value==null)return false;
        if(value is bool)return (bool)value;
        string text=Convert.ToString(value);
        return text=="true"||text=="True"||text=="1";
    }

    public void Add(string when,string who,Dictionary<string,object> item){
        if(item==null)return;
        string id=Word(item,"id"),kind=Word(item,"kind");
        Entry known;
        // 시작→끝 알림은 같은 항목에 결과만 보탭니다. 종류가 없는 끝 알림은 짝이 없으면 버립니다.
        if(id!=""&&byId.TryGetValue(id,out known)){Supplement(known,item);return;}
        if(kind==""||!Names.ContainsKey(kind))return;
        var entry=new Entry{Id=id,Kind=kind,Who=who??"",Title=Word(item,"title"),Detail=Word(item,"detail"),Output=Word(item,"output"),Text=Word(item,"text"),Files=Word(item,"files"),Failed=Flag(item,"failed")};
        if(entry.Title==""&&entry.Text!="")entry.Title=entry.Text.Split('\n')[0];
        if(entry.Title=="")entry.Title=KindName(kind);
        // 같은 일이 바로 이어서 되풀이되면 줄을 늘리지 않고 횟수만 적습니다.
        if(last!=null&&last.Kind==kind&&last.Who==entry.Who&&last.Title==entry.Title&&last.Detail==entry.Detail&&(last.View!=null||last.Head!=null)){
            last.Repeat++;
            if(entry.Output!="")last.Output=entry.Output;
            if(entry.Failed)last.Failed=true;
            Refresh(last);
            return;
        }
        entry.When=when??"";
        var group=GroupFor(kind);
        if(kind=="think"||kind=="say"){
            var panel=new StackPanel{Margin=new Thickness(0,3,0,5)};
            TextBlock.SetFontWeight(panel,FontWeights.Normal);
            var head=new TextBlock{Text=when+"  "+entry.Who,FontSize=12,Foreground=ink(Soft),TextWrapping=TextWrapping.Wrap};
            // 최종 답변이 그대로 멘트로 오기도 하므로 화면에는 앞부분만 두고 전체는 풍선 도움말로 둡니다.
            string full=entry.Text!=""?entry.Text:entry.Title;
            var body=new TextBlock{Text=full.Length>600?full.Substring(0,600)+"…":full,FontSize=12.5,Foreground=ink(Ink),TextWrapping=TextWrapping.Wrap,LineHeight=19};
            if(full.Length>600)body.ToolTip=new TextBlock{Text=full,TextWrapping=TextWrapping.Wrap,MaxWidth=520};
            panel.Children.Add(head);panel.Children.Add(body);
            entry.Head=head;
            group.Items.Children.Add(panel);
        }else{
            // 진행 카드의 접기 템플릿은 머리글을 글자로 받습니다. 색은 Expander의 Foreground로 줍니다.
            var view=new Expander{Header=HeadText(entry),FontSize=12.5,FontWeight=FontWeights.Normal,Foreground=ink(entry.Failed?Bad:Ink),Margin=new Thickness(8,1,0,1)};
            if(template!=null)view.Template=template;
            // 항목이 수백 개여도 느리지 않게 본문 칸은 펼칠 때 한 번만 만듭니다.
            view.Expanded+=(sender,args)=>{
                if(entry.Body==null){
                    entry.Body=new TextBox{IsReadOnly=true,BorderThickness=new Thickness(0),Padding=new Thickness(0),Background=Brushes.Transparent,Foreground=ink(Ink),TextWrapping=TextWrapping.Wrap,FontSize=12.5,Margin=new Thickness(14,2,0,6)};
                    view.Content=entry.Body;
                }
                entry.Body.Text=BodyText(entry);
            };
            entry.View=view;
            group.Items.Children.Add(view);
        }
        if(id!="")byId[id]=entry;
        last=entry;
        group.Count++;Count++;
        // 머리글에 개수와 가장 최근 항목의 제목을 보여 접힌 채로도 흐름이 보이게 합니다.
        string recent=entry.Title.Length>48?entry.Title.Substring(0,48)+"…":entry.Title;
        group.View.Header=KindName(kind)+" "+group.Count+"  ·  "+recent;
    }

    void Supplement(Entry entry,Dictionary<string,object> item){
        string output=Word(item,"output"),text=Word(item,"text");
        if(output!="")entry.Output=output;
        if(text!=""&&entry.Text=="")entry.Text=text;
        if(Flag(item,"failed"))entry.Failed=true;
        Refresh(entry);
    }
    // 머리글·색·본문을 지금 값으로 다시 그립니다.
    void Refresh(Entry entry){
        if(entry.View!=null){
            entry.View.Header=HeadText(entry);
            entry.View.Foreground=ink(entry.Failed?Bad:Ink);
        }else if(entry.Head!=null)entry.Head.Text=entry.When+"  "+entry.Who+(entry.Repeat>1?"  ×"+entry.Repeat:"");
        if(entry.Body!=null)entry.Body.Text=BodyText(entry);
    }
    static string HeadText(Entry entry){
        return entry.When+"  "+entry.Who+"  "+entry.Title+(entry.Repeat>1?" ×"+entry.Repeat:"")+(entry.Failed?" · 실패":"");
    }
    static string BodyText(Entry entry){
        var parts=new List<string>();
        if(entry.Detail!="")parts.Add("명령: "+entry.Detail);
        if(entry.Output!="")parts.Add("결과:\n"+entry.Output);
        if(entry.Text!="")parts.Add(entry.Text);
        if(entry.Files!="")parts.Add("파일: "+entry.Files);
        return parts.Count==0?"(자세한 내용 없음)":String.Join("\n\n",parts);
    }
    Group GroupFor(string kind){
        Group group;
        if(groups.TryGetValue(kind,out group))return group;
        var items=new StackPanel{Margin=new Thickness(0,2,0,4)};
        var view=new Expander{Header=KindName(kind),Content=items,FontSize=13,FontWeight=FontWeights.SemiBold,Foreground=ink(Ink),Margin=new Thickness(0,2,0,2)};
        if(template!=null)view.Template=template;
        // 생각 조각이 수십 개씩 쌓이므로 모두 접힌 채로 시작하고, 머리글의 최근 제목으로 흐름을 보여 줍니다.
        view.IsExpanded=false;
        group=new Group{Kind=kind,View=view,Items=items};
        groups[kind]=group;
        // 종류 순서 자리에 끼워 넣습니다.
        int rank=Array.IndexOf(Order,kind),at=0;
        for(int i=0;i<Children.Count;i++){
            var other=groups.Values.FirstOrDefault(g=>g.View==Children[i]);
            if(other!=null&&Array.IndexOf(Order,other.Kind)<rank)at=i+1;
        }
        Children.Insert(Math.Min(at,Children.Count),view);
        return group;
    }
    public string Summary(){
        return String.Join(" · ",Order.Where(k=>groups.ContainsKey(k)&&groups[k].Count>0).Select(k=>KindName(k)+" "+groups[k].Count));
    }
}
