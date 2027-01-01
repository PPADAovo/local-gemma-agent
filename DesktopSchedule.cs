using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using Map = System.Collections.Generic.Dictionary<string,object>;

// 입력창 바로 위에 붙는 예약 카드(인터랙션 칸). GPT의 예약 카드처럼 이 채팅에 걸린 예약의
// 다음 실행 시각·남은 시간·상태(대기/실행 중/실패/완료)를 보여 주고, 지금 실행·취소·결과 보기를 누를 수 있습니다.
partial class DesktopChat {
    System.Windows.Threading.DispatcherTimer scheduleTimer;
    bool scheduleExpanded;

    void InitScheduleBar(){
        // 남은 시간 숫자를 갱신하고, 예약 실행(1분 점검)이 파일에 적은 상태를 따라갑니다. 파일만 읽으므로 가볍습니다.
        scheduleTimer=new System.Windows.Threading.DispatcherTimer{Interval=TimeSpan.FromSeconds(15)};
        scheduleTimer.Tick+=(s,e)=>{if(closed){scheduleTimer.Stop();return;}DrawScheduleBar();if(scheduleRailRedraw!=null)scheduleRailRedraw();};
        scheduleTimer.Start();
        DrawScheduleBar();
        ScheduleStartup();
    }

    List<Map> ReadSchedules(){
        var file=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"기억","예약작업.json");
        for(int attempt=0;attempt<3;attempt++){
            try{
                if(!File.Exists(file))return new List<Map>();
                var text=File.ReadAllText(file).TrimStart('﻿');
                var rows=json.DeserializeObject(text) as object[];
                return rows==null?new List<Map>():rows.OfType<Map>().ToList();
            }catch(IOException){System.Threading.Thread.Sleep(40);}
            catch(Exception){return new List<Map>();}
        }
        return new List<Map>();
    }

    static string Str(Map m,string key){object v;return m!=null&&m.TryGetValue(key,out v)&&v!=null?Convert.ToString(v):"";}
    static DateTime? Time(string iso){DateTime t;return DateTime.TryParse(iso,System.Globalization.CultureInfo.InvariantCulture,System.Globalization.DateTimeStyles.AdjustToUniversal|System.Globalization.DateTimeStyles.AssumeUniversal,out t)?(DateTime?)t:null;}
    static string Left(TimeSpan span){
        if(span.TotalSeconds<60)return "1분 안";
        if(span.TotalMinutes<60)return (int)Math.Ceiling(span.TotalMinutes)+"분 남음";
        return (int)span.TotalHours+"시간 "+span.Minutes+"분 남음";
    }
    static string Short(string text,int n){text=(text??"").Replace("\r"," ").Replace("\n"," ").Replace("#","").Replace("*","").Trim();return text.Length>n?text.Substring(0,n)+"…":text;}

    // 카드 한 장의 상태: 아이콘, 문구, 색, 누를 수 있는 버튼
    sealed class ScheduleView{public string Icon,Line,Kind;public Map Task;public DateTime Sort;}

    ScheduleView ViewOf(Map t,DateTime now){
        var sched=t.ContainsKey("schedule")?t["schedule"] as Map:null;
        string type=Str(sched,"type");
        bool enabled=Str(t,"enabled")=="True";
        string result=Str(t,"lastResult");
        var lastRun=Time(Str(t,"lastRun"));
        var view=new ScheduleView{Task=t,Sort=lastRun??now};
        if(result=="실행 중"){
            var since=lastRun.HasValue?now-lastRun.Value:TimeSpan.Zero;
            // 앱이 실행 도중 꺼졌다 켜지면 "실행 중"이 남을 수 있습니다. 오래되면 응답 없음으로 보여 줍니다.
            if(since.TotalMinutes>20 && !ticking){view.Icon="⚠";view.Kind="fail";view.Line="응답 없음 · "+(int)since.TotalMinutes+"분째 끝나지 않음";}
            else{view.Icon="▶";view.Kind="run";view.Line="실행 중 · "+(since.TotalMinutes<1?"방금 시작":(int)since.TotalMinutes+"분째");}
            return view;
        }
        if(enabled && Str(t,"paused")=="True"){view.Icon="⏸";view.Kind="wait";view.Line="일시 정지됨 · 예약 화면에서 다시 시작";return view;}
        if(enabled){
            if(Str(t,"runNowAt").Length>0){view.Icon="⏱";view.Kind="wait";view.Line="곧 실행 · 1분 안에 시작";view.Sort=now;return view;}
            if(type=="once"){
                var at=Time(Str(sched,"at"));
                if(!at.HasValue)return null;
                view.Sort=at.Value;
                var local=at.Value.ToLocalTime();
                if(at.Value>now){view.Icon="⏱";view.Kind="wait";view.Line=local.ToString("HH:mm")+" 실행 · "+Left(at.Value-now);}
                else if((now-at.Value).TotalMinutes<3){view.Icon="⏱";view.Kind="wait";view.Line=local.ToString("HH:mm")+" 실행 · 곧 시작";}
                else{view.Icon="⚠";view.Kind="late";view.Line=local.ToString("HH:mm")+" 예약이 아직 실행되지 않음"+(busy?" · 다른 작업이 끝나면 실행":"");}
                return view;
            }
            string when=type=="every"?Str(sched,"minutes")+"분마다":type=="daily"?String.Format("매일 {0:00}:{1:00}",Convert.ToInt32(sched["h"]),Convert.ToInt32(sched["min"])):type=="weekly"?String.Format("매주 {0}요일 {1:00}:{2:00}","일월화수목금토"[Convert.ToInt32(sched["dow"])],Convert.ToInt32(sched["h"]),Convert.ToInt32(sched["min"])):"반복";
            view.Icon="⏱";view.Kind="wait";view.Line=when+" 반복";view.Sort=now;
            return view;
        }
        // 끝난 예약은 10분 동안만 결과를 보여 줍니다.
        if(!lastRun.HasValue || (now-lastRun.Value).TotalMinutes>10)return null;
        if(result.StartsWith("실패")){view.Icon="⚠";view.Kind="fail";view.Line="실패 · "+Short(result.Substring(2).TrimStart(':',' '),40);}
        else{view.Icon="✓";view.Kind="done";view.Line="완료 · "+lastRun.Value.ToLocalTime().ToString("HH:mm");}
        return view;
    }

    void DrawScheduleBar(){
        if(closed)return;
        if(!window.Dispatcher.CheckAccess()){OnUi(DrawScheduleBar);return;}
        var bar=Find<StackPanel>("ScheduleBar");
        if(bar==null)return;
        bar.Children.Clear();
        var now=DateTime.UtcNow;
        var tasks=ReadSchedules().Where(t=>Str(t,"chatId")==id).ToList();
        var views=tasks.Select(t=>ViewOf(t,now)).Where(v=>v!=null).ToList();
        // 같은 이름의 반복 사슬은 가장 최근 것 하나만(지난 회차 완료 카드가 새 예약 카드를 가리지 않게)
        var live=views.Where(v=>v.Kind!="done"&&v.Kind!="fail").ToList();
        views=views.Where(v=>!((v.Kind=="done"||v.Kind=="fail")&&live.Any(l=>Str(l.Task,"name")==Str(v.Task,"name")))).ToList();
        var order=new Dictionary<string,int>{{"run",0},{"late",1},{"fail",2},{"wait",3},{"done",4}};
        views=views.OrderBy(v=>order[v.Kind]).ThenBy(v=>v.Sort).ToList();
        if(views.Count==0){bar.Visibility=Visibility.Collapsed;return;}
        bar.Visibility=Visibility.Visible;
        int shown=scheduleExpanded?views.Count:1;
        foreach(var v in views.Take(shown))bar.Children.Add(ScheduleCard(v));
        if(views.Count>1){
            var more=new Button{Content=scheduleExpanded?"접기":"예약 "+(views.Count-1)+"건 더 보기",FontSize=12,Foreground=Brushes.DimGray,Background=Brushes.Transparent,BorderThickness=new Thickness(0),Padding=new Thickness(6,2,6,2),HorizontalAlignment=HorizontalAlignment.Left,Margin=new Thickness(6,0,0,2),Cursor=System.Windows.Input.Cursors.Hand};
            more.Click+=(s,e)=>{scheduleExpanded=!scheduleExpanded;DrawScheduleBar();};
            bar.Children.Add(more);
        }
    }

    Border ScheduleCard(ScheduleView v){
        var t=v.Task;string taskId=Str(t,"id"),name=Str(t,"name");
        Color tone=v.Kind=="fail"||v.Kind=="late"?Color.FromRgb(196,72,48):v.Kind=="run"?Color.FromRgb(50,134,232):v.Kind=="done"?Color.FromRgb(46,139,87):Color.FromRgb(96,100,104);
        var row=new DockPanel{LastChildFill=true};
        var buttons=new StackPanel{Orientation=Orientation.Horizontal,VerticalAlignment=VerticalAlignment.Center};
        DockPanel.SetDock(buttons,Dock.Right);
        Func<string,string,Button> action=(label,tip)=>{var b=new Button{Content=label,ToolTip=tip,FontSize=12,Padding=new Thickness(8,3,8,3),Margin=new Thickness(4,0,0,0),Background=new SolidColorBrush(Color.FromRgb(244,245,245)),BorderThickness=new Thickness(0),Cursor=System.Windows.Input.Cursors.Hand};System.Windows.Automation.AutomationProperties.SetName(b,label+" · "+name);return b;};
        if(v.Kind!="run"){
            var run=action(v.Kind=="fail"||v.Kind=="done"?"다시 실행":"지금 실행","이 예약을 기다리지 않고 바로 실행");
            run.Click+=async(s,e)=>{await ScheduleOp("runNow",taskId);};
            buttons.Children.Add(run);
        }
        var view=action("결과","예약 내용과 마지막 결과 보기");
        view.Click+=(s,e)=>CardNotice.Show(window,"할 일\n"+Str(t,"prompt")+(Str(t,"lastResult").Length>0?"\n\n마지막 결과\n"+Str(t,"lastResult"):""),name);
        buttons.Children.Add(view);
        if(v.Kind=="wait"||v.Kind=="late"){
            var cancel=action("취소","이 예약 삭제");
            cancel.Click+=async(s,e)=>{if(CardNotice.Show(window,"'"+name+"' 예약을 취소할까요?","예약 취소",MessageBoxButton.YesNo,MessageBoxImage.Question,MessageBoxResult.No)==MessageBoxResult.Yes)await ScheduleOp("remove",taskId);};
            buttons.Children.Add(cancel);
        }
        row.Children.Add(buttons);
        var text=new StackPanel{VerticalAlignment=VerticalAlignment.Center};
        var head=new TextBlock{FontSize=13,TextTrimming=TextTrimming.CharacterEllipsis};
        head.Inlines.Add(new System.Windows.Documents.Run(v.Icon+"  "){Foreground=new SolidColorBrush(tone)});
        head.Inlines.Add(new System.Windows.Documents.Run(Short(name,40)){FontWeight=FontWeights.SemiBold,Foreground=new SolidColorBrush(Color.FromRgb(32,34,36))});
        text.Children.Add(head);
        text.Children.Add(new TextBlock{Text=v.Line,FontSize=12,Foreground=new SolidColorBrush(tone),Margin=new Thickness(22,1,0,0),TextTrimming=TextTrimming.CharacterEllipsis});
        row.Children.Add(text);
        return new Border{Child=row,Padding=new Thickness(12,7,8,7),Margin=new Thickness(0,0,0,6),CornerRadius=new CornerRadius(14),Background=Brushes.White,BorderBrush=new SolidColorBrush(v.Kind=="fail"||v.Kind=="late"?Color.FromRgb(236,190,178):Color.FromRgb(226,229,232)),BorderThickness=new Thickness(1),ToolTip=Short(Str(t,"prompt"),200)};
    }

    async Task ScheduleOp(string op,string taskId){
        try{
            await Rpc("schedule",json.Serialize(new{op,id=taskId}),id);
            OnUi(DrawScheduleBar);
            // 지금 실행은 1분 점검을 기다리지 않고 바로 점검을 돌립니다.
            if(op=="runNow")await RunScheduleTick();
        }catch(Exception x){OnUi(()=>{status.Text=x.Message;DrawScheduleBar();});}
    }
    // ── 예약 페이지(2026-12-09, ChatGPT "예약" 화면처럼) ─────────────────────────────
    // 왼쪽: 새 작업 / 활성 / 일시 정지됨 / 완료 목록. 줄마다 "⋯" 메뉴로 지금 실행·수정·일시 정지·삭제.
    // 오른쪽: "작업 예약하기" 안내와 예시 카드. 한 채팅 = 한 예약 줄(회차가 바뀌어도 줄이 늘지 않음).
    Action scheduleRailRedraw;
    static bool scheduleStartupDone;
    void ScheduleStartup(){
        if(scheduleStartupDone)return;scheduleStartupDone=true;
        // 앱 시작 때 한 번: 앱이 꺼지며 "실행 중"으로 굳은 예약을 풀고, 예전에 회차마다 쌓인 예약 줄을 정리합니다.
        // 2026-12-10 앱 오류(03:59:50) 수정: 앱 시작 중(화면 준비 전)에 부르면 Rpc를 기다린 뒤 이어지는 코드가 화면 스레드가 아닌 곳에서 돌아
        // 상태 글자(status)·예약 카드를 건드리다 "다른 스레드가 이 개체를 소유하고 있어" 오류가 났습니다. 화면이 준비된 뒤(ApplicationIdle)에 부릅니다.
        window.Dispatcher.BeginInvoke(new Action(()=>{var ignored=ScheduleCall(new{op="startup"});}),System.Windows.Threading.DispatcherPriority.ApplicationIdle);
    }
    // 화면을 바꾸는 일은 항상 화면 스레드에서 합니다(어느 스레드에서 이어져도 안전하게).
    void OnUi(Action action){
        if(closed || window==null)return;
        var d=window.Dispatcher;
        if(d.HasShutdownStarted || d.HasShutdownFinished)return;
        try{if(d.CheckAccess()){if(!closed)action();}else d.Invoke(new Action(()=>{if(!closed)action();}));}
        catch(OperationCanceledException){}
        catch(Exception x){try{CrashLog("예약 화면",x);}catch{}}
    }
    async Task<bool> ScheduleCall(object payload){
        try{await Rpc("schedule",json.Serialize(payload),id);OnUi(()=>{DrawScheduleBar();if(scheduleRailRedraw!=null)scheduleRailRedraw();});return true;}
        catch(Exception x){OnUi(()=>{status.Text=x.Message;DrawScheduleBar();if(scheduleRailRedraw!=null)scheduleRailRedraw();});return false;}
    }
    static string Clock(DateTime t){return (t.Hour<12?"오전 ":"오후 ")+(t.Hour%12==0?12:t.Hour%12)+":"+t.Minute.ToString("00");}
    static string Day(DateTime t){
        var today=DateTime.Now.Date;
        string d=t.Date==today?"오늘":t.Date==today.AddDays(1)?"내일":t.Date==today.AddDays(-1)?"어제":t.Month+"월 "+t.Day+"일";
        return d+" "+(t.Minute==0?(t.Hour<12?"오전 ":"오후 ")+(t.Hour%12==0?12:t.Hour%12)+"시":Clock(t));
    }
    // 반복 규칙을 사람 말로: "매일 오전 9:00에", "매주 월요일 오전 9:00에", "30분마다"
    static string RuleText(Map sched){
        string type=Str(sched,"type");
        Func<DateTime> at=()=>DateTime.Today.AddHours(Convert.ToInt32(sched["h"])).AddMinutes(Convert.ToInt32(sched["min"]));
        if(type=="daily")return "매일 "+Clock(at())+"에";
        if(type=="weekly")return "매주 "+"일월화수목금토"[Convert.ToInt32(sched["dow"])]+"요일 "+Clock(at())+"에";
        if(type=="every"){int m=Convert.ToInt32(sched["minutes"]);return m%60==0?(m/60)+"시간마다":m+"분마다";}
        return "한 번";
    }
    // 수정 창에 넣어 줄 시간 문구(그대로 저장하면 같은 시간이 됨)
    static string RuleInput(Map sched){
        string type=Str(sched,"type");
        Func<string> hm=()=>Convert.ToInt32(sched["h"]).ToString("00")+":"+Convert.ToInt32(sched["min"]).ToString("00");
        if(type=="daily")return "매일 "+hm();
        if(type=="weekly")return "매주 "+"일월화수목금토"[Convert.ToInt32(sched["dow"])]+" "+hm();
        if(type=="every")return Str(sched,"minutes")+"분마다";
        var at=Time(Str(sched,"at"));return at.HasValue?at.Value.ToLocalTime().ToString("yyyy-MM-dd HH:mm"):"";
    }
    static DateTime? NextRun(Map t){
        var sched=t.ContainsKey("schedule")?t["schedule"] as Map:null;string type=Str(sched,"type");var now=DateTime.Now;
        try{
            if(type=="once"){var at=Time(Str(sched,"at"));return at.HasValue?(DateTime?)at.Value.ToLocalTime():null;}
            if(type=="daily"){var d=DateTime.Today.AddHours(Convert.ToInt32(sched["h"])).AddMinutes(Convert.ToInt32(sched["min"]));return d>now?d:d.AddDays(1);}
            if(type=="weekly"){var d=DateTime.Today.AddHours(Convert.ToInt32(sched["h"])).AddMinutes(Convert.ToInt32(sched["min"]));int dow=Convert.ToInt32(sched["dow"]);d=d.AddDays((dow-(int)d.DayOfWeek+7)%7);return d>now?d:d.AddDays(7);}
            if(type=="every"){var last=Time(Str(t,"lastRun"));var n=(last.HasValue?last.Value.ToLocalTime():now).AddMinutes(Convert.ToInt32(sched["minutes"]));return n>now?n:now;}
        }catch{}
        return null;
    }
    // 줄의 상태: run(실행 중) / active(대기) / paused / done
    static string StateOf(Map t){
        var sched=t.ContainsKey("schedule")?t["schedule"] as Map:null;
        if(Str(t,"lastResult")=="실행 중")return "run";
        bool enabled=Str(t,"enabled")=="True";
        if(Str(t,"paused")=="True")return "paused";
        if(enabled)return "active";
        return Str(sched,"type")=="once"?"done":"paused";
    }
    string SubtitleOf(Map t,string state){
        var sched=t.ContainsKey("schedule")?t["schedule"] as Map:null;string type=Str(sched,"type");
        string runs=Str(t,"runs").Length>0&&Str(t,"runs")!="0"?" · "+Str(t,"runs")+"회 진행":"";
        var last=Time(Str(t,"lastRun"));
        if(state=="run"){var since=last.HasValue?DateTime.UtcNow-last.Value:TimeSpan.Zero;return "실행 중 · "+(since.TotalMinutes<1?"방금 시작":(int)since.TotalMinutes+"분째")+runs;}
        if(state=="paused")return "일시 정지됨 · "+(type=="once"?RuleInput(sched):RuleText(sched));
        if(state=="done"){
            string r=Str(t,"lastResult");string head=r.StartsWith("실패")?"실패":r.StartsWith("중지")||r.Contains("중단")?"중지됨":"완료";
            return head+(last.HasValue?" · "+Day(last.Value.ToLocalTime()):"")+runs;
        }
        if(Str(t,"runNowAt").Length>0)return "곧 실행 · 1분 안에 시작"+runs;
        var next=NextRun(t);
        if(type=="once"){
            if(!next.HasValue)return "한 번"+runs;
            if(next.Value<DateTime.Now.AddMinutes(-3))return "예약 시간 지남 · "+Day(next.Value)+runs;
            return Day(next.Value)+" · 한 번"+runs;
        }
        if(type=="every")return (next.HasValue?"다음 "+Clock(next.Value)+" · ":"")+RuleText(sched)+runs;
        return (next.HasValue?Day(next.Value)+" · ":"")+RuleText(sched)+runs;
    }
    void SchedulePage(){
        var root=new Grid();
        root.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(238)});
        root.ColumnDefinitions.Add(new ColumnDefinition());
        // 왼쪽 목록
        var dock=new DockPanel{Margin=new Thickness(8)};
        var listBorder=new Border{Child=dock,Background=new SolidColorBrush(Color.FromRgb(248,250,252)),BorderBrush=Tone(225),BorderThickness=new Thickness(0,0,1,0)};
        root.Children.Add(listBorder);
        var head=new DockPanel();DockPanel.SetDock(head,Dock.Top);dock.Children.Add(head);
        var search=PaneButton("⌕","예약 검색",()=>{});search.Content=RailGlyph("M11.3,11.3 L15,15 M12.5,7 A5.5,5.5 0 1 1 1.5,7 A5.5,5.5 0 1 1 12.5,7",Tone(90),null,14);search.VerticalAlignment=VerticalAlignment.Center;DockPanel.SetDock(search,Dock.Right);head.Children.Add(search);
        var filters=PaneButton("≡","보여 줄 예약 고르기",()=>{});filters.Content=RailGlyph("M1,3 H15 M4,8 H12 M6.5,13 H9.5",Tone(90),null,15);filters.VerticalAlignment=VerticalAlignment.Center;DockPanel.SetDock(filters,Dock.Right);head.Children.Add(filters);
        var title=RailLabel("예약",17);title.FontWeight=FontWeights.SemiBold;head.Children.Add(title);
        var query=new TextBox{Visibility=Visibility.Collapsed,Margin=new Thickness(5),ToolTip="예약 검색"};DockPanel.SetDock(query,Dock.Top);dock.Children.Add(query);
        var rows=new StackPanel();dock.Children.Add(new ScrollViewer{Content=rows,VerticalScrollBarVisibility=ScrollBarVisibility.Auto});
        string filter="";bool showPaused=false,activeOpen=true,moreDone=false;
        var gray=new SolidColorBrush(Color.FromRgb(133,137,142));
        Action draw=null;
        draw=()=>{
            rows.Children.Clear();
            var all=ReadSchedules();
            string q=query.Text.Trim();
            Func<Map,bool> match=t=>q.Length==0||(Str(t,"name")+" "+Str(t,"prompt")).IndexOf(q,StringComparison.CurrentCultureIgnoreCase)>=0;
            var newTask=RailButton("＋   새 작업",()=>ComposeRail("예약 작업을 추가해줘. 시간과 할 일은 "));rows.Children.Add(newTask);
            Action<string,bool,Action> section=(text,open,toggle)=>{
                var b=RailButton(text,toggle);b.Content=ChevronLabel(text,open,gray,0);b.Margin=new Thickness(0,14,0,2);
                b.Background=Brushes.Transparent;b.BorderThickness=new Thickness(0);rows.Children.Add(b);
            };
            Action<string> label=text=>{var l=RailLabel(text);l.Foreground=gray;l.Margin=new Thickness(8,18,8,6);rows.Children.Add(l);};
            var active=all.Where(t=>{var s=StateOf(t);return (s=="run"||s=="active")&&match(t);}).OrderBy(t=>StateOf(t)=="run"?0:1).ThenBy(t=>NextRun(t)??DateTime.MaxValue).ToList();
            var paused=all.Where(t=>StateOf(t)=="paused"&&match(t)).ToList();
            var done=all.Where(t=>StateOf(t)=="done"&&match(t)).OrderByDescending(t=>Str(t,"lastRun")).ToList();
            if(filter==""||filter=="활성"){
                section("활성",activeOpen,()=>{activeOpen=!activeOpen;draw();});
                if(activeOpen){foreach(var t in active)rows.Children.Add(ScheduleRow(t,StateOf(t),draw));
                    if(active.Count==0){var none=RailLabel("예약된 작업이 없습니다.",12);none.Foreground=gray;rows.Children.Add(none);}}
            }
            if((filter==""||filter=="일시 정지됨")&&(paused.Count>0||filter!="")){
                section("일시 정지됨",showPaused||filter!="",()=>{showPaused=!showPaused;draw();});
                if(showPaused||filter!="")foreach(var t in paused)rows.Children.Add(ScheduleRow(t,"paused",draw));
            }
            if((filter==""||filter=="완료")&&done.Count>0){
                label("완료");
                foreach(var t in done.Take(moreDone?int.MaxValue:15))rows.Children.Add(ScheduleRow(t,"done",draw));
                if(!moreDone&&done.Count>15){var more=RailButton("더 보기 ("+(done.Count-15)+")",()=>{moreDone=true;draw();});more.Foreground=gray;rows.Children.Add(more);}
            }
        };
        filters.Click+=(s,e)=>{var menu=new ContextMenu();foreach(var t in new[]{"전체","활성","일시 정지됨","완료"}){var name=t;var m=new MenuItem{Header=name,IsCheckable=true,IsChecked=(filter==""?"전체":filter)==name};m.Click+=(a,b)=>{filter=name=="전체"?"":name;draw();};menu.Items.Add(m);}menu.PlacementTarget=filters;menu.IsOpen=true;};
        search.Click+=(s,e)=>{query.Visibility=query.IsVisible?Visibility.Collapsed:Visibility.Visible;if(query.IsVisible)query.Focus();else query.Clear();};
        query.TextChanged+=(s,e)=>draw();
        // 오른쪽 안내와 예시 카드
        var right=new StackPanel{HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center,MaxWidth=760,Margin=new Thickness(24)};
        Grid.SetColumn(right,1);
        right.Children.Add(new TextBlock{Text="🗓",FontSize=34,HorizontalAlignment=HorizontalAlignment.Center,Foreground=new SolidColorBrush(Color.FromRgb(90,94,98))});
        right.Children.Add(new TextBlock{Text="작업 예약하기",FontSize=18,FontWeight=FontWeights.SemiBold,HorizontalAlignment=HorizontalAlignment.Center,Margin=new Thickness(0,10,0,4)});
        right.Children.Add(new TextBlock{Text="되풀이되는 일을 정한 시간에 대신 합니다. 이 앱이 켜져 있을 때만 실행됩니다.",Foreground=gray,HorizontalAlignment=HorizontalAlignment.Center,Margin=new Thickness(0,0,0,26)});
        var cards=new System.Windows.Controls.Primitives.UniformGrid{Columns=2};right.Children.Add(cards);
        var samples=new[]{
            new[]{"📅","우리 대학 학사일정 변경 알림","새 일정이 올라오거나 바뀌면 알려 드립니다","매일 오전 9시에 우리 대학 학사일정을 확인하고 새로 생기거나 바뀐 일정이 있으면 알려줘"},
            new[]{"🎓","K-MOOC 강의 자동 넘기기","강의가 끝나면 다음 강의로 넘겨 계속 재생합니다","K-MOOC 강의가 끝날 때마다 다음 강의로 넘겨서 계속 재생해줘"},
            new[]{"💊","약 먹기 알람","매일 정한 시간에 알람을 울립니다","매일 오전 9시에 약 먹기 알람 울려줘"},
            new[]{"🏷","가격 알림","매일 확인해 가격이 내려가면 알려 드립니다","매일 오전 10시에 관심 상품 가격을 확인하고 내려가면 알려줘. 상품은 "},
            new[]{"📰","아침 뉴스 요약","매일 아침 관심 분야 뉴스를 요약합니다","매일 오전 8시에 IT·AI 뉴스 5개를 요약해줘"},
            new[]{"🎉","주말 계획 세우기","매주 목요일에 주말에 할 만한 것을 추천합니다","매주 목요일 오후 7시에 이번 주말에 우리 동네 근처에서 할 만한 것을 추천해줘"}};
        foreach(var sample in samples){
            var sm=sample;
            var body=new DockPanel();
            var icon=new TextBlock{Text=sm[0],FontSize=18,Margin=new Thickness(0,1,12,0),VerticalAlignment=VerticalAlignment.Top};DockPanel.SetDock(icon,Dock.Left);body.Children.Add(icon);
            var text=new StackPanel();text.Children.Add(new TextBlock{Text=sm[1],FontSize=14,FontWeight=FontWeights.SemiBold,TextTrimming=TextTrimming.CharacterEllipsis});
            text.Children.Add(new TextBlock{Text=sm[2],FontSize=12.5,Foreground=gray,TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,5,0,0)});body.Children.Add(text);
            var card=new Border{Child=body,Padding=new Thickness(18,16,18,16),Margin=new Thickness(8),CornerRadius=new CornerRadius(16),Background=Brushes.White,
                BorderBrush=new SolidColorBrush(Color.FromRgb(234,235,237)),BorderThickness=new Thickness(1),MinHeight=96,Cursor=System.Windows.Input.Cursors.Hand};
            card.MouseEnter+=(a,b)=>card.Background=new SolidColorBrush(Color.FromRgb(248,248,249));
            card.MouseLeave+=(a,b)=>card.Background=Brushes.White;
            card.MouseLeftButtonUp+=(a,b)=>ComposeRail(sm[3]);
            cards.Children.Add(card);
        }
        root.Children.Add(right);
        scheduleRailRedraw=()=>OnUi(()=>{if(railName=="예약")draw();});
        MountRail("예약",root,true);draw();
    }
    // 예약 한 줄: 제목 + 회색 설명, 마우스를 올리면 "⋯" 메뉴. 누르면 그 예약의 채팅을 엽니다.
    Border ScheduleRow(Map t,string state,Action redraw){
        string taskId=Str(t,"id"),name=Str(t,"name"),chat=Str(t,"chatId");
        var grid=new Grid();grid.ColumnDefinitions.Add(new ColumnDefinition());grid.ColumnDefinitions.Add(new ColumnDefinition{Width=GridLength.Auto});
        var text=new StackPanel{VerticalAlignment=VerticalAlignment.Center};
        var titleLine=new TextBlock{Text=name,FontSize=14,TextTrimming=TextTrimming.CharacterEllipsis,Foreground=new SolidColorBrush(Color.FromRgb(32,34,36))};
        if(state=="run")titleLine.Inlines.InsertBefore(titleLine.Inlines.FirstInline,new System.Windows.Documents.Run("▶ "){Foreground=new SolidColorBrush(Color.FromRgb(50,134,232))});
        text.Children.Add(titleLine);
        string sub=SubtitleOf(t,state);
        var subLine=new TextBlock{Text=sub,FontSize=12,Margin=new Thickness(0,2,0,0),TextTrimming=TextTrimming.CharacterEllipsis,
            Foreground=sub.StartsWith("실패")||sub.StartsWith("예약 시간 지남")?new SolidColorBrush(Color.FromRgb(196,72,48)):state=="run"?new SolidColorBrush(Color.FromRgb(50,134,232)):new SolidColorBrush(Color.FromRgb(133,137,142))};
        text.Children.Add(subLine);grid.Children.Add(text);
        var side=new StackPanel{Orientation=Orientation.Horizontal,VerticalAlignment=VerticalAlignment.Center};Grid.SetColumn(side,1);grid.Children.Add(side);
        var chatRow=chat.Length>0?history.FirstOrDefault(r=>Str(r,"id")==chat):null;
        if(chatRow!=null&&Str(chatRow,"unread")=="True")side.Children.Add(new System.Windows.Shapes.Ellipse{Width=7,Height=7,Fill=new SolidColorBrush(Color.FromRgb(32,34,36)),Margin=new Thickness(6,0,6,0),ToolTip="새 결과"});
        var more=new Button{Content="⋯",Padding=new Thickness(6,0,6,2),Background=Brushes.Transparent,BorderThickness=new Thickness(0),Opacity=0,ToolTip="예약 옵션",Cursor=System.Windows.Input.Cursors.Hand};
        System.Windows.Automation.AutomationProperties.SetName(more,"예약 옵션 · "+name);side.Children.Add(more);
        var row=new Border{Child=grid,Padding=new Thickness(8,7,4,7),Margin=new Thickness(0,1,0,1),CornerRadius=new CornerRadius(8),Background=Brushes.Transparent,ToolTip=Short(Str(t,"prompt"),200),Cursor=System.Windows.Input.Cursors.Hand};
        row.MouseEnter+=(s,e)=>{row.Background=new SolidColorBrush(Color.FromRgb(240,241,242));more.Opacity=1;};
        row.MouseLeave+=(s,e)=>{row.Background=Brushes.Transparent;if(!more.IsKeyboardFocused)more.Opacity=0;};
        more.GotKeyboardFocus+=(s,e)=>more.Opacity=1;
        Action openChat=async()=>{
            if(chatRow!=null){CloseRailPage();await Open(chat);}
            else CardNotice.Show(window,"할 일\n"+Str(t,"prompt")+(Str(t,"lastResult").Length>0?"\n\n마지막 결과\n"+Str(t,"lastResult"):""),name);
        };
        row.MouseLeftButtonUp+=(s,e)=>{if(e.OriginalSource is DependencyObject && IsInside(more,(DependencyObject)e.OriginalSource))return;openChat();};
        more.Click+=(s,e)=>{
            var menu=new ContextMenu();
            Action<string,Action> add=(header,act)=>{var m=new MenuItem{Header=header};m.Click+=(a,b)=>act();menu.Items.Add(m);};
            if(state=="run"){
                add("지금 멈추기",()=>{if(scheduledWorker!=null)StopScheduled();else{var ignored=ScheduleCall(new{op="stopped"});}});
            }else{
                add(state=="done"?"다시 실행":"지금 실행",async()=>{if(await ScheduleCall(new{op="runNow",id=taskId}))await RunScheduleTick();});
            }
            add("수정…",()=>EditSchedule(t));
            if(state=="active"||state=="run")add("일시 정지",()=>{var ignored=ScheduleCall(new{op="pause",id=taskId});});
            if(state=="paused")add("다시 시작",()=>{var ignored=ScheduleCall(new{op="resume",id=taskId});});
            add(chatRow!=null?"채팅 열기":"내용·결과 보기",()=>openChat());
            menu.Items.Add(new Separator());
            add("삭제",()=>{if(CardNotice.Show(window,"'"+name+"' 예약을 삭제할까요? 채팅 기록은 그대로 남습니다.","예약 삭제",MessageBoxButton.YesNo)==MessageBoxResult.Yes){var ignored=ScheduleCall(new{op="remove",id=taskId});}});
            menu.PlacementTarget=more;menu.IsOpen=true;
        };
        return row;
    }
    static bool IsInside(DependencyObject parent,DependencyObject node){
        while(node!=null){if(node==parent)return true;node=node is Visual||node is System.Windows.Media.Media3D.Visual3D?VisualTreeHelper.GetParent(node):LogicalTreeHelper.GetParent(node);}
        return false;
    }
    // 예약 수정 창: 이름·시간·할 일
    void EditSchedule(Map t){
        var sched=t.ContainsKey("schedule")?t["schedule"] as Map:null;
        var w=CardWindow.Make(window,"예약 수정",480);var p=new StackPanel();w.Content=p;
        Func<string,string,bool,TextBox> field=(label,value,multi)=>{
            p.Children.Add(new TextBlock{Text=label,Foreground=new SolidColorBrush(Color.FromRgb(110,114,118)),Margin=new Thickness(0,8,0,4)});
            var box=new TextBox{Text=value,Padding=new Thickness(6),AcceptsReturn=multi,TextWrapping=multi?TextWrapping.Wrap:TextWrapping.NoWrap,MinHeight=multi?90:0,MaxHeight=multi?200:double.PositiveInfinity,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
            p.Children.Add(box);return box;
        };
        var nameBox=field("이름",Str(t,"name"),false);
        var whenBox=field("시간 (예: 매일 9:00 · 매주 월 9:00 · 30분마다 · 15:30 · 2026-12-10 15:00)",RuleInput(sched),false);
        var promptBox=field("할 일",Str(t,"prompt"),true);
        var error=new TextBlock{Foreground=new SolidColorBrush(Color.FromRgb(196,72,48)),TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,8,0,0)};p.Children.Add(error);
        var bar=CardWindow.Actions();p.Children.Add(bar);
        var cancel=CardWindow.ButtonFor("취소",w.Close,false);cancel.IsCancel=true;bar.Children.Add(cancel);
        string original=RuleInput(sched);
        var save=CardWindow.ButtonFor("저장",async()=>{
            error.Text="";
            try{
                string when=whenBox.Text.Trim()==original?"":whenBox.Text.Trim();
                await Rpc("schedule",json.Serialize(new{op="update",id=Str(t,"id"),name=nameBox.Text.Trim(),prompt=promptBox.Text.Trim(),when}),id);
                OnUi(()=>{w.Close();DrawScheduleBar();if(scheduleRailRedraw!=null)scheduleRailRedraw();});
            }catch(Exception x){OnUi(()=>{error.Text=x.Message;});}
        },true);
        save.IsDefault=false;bar.Children.Add(save);
        w.Loaded+=(s,e)=>{nameBox.Focus();nameBox.SelectAll();};
        w.ShowDialog();
    }

}
