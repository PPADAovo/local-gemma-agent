using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Text.RegularExpressions;
using System.Windows.Automation;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using Microsoft.Win32;
using Map = System.Collections.Generic.Dictionary<string,object>;

partial class DesktopChat {
    readonly Window window;
    readonly TextBox input, search;
    readonly ListBox chats;
    readonly StackPanel messages;
    readonly TextBlock status, welcome;
    readonly Button send, attach, newChat;
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength=16777216 };
    List<Map> history=new List<Map>();
    List<Map> searchResults;
    string appliedSearch="";
    string id=Guid.NewGuid().ToString(), attachment="";
    bool busy, updating, loading=true, stopping;
    Process worker;
    bool closed;
    readonly HashSet<Process> ownedProcesses=new HashSet<Process>();
    System.Windows.Threading.DispatcherTimer maintenanceTimer;
    bool compact;
    Rect normal;
    WindowState previousState;
    bool previousSidebar;
    readonly Dictionary<string,ComposerDraft> drafts=new Dictionary<string,ComposerDraft>();
    int view;
    int searchVersion;
    readonly List<string> trail=new List<string>();
    int trailIndex=-1;
    readonly HashSet<string> pins=new HashSet<string>();
    readonly string pinPath=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"고정된채팅.json");
    string lastChanges="";
    string submittedImage="";
    string submittedAttachment="";
    const string imagePrefix="\n\n첨부 이미지\n";
    T Find<T>(string name) where T:class {return (T)window.FindName(name);}
    DesktopChat(bool startBlank=false,string requestedChat=null){
        using(var stream=typeof(DesktopChat).Assembly.GetManifestResourceStream("Desktop.xaml"))window=(Window)XamlReader.Load(stream);
        input=Find<TextBox>("Input");search=Find<TextBox>("Search");chats=Find<ListBox>("Chats");
        Find<Button>("RunningChat").Click+=async(s,e)=>{
            
            if(Elsewhere)await Open(runChat);
            else if(busy&&runChat==id)FollowMessage(true);
        };
        messages=Find<StackPanel>("Messages");status=Find<TextBlock>("Status");welcome=Find<TextBlock>("Welcome");
        send=Find<Button>("Send");attach=Find<Button>("Attach");newChat=Find<Button>("NewChat");
        try{if(File.Exists(pinPath))foreach(string pin in json.Deserialize<string[]>(File.ReadAllText(pinPath)))pins.Add(pin);}
        catch(Exception e){status.Text="고정 목록을 읽지 못했습니다. "+e.Message;}
        LoadPreferences();ImportPausedQueues();BindWindowPlacement();ApplyFont();BindControls();Side(prefs.sidebarOpen);UpdateModelChip();UpdateProjectChip();EnableFileDrop();window.ContentRendered+=async(sender,args)=>{RefreshPlans();await RefreshModelStatus();};BindFind();BindChatKeys();BindMotion();BindTurnRail();
        newChat.Click+=(s,e)=>New();search.TextChanged+=async(s,e)=>{try{await Refresh(true);}catch(Exception x){status.Text=x.Message;}};
        chats.SelectionChanged+=async(s,e)=>{if(!updating && chats.SelectedItem is ListBoxItem)await Open((string)((ListBoxItem)chats.SelectedItem).Tag);};
        input.TextChanged+=(s,e)=>{Find<TextBlock>("Placeholder").Visibility=input.Text.Length==0?Visibility.Visible:Visibility.Hidden;SyncControls();};
        BindSlash();BindComposer();
        input.PreviewKeyDown+=async(s,e)=>{
            if(e.Key!=Key.Enter)return;
            string route=ComposerEnterRoute((busy&&!CanSendAlongside)||parallelChat==id,prefs.ctrlEnterSend,composingText,Keyboard.Modifiers,e.IsRepeat);
            if(route=="newline")return;
            e.Handled=true;
            if(route=="ignore")return;
            if(route=="steer"){
                if(parallelChat==id)SendParallelNow();
                else if(Elsewhere)Enqueue();
                else SendNowFromInput();
            }else if(route=="queue")Enqueue();
            else if(String.IsNullOrWhiteSpace(input.Text)&&attachedFiles.Count==0&&attachment.Length==0&&queue.Count>0)SendQueued(0);
            else await Send();
        };
        window.PreviewKeyDown+=async(s,e)=>{if(imageEditorOpen)return;
            if(e.Key==Key.C && Keyboard.Modifiers==(ModifierKeys.Control|ModifierKeys.Shift)){
                e.Handled=true;
                if(!e.IsRepeat && Find<Button>("CopyChat").IsEnabled)await CopyEntireChat(id);
                return;
            }
 // 사진 편집 중에는 메인 단축키를 쉬어요.
            if(e.Key==Key.Space && Keyboard.Modifiers==(ModifierKeys.Control|ModifierKeys.Shift)){ToggleCompact();e.Handled=true;}
            if(Keyboard.Modifiers==ModifierKeys.Control && e.Key==Key.N){New();e.Handled=true;return;}if(Keyboard.Modifiers==ModifierKeys.Control && !busy){if(e.Key==Key.OemComma){ShowPreferences();e.Handled=true;}if(e.Key==Key.K){ShowSearch();e.Handled=true;}}};
        send.Click+=async(s,e)=>{if(parallelChat==id){if(parallelWorker!=null)await DesktopIntegrity.KillTree(parallelWorker);return;}if(CanSendAlongside){await Send();return;}if(Elsewhere){Enqueue();return;}if(busy){Stop();return;}if(queue.Count>0&&String.IsNullOrWhiteSpace(input.Text)&&attachment.Length==0&&attachedFiles.Count==0){SendQueued(0);return;}await Send();};
        attach.Click+=(s,e)=>{AddMenu();};
        selectFile=()=>{try{var d=new CardPicker{Filter="지원하는 파일|*.png;*.jpg;*.jpeg;*.txt;*.md;*.js;*.json;*.csv;*.py;*.html;*.css;*.ts"};if(d.ShowDialog(window)==true){if(Regex.IsMatch(d.FileName,@"\.(png|jpe?g)$",RegexOptions.IgnoreCase)){if(new FileInfo(d.FileName).Length>8000000)throw new Exception("8MB 이하 이미지를 선택하세요.");attachment=imagePrefix+d.FileName;}else{if(new FileInfo(d.FileName).Length>24000)throw new Exception("더 작은 파일을 선택하세요.");attachment="\n\n첨부 파일 "+Path.GetFileName(d.FileName)+"\n"+File.ReadAllText(d.FileName);}status.Text="";SyncControls();}}catch(Exception x){status.Text=x.Message;}};
        On("RemoveAttachment",()=>{attachment="";SyncControls();input.Focus();});
        SyncControls();
        window.Loaded+=async(s,e)=>{try{var lastView=startBlank||requestedChat!=null?null:ReadLastView(true);await Refresh(false,true);var requested=requestedChat??Environment.GetCommandLineArgs().Skip(1).FirstOrDefault();var first=history.FirstOrDefault(r=>requested==null?!Convert.ToBoolean(r["archived"]):(string)r["id"]==requested);if(requested==null&&lastView!=null)first=history.FirstOrDefault(r=>(string)r["id"]==LastViewed(lastView))??first;if((!startBlank||requestedChat!=null) && first!=null){archiveView=Convert.ToBoolean(first["archived"]);await Open((string)first["id"]);}loading=false;RestoreTyped(lastView);input.Focus();}catch(Exception x){status.Text=x.Message;}finally{loading=false;SyncControls();}};
        // 처음 설치해 대화가 하나도 없고 첫 설정을 아직 안 했으면, 채팅으로 첫 설정 안내(/첫설정)를 시작합니다.
        window.Loaded+=(s2,e2)=>window.Dispatcher.BeginInvoke(new Action(async()=>{try{
            for(int i=0;i<50 && loading;i++)await Task.Delay(200); // 대화 목록을 다 불러온 뒤에 판단
            if(loading||busy||history.Count>0||File.Exists(Path.Combine(DataDir(),"setup-done.json")))return;
            await Task.Delay(600);input.Text="/첫설정";await Send();}catch{}}));
        // 2026-12-10: 자가 수정이 화면 코드를 고친 뒤 앱을 스스로 껐다 켰으면, 그 채팅을 열고 남긴 이어하기 메시지("계속 …")를 자동으로 보냅니다.
        window.Loaded+=(s3,e3)=>window.Dispatcher.BeginInvoke(new Action(async()=>{try{
            var resume=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"작업로그","자가수정","재시작후-이어하기.json");
            if(!File.Exists(resume))return;
            var data=json.DeserializeObject(File.ReadAllText(resume,Encoding.UTF8)) as Dictionary<string,object>;File.Delete(resume);
            if(data==null)return;
            string chat=data.ContainsKey("chat")?Convert.ToString(data["chat"]):"",text=data.ContainsKey("text")?Convert.ToString(data["text"]):"";
            DateTime made;if(!DateTime.TryParse(data.ContainsKey("created")?Convert.ToString(data["created"]):"",out made)||DateTime.Now-made.ToLocalTime()>TimeSpan.FromMinutes(30))return;
            for(int i=0;i<50 && loading;i++)await Task.Delay(200);
            if(chat.Length==0||text.Trim().Length==0||busy)return;
            await Open(chat);
            for(int i=0;i<50 && loading;i++)await Task.Delay(200);
            if(busy||!String.IsNullOrWhiteSpace(input.Text))return;
            status.Text="자가 수정으로 화면 코드를 고쳐 앱을 다시 켰어요. 이어서 진행합니다.";
            input.Text=text;await Send();
        }catch(Exception x){CrashLog("재시작 후 이어하기",x);}}),System.Windows.Threading.DispatcherPriority.ApplicationIdle);
        if(!startBlank&&requestedChat==null){BindSelfTest();BindReturn();}
        BindCourseLifetime(!startBlank&&requestedChat==null);
        window.Closed+=async(s,e)=>{if(worker!=null&&!stopping)StopLog("창 닫음");closed=true;view++;if(maintenanceTimer!=null)maintenanceTimer.Stop();StopReading();CancelVoice();await Task.WhenAll(ownedProcesses.ToArray().Select(process=>DesktopIntegrity.KillTree(process)));};
    }
    System.Windows.Forms.NotifyIcon courseTray;
    bool exitRequested,courseHidden;
    bool CourseRunning{get{return busy&&!stopping&&Regex.IsMatch(lastRunText??"", @"^K-MOOC 모니터링 순차 재생 https://lms\.kmooc\.kr/course/view\.php\?id=\d+ \d+주차 \d+차시부터 이어보기 1배속$");}}
    void RestoreCourseWindow(){
        if(closed)return;
        courseHidden=false;
        if(!window.IsVisible)window.Show();
        if(window.WindowState==WindowState.Minimized)window.WindowState=WindowState.Normal;
        window.Activate();
        if(courseTray!=null)courseTray.Visible=false;
    }
    void HideCourseWindow(){
        if(courseTray==null){
            courseTray=new System.Windows.Forms.NotifyIcon{Icon=System.Drawing.Icon.ExtractAssociatedIcon(System.Reflection.Assembly.GetExecutingAssembly().Location)??System.Drawing.SystemIcons.Application,Text="PPADA 에이전트 · 백그라운드 작업"};
            var menu=new System.Windows.Forms.ContextMenuStrip();
            menu.Items.Add("PPADA 에이전트 열기",null,(s,e)=>RestoreCourseWindow());
            menu.Items.Add("작업 중지 후 완전 종료",null,async(s,e)=>{
                if(exitRequested)return;
                exitRequested=true;
                if(worker!=null)await DesktopIntegrity.KillTree(worker);
                Application.Current.Shutdown();
            });
            courseTray.ContextMenuStrip=menu;
            courseTray.MouseClick+=(s,e)=>{if(e.Button==System.Windows.Forms.MouseButtons.Left)RestoreCourseWindow();};
            courseTray.BalloonTipClicked+=(s,e)=>RestoreCourseWindow();
        }
        courseTray.Visible=true;courseHidden=true;
        // Keep the Window and its native child HWND alive. Hide never disposes the host.
        window.Hide();
        courseTray.ShowBalloonTip(3500,"PPADA 에이전트",activeRooms.Count>0?"회의실 작업과 사용량 대기를 계속합니다. 클릭하면 다시 열립니다.":"강의 재생을 계속합니다. 다시 열려면 이 아이콘을 클릭하세요.",System.Windows.Forms.ToolTipIcon.Info);
    }
    void BindCourseLifetime(bool primary){
        SessionEndingCancelEventHandler ending=(s,e)=>{exitRequested=true;};
        Application.Current.SessionEnding+=ending;
        window.Closing+=(s,e)=>{
            if(exitRequested||(!CourseRunning&&activeRooms.Count==0)||closed||CanCloseForRoomUpdate())return;
            e.Cancel=true;
            try{HideCourseWindow();}catch(Exception err){RestoreCourseWindow();status.Text="트레이 전환 실패 · "+err.Message;}
        };
        window.Closed+=(s,e)=>{
            Application.Current.SessionEnding-=ending;
            if(courseTray!=null){courseTray.Visible=false;courseTray.ContextMenuStrip.Dispose();courseTray.Dispose();courseTray=null;}
        };
        if(!primary)return;
        window.ContentRendered+=(sender,args)=>RestoreRoomWaits();
        if(DesktopLauncher.restore!=null){
            var wake=System.Threading.ThreadPool.RegisterWaitForSingleObject(DesktopLauncher.restore,(o,t)=>{
                if(!closed)window.Dispatcher.BeginInvoke(new Action(RestoreCourseWindow));
            },null,-1,false);
            window.Closed+=(s,e)=>wake.Unregister(null);
        }
        window.ContentRendered+=OfferCourseResume;
    }
    string courseCardOwner;
    void SyncCourseCard(){
        var card=Find<Border>("CourseCard");
        if(card!=null)card.Visibility=courseCardOwner!=null&&id==courseCardOwner&&!loading&&!busy&&parallelChat==null?Visibility.Visible:Visibility.Collapsed;
    }
    async void OfferCourseResume(object sender,EventArgs args){
        window.ContentRendered-=OfferCourseResume;
        try{
            string file=Path.Combine(DataDir(),"course-resume.json");
            if(!File.Exists(file))return;
            var data=json.Deserialize<Map>(File.ReadAllText(file));
            if(Equals(data["complete"],true))return;
            string course=Convert.ToString(data["course"]),week=Convert.ToString(data["week"]),unit=Convert.ToString(data["unit"]);
            if(!new[]{course,week,unit}.All(v=>Regex.IsMatch(v,@"^[0-9]{1,10}$")))return;
            for(int i=0;i<60&&loading;i++)await Task.Delay(200);
            if(closed||busy||loading)return;
            int w=Convert.ToInt32(week);
            string detail="마지막 확인 "+Convert.ToInt32(data["position"])+"초";
            if(course=="21396"&&!new[]{1,4,9,13}.Contains(w)){
                int next=new[]{1,4,9,13}.FirstOrDefault(x=>x>w);
                if(next==0)return;
                week=next.ToString();unit="1";detail="다음 배정 강의";
            }
            string marker=Path.Combine(DataDir(),"course-resume-hidden.txt");
            string point=course+"/"+week+"/"+unit+"/"+Convert.ToString(data["position"]);
            if(File.Exists(marker)&&File.ReadAllText(marker)==point)return;
            var candidates=history.Where(x=>InChatList(x)&&!Convert.ToBoolean(x["archived"])).Select(x=>Convert.ToString(x["id"])).ToArray();
            string owner=null;
            var card=Find<Border>("CourseCard");
            var row=new DockPanel{LastChildFill=true};
            card.Child=row;
            var dismiss=PaneButton("×","이어보기 숨기기",()=>{
                courseCardOwner=null;SyncCourseCard();
                try{File.WriteAllText(marker,point);}catch(Exception ex){CrashLog("이어보기 숨김 저장",ex);}
            });
            DockPanel.SetDock(dismiss,Dock.Right);row.Children.Add(dismiss);
            var resume=new Button{Content="이어보기",Padding=new Thickness(13,6,13,6),Background=Brushes.White,Foreground=Brushes.RoyalBlue,FontWeight=FontWeights.SemiBold};
            DockPanel.SetDock(resume,Dock.Right);row.Children.Add(resume);
            row.Children.Add(new TextBlock{Text="K-MOOC  ·  "+week+"주차 "+unit+"차시  ·  "+detail,VerticalAlignment=VerticalAlignment.Center,TextWrapping=TextWrapping.Wrap});
            owner=await Task.Run(()=>CourseThread(Path.Combine(BaseDir,"대화기록"),course,null,candidates));
            if(closed||owner==null)return;
            courseCardOwner=owner;
            SyncCourseCard();
            resume.Click+=async(s,e)=>{
                if(busy||loading||closed){status.Text="현재 작업이 끝나면 이어볼 수 있습니다.";return;}
                resume.IsEnabled=false;
                try{
                    if(closed||id!=owner||parallelChat!=null||courseCardOwner!=owner)return;
                    var latest=json.Deserialize<Map>(File.ReadAllText(file));
                    if(Equals(latest["complete"],true)||new[]{"course","week","unit","position"}.Any(k=>!Equals(data[k],latest[k]))){
                        courseCardOwner=null;SyncCourseCard();OfferCourseResume(window,EventArgs.Empty);return;
                    }
                    courseCardOwner=null;SyncCourseCard();
                    await Send(false,"K-MOOC 모니터링 순차 재생 https://lms.kmooc.kr/course/view.php?id="+course+" "+week+"주차 "+unit+"차시부터 이어보기 1배속");
                }catch(Exception error){status.Text="이어보기 실패 · "+error.Message;CrashLog("강의 채팅 연결",error);}
                finally{resume.IsEnabled=true;}
            };
        }catch(Exception ex){CrashLog("강의 이어보기",ex);}
    }
    static string CourseThread(string directory,string course,string current,string[] candidates){
        var parser=new System.Web.Script.Serialization.JavaScriptSerializer{MaxJsonLength=Int32.MaxValue};
        var url=new Regex(@"https://lms\.kmooc\.kr/course/view\.php\?id="+Regex.Escape(course)+@"(?![0-9])");
        string best=null;int score=0;
        foreach(string candidate in candidates){
            Guid key;if(!Guid.TryParse(candidate,out key))continue;
            string file=Path.Combine(directory,key.ToString()+".json");
            if(!File.Exists(file)||File.Exists(Path.Combine(directory,"replays",key.ToString()+".origin")))continue;
            try{
                string raw=File.ReadAllText(file);
                if(!raw.Contains(course))continue;
                foreach(var row in parser.Deserialize<Map[]>(raw)){
                    object role,content;
                    if(row==null||!row.TryGetValue("role",out role)||!Equals(role,"user")||!row.TryGetValue("content",out content))continue;
                    string text=Convert.ToString(content).Trim();
                    if(!url.IsMatch(text))continue;
                    int rank=(text.StartsWith("K-MOOC 모니터링 순차 재생 ")?1:3)+(candidate==current?1:0);
                    if(rank>score){score=rank;best=candidate;}
                }
            }catch(IOException){}catch(ArgumentException){}catch(InvalidOperationException){}catch(UnauthorizedAccessException){}
        }
        return best;
    }
    static Rect FitWindowBounds(Rect desired,Rect area){
        double width=Math.Min(desired.Width,area.Width),height=Math.Min(desired.Height,area.Height);
        return new Rect(Math.Max(area.Left,Math.Min(desired.Left,area.Right-width)),Math.Max(area.Top,Math.Min(desired.Top,area.Bottom-height)),width,height);
    }
    void BindWindowPlacement(){
        string file=Path.Combine(DataDir(),"window-placement.json");
        bool ready=false;
        var timer=new System.Windows.Threading.DispatcherTimer{Interval=TimeSpan.FromMilliseconds(400)};
        Action save=()=>{if(!ready||compact||window.WindowState==WindowState.Minimized)return;try{
            var bounds=window.WindowState==WindowState.Normal?new Rect(window.Left,window.Top,window.ActualWidth,window.ActualHeight):window.RestoreBounds;
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            var temp=file+"."+Guid.NewGuid().ToString("N")+".tmp";
            File.WriteAllText(temp,json.Serialize(new[]{bounds.Left,bounds.Top,bounds.Width,bounds.Height,window.WindowState==WindowState.Maximized?1.0:0.0}));
            if(File.Exists(file))File.Replace(temp,file,null);else File.Move(temp,file);
        }catch(Exception e){CrashLog("창 위치 저장",e);}};
        window.SourceInitialized+=(sender,args)=>{
            var area=SystemParameters.WorkArea;
            var desired=new Rect(area.Left+area.Width*.05,area.Top+area.Height*.05,Math.Min(1280,area.Width*.9),Math.Min(900,area.Height*.9));
            bool maximized=false;
            try{if(File.Exists(file)){var values=json.Deserialize<double[]>(File.ReadAllText(file));if(values.Length==5&&values.All(v=>!Double.IsNaN(v)&&!Double.IsInfinity(v))&&values[2]>=300&&values[3]>=200){desired=new Rect(values[0],values[1],values[2],values[3]);maximized=values[4]==1;}}}catch(Exception e){CrashLog("창 위치 읽기",e);}
            var bounds=FitWindowBounds(desired,area);
            window.MinWidth=Math.Min(690,area.Width);window.MinHeight=Math.Min(470,area.Height);
            window.WindowStartupLocation=WindowStartupLocation.Manual;
            window.Left=bounds.Left;window.Top=bounds.Top;window.Width=bounds.Width;window.Height=bounds.Height;
            if(maximized)window.WindowState=WindowState.Maximized;
            ready=true;
        };
        timer.Tick+=(sender,args)=>{timer.Stop();save();};
        EventHandler changed=(sender,args)=>{if(!ready||compact)return;timer.Stop();timer.Start();};
        window.LocationChanged+=changed;window.StateChanged+=changed;window.SizeChanged+=(sender,args)=>changed(sender,args);
        window.Closing+=(sender,args)=>{timer.Stop();save();HideControlNotice(true);};
    }
    // ── 한 화면에서 채팅 바꾸기(2026-12-11) ─────────────────────────────────────
    // 답변 중에 다른 채팅(또는 새 채팅)을 열어도 새 창을 띄우지 않습니다. 작업은 그대로 돌고, 이 화면의 대화 칸만 그 채팅으로 바뀝니다.
    // 작업 중인 채팅의 화면 조각(진행 표시 포함)은 runStash에 그대로 들고 있다가, 그 채팅으로 돌아오면 다시 붙입니다.
    string runChat;                 // 지금 작업 중인 채팅(없으면 null)
    List<UIElement> runStash;       // 작업 중인 채팅을 떠나 있는 동안 그 채팅의 화면 조각
    string runTitle;Visibility runWelcome=Visibility.Collapsed;
    Func<string,string,string,Task<object>> testRpc; // 자가 시험용: 실제 에이전트 대신 응답(평소에는 null)
    string parallelChat,parallelRequest;
    Process parallelWorker;
    bool CanSendAlongside{get{return Elsewhere&&CanDispatchOther;}}
    bool Elsewhere{get{return busy&&runChat!=null&&runChat!=id;}}
    void StashRun(){
        if(runStash!=null||runChat==null||id!=runChat)return;
        runStash=messages.Children.Cast<UIElement>().ToList();runTitle=Find<TextBlock>("ThreadTitle").Text;runWelcome=welcome.Visibility;
        messages.Children.Clear();
    }
    void RestoreRun(){
        Find<Grid>("ChatSkeleton").Visibility=Visibility.Collapsed;
        ClearEdited();KeepDraft();view++;id=runChat;SwitchBrowserChat();ShowUsage();Record(id);RestoreDraft();
        messages.Children.Clear();
        if(runStash!=null){foreach(var part in runStash)messages.Children.Add(part);runStash=null;}
        welcome.Visibility=runWelcome;Find<TextBlock>("ThreadTitle").Text=runTitle??"새 채팅";Find<Button>("ChangeChip").Visibility=Visibility.Collapsed;
        loading=false;status.Text="";SyncControls();Filter();DrawScheduleBar();FollowMessage(true);
    }
    // 진행 중인 작업 칸 바로 아래에 끼워 넣기/빼기: 그 채팅을 떠나 있으면 들고 있는 조각 쪽에서 합니다(보고 있는 다른 채팅에 섞이지 않게).
    void RunInsertAfterLog(UIElement part){
        if(runStash!=null){int stashed=runStash.IndexOf(activeLog);runStash.Insert(stashed<0?runStash.Count:stashed+1,part);return;}
        int at=messages.Children.IndexOf(activeLog);messages.Children.Insert(at<0?messages.Children.Count:at+1,part);
    }
    void RunRemove(UIElement part){
        if(part==null)return;
        if(runStash!=null)runStash.Remove(part);
        messages.Children.Remove(part);
    }
    // 2026-12-11: 작업이 왜 멈췄는지(중지 버튼·Esc·창 닫기) 작업로그\중지기록.log에 남깁니다. 원인 모를 중단을 나중에 확인하려는 것입니다.
    
    string stopWhy="중지 버튼";
    void StopLog(string why,string where=null){
        try{string dir=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"작업로그");Directory.CreateDirectory(dir);File.AppendAllText(Path.Combine(dir,"중지기록.log"),DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")+" "+why+" · "+(where??"채팅 "+(runChat??id))+"\r\n",new UTF8Encoding(false));}catch{}}
    async void Stop(){if(worker==null||stopping)return;var process=worker;stopping=true;StopLog(stopWhy);stopWhy="중지 버튼";SyncControls();try{await DesktopIntegrity.KillTree(process);if(!closed&&!process.HasExited){stopping=false;status.Text="작업 중지를 확인하지 못했습니다.";SyncControls();}}catch(InvalidOperationException){}}
    void SyncControls(){
        SyncAskLayout();
        SyncCourseCard();
        var shortcut=Find<Button>("RunningChat");
        Find<TextBlock>("RunningPhase").Text=busy&&ReservationWaiting?"예약 대기":"작업 중";
        shortcut.Visibility=busy&&runChat!=null?Visibility.Visible:Visibility.Collapsed;
        if(busy&&runChat!=null){
            var row=history.FirstOrDefault(r=>Equals(r["id"],runChat));
            string title=(row==null?runTitle:Convert.ToString(row["title"]))??"";
            title=title.Replace("\r"," ").Replace("\n"," ").Trim();
            string request=(lastRunText??"").Replace("\r"," ").Replace("\n"," ").Trim();
            if(request.Length>90)request=request.Substring(0,Char.IsHighSurrogate(request[89])?89:90)+"…";
            bool named=title.Length>0&&title!="새 채팅"&&title!="대화"&&title!="대화 불러오는 중…";
            string caption=named?title:(request.Length>0?request:"새 채팅");
            Find<TextBlock>("RunningChatTitle").Text=caption;
            var detail=Find<TextBlock>("RunningChatRequest");
            bool showRequest=named&&request.Length>0&&request!=caption;
            detail.Text=showRequest?request:"";
            detail.Visibility=showRequest?Visibility.Visible:Visibility.Collapsed;
            shortcut.ToolTip="진행 화면 열기 · "+caption+(showRequest?"\n"+request:"");
            AutomationProperties.SetName(shortcut,(ReservationWaiting?"예약 대기 · ":"작업 중 · ")+caption);
        }
        UpdateModelActivity();
        Find<FrameworkElement>("ActivityDot").Visibility=roomUnread||busy||Find<FrameworkElement>("ProjectDot").Visibility==Visibility.Visible?Visibility.Visible:Visibility.Collapsed;
        if(findChat!=null&&findChat!=id)CloseFind(false);
        bool idle=!busy&&!loading;
        newChat.IsEnabled=!loading;attach.IsEnabled=!loading;// 답변 중에도 채팅 목록을 누를 수 있습니다(2026-12-03). 다른 채팅을 누르면 이 화면에서 그 채팅으로 바뀝니다(2026-12-11).
        chats.IsEnabled=Find<ListBox>("Pinned").IsEnabled=!loading;
        Find<Button>("HeadNew").IsEnabled=Find<MenuItem>("MenuNew").IsEnabled=!loading;Find<Button>("CopyChat").IsEnabled=Find<MenuItem>("MenuCopyChat").IsEnabled=Find<Button>("ThreadMore").IsEnabled=!loading && history.Any(x=>(string)x["id"]==id);
        Find<Button>("Back").IsEnabled=idle&&trailIndex>0;
        Find<Button>("Forward").IsEnabled=idle&&trailIndex+1<trail.Count;
        Find<Button>("Sidebar").IsEnabled=Find<MenuItem>("MenuSide").IsEnabled=!compact;
        Find<Button>("Details").IsEnabled=true;
        input.IsReadOnly=loading;
        SyncSendButton();
        var chip=Find<Button>("RemoveAttachment");
        chip.Visibility=attachment.Length>0?Visibility.Visible:Visibility.Collapsed;
        if(attachment.StartsWith(imagePrefix)){
            var path=attachment.Substring(imagePrefix.Length);
            var preview=new StackPanel{Orientation=Orientation.Horizontal};
            try{var bitmap=new System.Windows.Media.Imaging.BitmapImage();bitmap.BeginInit();bitmap.DecodePixelWidth=80;bitmap.CacheOption=System.Windows.Media.Imaging.BitmapCacheOption.OnLoad;bitmap.UriSource=new Uri(path);bitmap.EndInit();preview.Children.Add(new Image{Source=bitmap,Width=65,Height=42});}catch(IOException){}
            preview.Children.Add(new TextBlock{Text=Path.GetFileName(path)+"  ×",VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(6,0,0,0)});chip.Content=preview;
        }else if(attachment.Length>0)chip.Content=attachment.Split('\n')[2]+"   ×";
        chip.IsEnabled=idle;
    }
    void Folder(string folder){string p=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,folder);Directory.CreateDirectory(p);Process.Start("explorer.exe","\""+p+"\"");}
    void On(string name,Action action){Find<Button>(name).Click+=(s,e)=>action();}
    double sideWidth=290;
    void Side(bool show,bool persist=true){
        Find<Grid>("Workspace").ColumnDefinitions[1].Width=new GridLength(show?sideWidth:0);
        Find<FrameworkElement>("PanelSide").Visibility=show?Visibility.Visible:Visibility.Collapsed;
        string label=show?"사이드바 닫기":"사이드바 열기";
        var toggle=Find<Button>("Sidebar");
        toggle.ToolTip=label;PositionInfoPane();
        AutomationProperties.SetName(toggle,label);
        Find<MenuItem>("MenuSide").Header=label;
        if(persist && prefs.sidebarOpen!=show){
            prefs.sidebarOpen=show;
            try{SavePreferences();}catch(IOException x){status.Text=x.Message;}
        }
    }
    void OpenWebPanel(string address){
        Uri url;if(!Uri.TryCreate(address,UriKind.Absolute,out url)||(url.Scheme!="https"&&url.Scheme!="http"))return;
        ShowPaneAddress(address);
        BindBrowserButton(()=>{toolsPane.Visibility=Visibility.Visible;PositionInfoPane();},()=>toolsPane.Visibility=Visibility.Collapsed);
        keepBrowserButton=true;
    }
    void PositionInfoPane(){
        bool overlay=compact || window.ActualWidth-(Find<FrameworkElement>("PanelSide").IsVisible?sideWidth:0)<930;
        if(toolsPane!=null)Grid.SetColumn(activePane.Layer,overlay?2:3);Grid.SetColumn(Find<Border>("InfoPane"),overlay?2:3);

    }
    void SetInfoVisible(bool show){
        var pane=Find<Border>("InfoPane");
        PositionInfoPane();
        pane.Visibility=show?Visibility.Visible:Visibility.Collapsed;
        if(show && toolsPane!=null)toolsPane.Visibility=Visibility.Collapsed;
        Find<TextBlock>("InfoProject").Text=String.IsNullOrEmpty(prefs.projectDir)?"기본 작업공간":prefs.projectDir;
        if(show)Find<Button>("CloseInfo").Focus();else Find<Button>("Details").Focus();
    }
    void ShowSearch(){if(compact)ToggleCompact();Side(true);search.Visibility=Visibility.Visible;search.Focus();search.SelectAll();}
    void Pin(){if(!history.Any(x=>(string)x["id"]==id))return;if(!pins.Remove(id))pins.Add(id);File.WriteAllText(pinPath,json.Serialize(pins.ToArray()));Filter();}
    void Record(string chat){if(trailIndex>=0&&trail[trailIndex]==chat)return;trail.RemoveRange(trailIndex+1,trail.Count-trailIndex-1);trail.Add(chat);trailIndex=trail.Count-1;}
    void Menu(string source,params Tuple<string,Action>[] items){var menu=new ContextMenu();foreach(var entry in items){var item=new MenuItem{Header=entry.Item1,IsEnabled=entry.Item2!=null};item.Click+=(s,e)=>entry.Item2();menu.Items.Add(item);}var anchor=Find<Button>(source);menu.PlacementTarget=anchor;if(Find<DockPanel>("NavRail").IsAncestorOf(anchor))menu.Placement=System.Windows.Controls.Primitives.PlacementMode.Right;menu.IsOpen=true;}
    void Info(){ShowPreferences();}
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern void keybd_event(byte key,byte scan,uint flags,UIntPtr extra);
    void BindControls(){
        On("HeadNew",New);
        Action sidebar=()=>Side(Find<FrameworkElement>("PanelSide").Visibility!=Visibility.Visible);
        On("Sidebar",sidebar);On("Min",()=>window.WindowState=WindowState.Minimized);On("Max",()=>window.WindowState=window.WindowState==WindowState.Maximized?WindowState.Normal:WindowState.Maximized);On("CloseApp",window.Close);
        On("Home",()=>{CloseRailPage();SetArchive(false);search.Clear();search.Visibility=Visibility.Collapsed;chats.Focus();});On("HistoryIcon",()=>RailPage("예약"));On("AgentPicker",()=>{if(railName=="플러그인")CloseRailPage();else OpenPluginManager();});On("Files",()=>RailPage("AI 채팅방"));On("SearchBtn",ShowSearch);
        On("HeadFolder",()=>ShowFile(SpaceDir));BindProjectList();PaintRail();
        On("Access",AccessMenu);On("Model",EffortPopup);
        On("HomeProject",ProjectMenu);
        On("HomeBrowsePC",()=>{var picker=new CardPicker{Folder=true,Title="프로젝트 폴더 선택",InitialDirectory=ProjectPath};if(picker.ShowDialog(window)==true){RevealProject(picker.FileName);SelectProject(picker.FileName);Filter();}});
        Action homeHeader=()=>{var show=welcome.Visibility==Visibility.Visible?Visibility.Collapsed:Visibility.Visible;foreach(string n in new[]{"HeadFolder","ThreadTitle","ThreadMore","CopyChat","Options"})Find<FrameworkElement>(n).Visibility=show;};
        welcome.IsVisibleChanged+=(s,e)=>homeHeader();homeHeader();
        On("Changes",()=>Menu("Changes",Tuple.Create("로컬 작업 기록",(Action)(()=>RailPage("로컬 작업 기록"))),Tuple.Create("이 대화의 작업 결과",Find<Button>("ChangeChip").Visibility==Visibility.Visible?(Action)ShowEditedFiles:null),Tuple.Create("파일 변경 기록",(Action)(()=>Folder("복구기록")))));On("ChangeChip",ShowEditedFiles);On("MyDot",Info);On("Brand",BrainMenu);
        On("Activity",()=>{if(ShowRoomAlerts())return;if(activeLog!=null){activeLog.IsExpanded=true;activeLog.BringIntoView();}else status.Text="진행 중인 작업이 없습니다."; });On("Details",ToggleToolsPane);
        On("CloseInfo",()=>SetInfoVisible(false));On("InfoChanges",ShowEditedFiles);
        window.SizeChanged+=(s,e)=>PositionInfoPane();
        Find<Button>("CopyChat").Click+=async(s,e)=>await CopyEntireChat(id);
        Find<MenuItem>("MenuCopyChat").Click+=async(s,e)=>await CopyEntireChat(id);
        On("ThreadMore",()=>{var row=history.FirstOrDefault(x=>(string)x["id"]==id);if(row!=null){var m=RowMenu(row);OpenThreadMenu(m,Find<Button>("ThreadMore"));}});
        On("More",()=>Menu("More",Tuple.Create("새 채팅",loading?null:(Action)New),Tuple.Create("채팅 검색    Ctrl+K",(Action)ShowSearch),Tuple.Create("보관된 채팅",(Action)(()=>SetArchive(true)))));
        On("AppTools",()=>Menu("AppTools",Tuple.Create("작업공간 열기",(Action)(()=>Folder("작업공간"))),Tuple.Create("모델 선택",(Action)(()=>ShowEffortPopup(Find<Button>("AppTools"),true))),Tuple.Create(compact?"기본 창으로":"작은 창으로",(Action)ToggleCompact),Tuple.Create("설정",(Action)Info)));
        On("RailDownload",()=>ModelMenu("RailDownload"));
        BindAppUpdates();
        On("RailProfile",ShowProfileMenu);
        On("RailStatus",()=>Menu("RailStatus",
            Tuple.Create(busy?(stopping?"작업 중지 중":"작업 중"):loading?"대화 여는 중":"대기 중",(Action)null),
            Tuple.Create("대기 메시지 "+queue.Count+"개",(Action)null),
            Tuple.Create("현재 작업 중지",busy&&!stopping?(Action)Stop:null)));
        On("Options",ShowPreferences);
        On("Back",async()=>await Navigate(-1));On("Forward",async()=>await Navigate(1));
        Find<ListBox>("Pinned").SelectionChanged+=async(s,e)=>{var item=Find<ListBox>("Pinned").SelectedItem as ListBoxItem;if(!updating&&item!=null)await Open((string)item.Tag);};
        Find<MenuItem>("MenuNew").Click+=(s,e)=>New();Find<MenuItem>("MenuFolder").Click+=(s,e)=>Folder("작업공간");Find<MenuItem>("MenuSide").Click+=(s,e)=>sidebar();Find<MenuItem>("MenuCompact").Click+=(s,e)=>ToggleCompact();Find<MenuItem>("About").Click+=(s,e)=>Info();
        // 예약 작업·하트비트·드리밍: 앱이 켜져 있는 동안 1분마다 확인 (사용자 작업 중에는 건너뜀)
        var ticker=maintenanceTimer=new System.Windows.Threading.DispatcherTimer{Interval=TimeSpan.FromSeconds(60)};
        ticker.Tick+=async(s,e)=>await RunScheduleTick();
        ticker.Start();
        InitScheduleBar(); // 입력창 위 예약 카드
    }
    bool ticking;
    // 1분 점검(예약 작업·하트비트·드리밍). 예약 카드의 "지금 실행"도 이것을 바로 부릅니다.
    async Task RunScheduleTick(){if(closed||busy||ticking)return;ticking=true;try{var r=await Rpc("tick","",Guid.Empty.ToString()) as Map;if(!closed&&r!=null&&r.ContainsKey("ran")&&Convert.ToInt32(r["ran"])>0){await Refresh();object changed;var list=(r.TryGetValue("chats",out changed)?changed as System.Collections.IEnumerable:null);if(!busy&&!closed&&list!=null&&!(changed is string)&&list.Cast<object>().Any(x=>Convert.ToString(x)==id))await Open(id);}else if(!closed&&!busy&&!loading&&testRpc==null&&ChatFolderStamp()!=listedAt)await Refresh();}catch(Exception x){OnUi(()=>{status.Text="예약 점검 실패: "+x.Message;});}finally{ticking=false;OnUi(DrawScheduleBar);}}
    void ToggleCompact(){
        if(!compact){previousState=window.WindowState;previousSidebar=Find<FrameworkElement>("PanelSide").IsVisible;normal=window.RestoreBounds;window.WindowState=WindowState.Normal;window.MinWidth=400;window.Width=520;window.Height=480;}
        else{window.MinWidth=690;window.Left=normal.Left;window.Top=normal.Top;window.Width=normal.Width;window.Height=normal.Height;window.WindowState=previousState;}
        compact=!compact;Side(!compact && previousSidebar,false);SyncControls();input.Focus();
    }
    static int RpcWaitMilliseconds(string method){
        if(method=="browserRoom")return System.Threading.Timeout.Infinite;
        return method=="ask"?8*60*60*1000:method=="tick"?10*60*1000:120000;
    }
    async Task<object> Rpc(string method,string text="",string targetId=null,bool textOnly=false,bool alongside=false,RoomAgentCall room=null){
        if(closed)throw new OperationCanceledException("창을 닫아 작업을 중지했습니다.");
        if(testRpc!=null)return await testRpc(method,text,targetId??id);
        var info=new ProcessStartInfo("node.exe","agent.mjs --rpc"){WorkingDirectory=AppDomain.CurrentDomain.BaseDirectory,CreateNoWindow=true,UseShellExecute=false,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8};info.EnvironmentVariables["GEMMA_STEP_ROWS"]="1"; // 이 앱은 정리된 단계 줄(◆)을 박스로 그릴 수 있습니다.
        if(room!=null){info.EnvironmentVariables["GEMMA_ROOM_BRAIN"]=room.Brain;info.EnvironmentVariables["GEMMA_ROOM_REQUEST"]=room.Request;if(room.Folder!="")info.EnvironmentVariables["GEMMA_ROOM_FOLDER"]=room.Folder;if(room.Since>0)info.EnvironmentVariables["GEMMA_FRESH_SINCE"]=room.Since.ToString();}
        if(room!=null){
            string current;
            if(cliAccess.TryGetValue(room.Key,out current)){
                room.Access=RoomPrograms.Access(current);
                room.Trusted=room.Access!="confirm";
            }
            info.EnvironmentVariables["GEMMA_ROOM_PERMISSION_ID"]=room.PermissionId=Guid.NewGuid().ToString("N");
        }
        using(var proc=Process.Start(info))using(var deadline=new System.Threading.CancellationTokenSource()){
            ownedProcesses.Add(proc);if(method=="browserRoom"){roomProcesses[proc]=targetId;roomTabNames[proc]=ReviewField(json.Deserialize<Map>(text),"name");}
            if(room!=null){roomProcesses[proc]=room.Key;roomTabNames[proc]="로컬 에이전트";}else if(alongside){parallelWorker=proc;SyncControls();}else if(method=="ask"){worker=proc;SyncControls();}
            try{
                var stdout=proc.StandardOutput.ReadToEndAsync();if(method=="tick")BeginScheduledControl(proc);var stderr=room!=null?ReadRoomAgent(proc,room,targetId):method=="browserRoom"?ReadRoomWindow(proc,targetId):alongside?ReadAlongside(proc,targetId):ReadDiagnostics(proc.StandardError,method=="ask",method=="ask"||method=="tick",method=="ask"?proc:null);
                var bytes=Encoding.UTF8.GetBytes(json.Serialize(new {method,id=targetId??id,text,textOnly,permission=room!=null?room.Access:permission,planning=room==null&&planning,roomPrior=method=="ask"&&room!=null?room.PriorRequests:null,resumeRoomPlan=room!=null&&room.ResumePlan,roomScope=room!=null?room.Scope:null,roomGrants=room!=null?room.Grants:null,folderApproval=method=="ask"&&(room==null||!room.Trusted),roomActive=method=="tick"&&(RoomBlocksUpdate()||UserInMiddle()),workTabTicket=method=="ask"&&!alongside&&room==null?workTabTicket:"",webGrant=room!=null?room.Web:method=="ask"?webGrant:"",image=method=="ask"&&room==null?submittedImage:"",attachment=method=="ask"&&room==null?submittedAttachment:"",files=room!=null?room.Files:method=="ask"?submittedFiles:new string[0],targetWindow=room!=null?"0":targetHandle.ToString(),targetPid=room!=null?0:targetProcess}));
                var sendInput=DesktopIntegrity.WriteRequest(proc,bytes);
                var exit=Task.Run(()=>proc.WaitForExit());
                var limit=Task.Delay(RpcWaitMilliseconds(method),deadline.Token);
                // Observe reader failures immediately, rather than waiting behind a child blocked on its pipe.
                var all=Task.WhenAll(exit,stdout,stderr,sendInput);
                var failedReader=new TaskCompletionSource<bool>();
                DesktopIntegrity.ObserveFailure(stdout,failedReader);
                DesktopIntegrity.ObserveFailure(stderr,failedReader);
                DesktopIntegrity.ObserveFailure(sendInput,failedReader);
                DesktopIntegrity.ObserveFailure(all,failedReader);
                var done=await Task.WhenAny(all,limit,failedReader.Task);
                if(done!=all){await DesktopIntegrity.KillTree(proc);if(alongside&&stderr.IsFaulted)await stderr;if(done==failedReader.Task)throw new IOException("작업 응답을 읽지 못해 실행을 중지했습니다.");throw new TimeoutException("작업 응답 제한 시간을 넘어 실행을 중지했습니다. 진행 내역을 확인하세요.");}
                await all;
                if(closed)throw new OperationCanceledException("창을 닫아 작업을 중지했습니다.");
                var output=await stdout;var error=await stderr;
                // A Windows libuv shutdown assertion can arrive after the complete service response.
                if(proc.ExitCode!=0&&method=="browserRoom"&&error.Contains("UV_HANDLE_CLOSING")){
                    var recovered=ReadRoomFailure(output);
                    if(recovered!=null)return recovered;
                }
                if(proc.ExitCode!=0)throw new Exception(error.Trim().Length>0?error.Trim():"작업을 중단했습니다.");
                if(method=="pluginManager")return new System.Web.Script.Serialization.JavaScriptSerializer{MaxJsonLength=64000000}.DeserializeObject(output);
                return json.DeserializeObject(output);
            }finally{deadline.Cancel();ClearRoomQuestion(proc);ClearLocalFolderApproval(proc);ownedProcesses.Remove(proc);generatingRooms.Remove(proc);FinishRoomTab(proc);roomProcesses.Remove(proc);roomTabNames.Remove(proc);if(method=="tick")EndScheduledControl(proc);if(worker==proc){worker=null;if(!closed)SyncControls();}}
        }
    }
    async Task Refresh(bool debounce=false,bool startup=false){int version=++searchVersion;if(debounce)await Task.Delay(180);if(version!=searchVersion)return;
        string query=search.Text.Trim();
        if(!debounce || query.Length==0){
            var stamp=ChatFolderStamp();
            var rows=((object[])await Rpc(startup&&testRpc==null?"initialList":"list","")).Cast<Map>().ToList();
            if(version!=searchVersion)return;
            history=rows;listedAt=stamp;
        }
        var matches=query.Length==0?null:((object[])await Rpc("list",query)).Cast<Map>().ToList();
        if(version!=searchVersion)return;
        appliedSearch=query;searchResults=matches;Filter();
    }
    bool InChatList(Map row){bool room=ReviewField(row,"room")=="browser";
        if(railName!="AI 채팅방")return !room;
        string mode=ReviewField(row,"transport");
        return room&&(String.IsNullOrEmpty(mode)?"browser":mode)==roomMode;}
    static string WhenLabel(object updated,DateTime now){
        double ms;if(updated==null||!Double.TryParse(Convert.ToString(updated,System.Globalization.CultureInfo.InvariantCulture),System.Globalization.NumberStyles.Float,System.Globalization.CultureInfo.InvariantCulture,out ms)||ms<=0||ms>4e12)return "";
        var local=new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc).AddMilliseconds(ms).ToLocalTime();
        if(local.Date==now.Date)return (local.Hour<12?"오전 ":"오후 ")+(local.Hour%12==0?12:local.Hour%12)+":"+local.Minute.ToString("00");
        return local.Year==now.Year?local.Month+"월 "+local.Day+"일":local.ToString("yyyy.MM.dd");
    }
    void Filter(){updating=true;try{UpdateRoomBrand();
        foreach(var old in history.Where(x=>x.ContainsKey("legacyProject")&&!prefs.chatFolders.ContainsKey((string)x["id"]))){
            var matches=ProjectChoices().Concat(new[]{DefaultFolder}).Distinct(folderComparer).Where(d=>folderComparer.Equals(new DirectoryInfo(d).Name,ReviewField(old,"legacyProject"))).ToArray();
            if(matches.Length==1)prefs.chatFolders[(string)old["id"]]=matches[0];
        }
        var pinned=Find<ListBox>("Pinned");
        bool restoreRowFocus=chats.IsKeyboardFocusWithin || pinned.IsKeyboardFocusWithin;
        chats.Items.Clear();pinned.Items.Clear();
        if(railName!="AI 채팅방"&&!archiveView && String.IsNullOrEmpty(appliedSearch)){
            if(busy&&runChat!=null&&!history.Any(r=>(string)r["id"]==runChat)){
                var pending=new DockPanel();
                RoomBadge(pending,runChat);AddChatSpinner(pending);
                var title=(lastRunText??"").Replace("\r"," ").Replace("\n"," ").Trim();
                pending.Children.Add(new TextBlock{Text=title.Length==0?"새 채팅":title.Substring(0,Math.Min(title.Length,80)),TextTrimming=TextTrimming.CharacterEllipsis});
                var pendingItem=new ListBoxItem{Tag=runChat,Content=pending};
                chats.Items.Add(pendingItem);pendingItem.IsSelected=runChat==id;
            }
            var pendingChats=drafts.Keys.Concat(new[]{parallelChat,queue.Count>0?id:null}).Distinct();
            foreach(var key in pendingChats.Where(k=>k!=null&&k!=runChat&&!history.Any(r=>(string)r["id"]==k))){
                ComposerDraft draft;drafts.TryGetValue(key,out draft);
                var queued=key==id?queue.FirstOrDefault():draft==null?null:draft.Queued.FirstOrDefault();
                bool paused=key==id?queuePaused:draft!=null&&draft.Paused;
                string preview=key==parallelChat?parallelRequest:queued!=null?queued.Preview:key==id?input.Text:draft.Text;
                if(String.IsNullOrWhiteSpace(preview))preview="새 채팅";
                var line=new DockPanel();RoomBadge(line,key);
                line.Children.Add(new TextBlock{Text=preview.Replace("\r"," ").Replace("\n"," "),TextTrimming=TextTrimming.CharacterEllipsis});
                var item=new ListBoxItem{Tag=key,ToolTip=key==parallelChat?"답변 중":queued==null?"작성 중":paused?"전송 전":"기다리는 중",Content=line};
                chats.Items.Add(item);if(key==id)item.IsSelected=true;
            }
        }
        if(railName=="AI 채팅방"&&!archiveView&&String.IsNullOrEmpty(appliedSearch)){
            foreach(var ticket in roomQueue.Visible){
                string key=ticket.Item1;
                if(history.Any(r=>Equals(r["id"],key)&&InChatList(r)&&!Convert.ToBoolean(r["archived"])))continue;
                var line=new DockPanel();RoomBadge(line,key);
                string mode=roomModes[key];
                line.Children.Add(new TextBlock{Text=(mode=="browser"?"앱":mode.ToUpperInvariant())+" · "+ticket.Item2.Replace("\r"," ").Replace("\n"," "),TextTrimming=TextTrimming.CharacterEllipsis});
                var queuedRoom=new ListBoxItem{Tag=key,Content=line};
                chats.Items.Add(queuedRoom);queuedRoom.IsSelected=key==SelectedThread;
            }
        }
        var listed=(searchResults??history).Where(r=>InChatList(r)&&Convert.ToBoolean(r["archived"])==archiveView).ToArray();
        var repeated=new HashSet<string>(listed.GroupBy(r=>ReviewField(r,"title").Trim()).Where(g=>g.Count()>1).Select(g=>g.Key));
        foreach(var row in listed){
            string assigned;
            if(!archiveView&&String.IsNullOrEmpty(appliedSearch)&&!pins.Contains((string)row["id"])&&prefs.chatFolders.TryGetValue((string)row["id"],out assigned)&&Directory.Exists(assigned)
                
                &&(ReviewField(row,"room")=="browser"||!folderComparer.Equals(assigned,DefaultFolder)||(prefs.explicitProjects??new string[0]).Contains((string)row["id"]))
                &&!(prefs.hiddenFolders??new string[0]).Contains(assigned,folderComparer))continue;
            var labels=new StackPanel();labels.Children.Add(new TextBlock{Text=(string)row["title"],TextTrimming=TextTrimming.CharacterEllipsis});
            if(row.ContainsKey("snippet") && !String.IsNullOrEmpty((string)row["snippet"]))labels.Children.Add(new TextBlock{Text=(string)row["snippet"],Foreground=Brushes.DimGray,FontSize=13,TextTrimming=TextTrimming.CharacterEllipsis});
            var rowPanel=new DockPanel();
            if(Convert.ToBoolean(row["unread"])){var dot=new System.Windows.Shapes.Ellipse{Width=7,Height=7,Fill=new SolidColorBrush(Color.FromRgb(50,134,232)),Margin=new Thickness(8,0,0,0),ToolTip="읽지 않음"};DockPanel.SetDock(dot,Dock.Right);rowPanel.Children.Add(dot);}
            RoomBadge(rowPanel,(string)row["id"]);if(busy&&runChat==(string)row["id"])AddChatSpinner(rowPanel);
            if(repairStage!=null&&runChat==(string)row["id"]){
                var marker=new TextBlock{Text=repairStage,Foreground=Brushes.DarkOrange,FontWeight=FontWeights.SemiBold,FontSize=12,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(6,0,0,0),ToolTip="Gemini 코드 수정 진행 중"};
                DockPanel.SetDock(marker,Dock.Right);rowPanel.Children.Add(marker);
            }
            // 제목이 같은 채팅이 여러 개면 어느 것인지 알 수 있게 날짜를 붙입니다(2026-12-23, 초안: 제미나이).
            string when=WhenLabel(row.ContainsKey("updated")?row["updated"]:null,DateTime.Now);
            if(when!=""&&repeated.Contains(ReviewField(row,"title").Trim())){
                var date=new TextBlock{Text=when,FontSize=12,Foreground=Brushes.DimGray,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(8,0,0,0)};
                DockPanel.SetDock(date,Dock.Right);rowPanel.Children.Add(date);
            }
            rowPanel.Children.Add(labels);
            var item=new ListBoxItem{Tag=row["id"],Content=rowPanel,ToolTip=(string)row["title"]+(when==""?"":"\n"+when)};if(!String.IsNullOrEmpty((string)row["section"]))labels.Children.Add(new TextBlock{Text=(string)row["section"],FontSize=12,Foreground=Brushes.Gray});item.ContextMenu=RowMenu(row);BindChatContextMenu(item);(pins.Contains((string)row["id"])?pinned:chats).Items.Add(item);if((string)row["id"]==SelectedThread){item.IsSelected=true;if(restoreRowFocus)item.Focus();}
        }
        DrawProjects();
        var unread=history.Any(r=>InChatList(r)&&Convert.ToBoolean(r["unread"])&&!Convert.ToBoolean(r["archived"]));
        Find<FrameworkElement>("ProjectDot").Visibility=unread?Visibility.Visible:Visibility.Collapsed;
        Find<FrameworkElement>("ActivityDot").Visibility=roomUnread||unread||busy?Visibility.Visible:Visibility.Collapsed;
        Find<TextBlock>("PinHeading").Visibility=pinned.Items.Count>0?Visibility.Visible:Visibility.Collapsed;
        bool searching=!String.IsNullOrEmpty(appliedSearch);
        Find<TextBlock>("ListHeading").Text=searching?"검색 결과":archiveView?"보관된 채팅":"최근";
        var empty=Find<TextBlock>("EmptyHistory");
        empty.Visibility=chats.Items.Count+pinned.Items.Count==0?Visibility.Visible:Visibility.Collapsed;
        empty.Text=searching?"검색 결과가 없습니다.":archiveView?"보관된 채팅이 없습니다.":"최근 채팅이 없습니다.";
        var current=history.FirstOrDefault(x=>(string)x["id"]==id);if(current!=null)Find<TextBlock>("ThreadTitle").Text=(string)current["title"];
    }finally{updating=false;SyncControls();}}
    void New(){if(loading)return;if(railName=="AI 채팅방"){OpenAiRoom(Guid.NewGuid().ToString());return;}if(railName!="")CloseRailPage();if(busy)StashRun();ClearEdited();targetHandle=0;targetProcess=0;targetTitle="";KeepDraft();Record(id);view++;id=Guid.NewGuid().ToString();SwitchBrowserChat();ShowUsage();Record(id);RestoreDraft();status.Text="";messages.Children.Clear();welcome.Visibility=Visibility.Visible;Find<TextBlock>("ThreadTitle").Text="새 채팅";Find<Button>("ChangeChip").Visibility=Visibility.Collapsed;Filter();DrawScheduleBar();input.Focus();}
    // 2026-12-11 사용자 요청("답변 중에 다른 채팅 열면 새 창으로 열리는 것 없애, 하나의 창으로"): 답변 중에도 이 화면에서 바로 그 채팅을 엽니다.
    // 작업 중인 채팅을 떠날 때는 그 화면 조각을 들고 있다가(StashRun), 다시 누르면 진행 표시째 되돌립니다(RestoreRun).
    async Task<bool> Open(string chat,object[] loadedRows=null){
        if(openRooms.ContainsKey(chat)){OpenAiRoom(chat);return true;}
        Guid previous;
        if(Guid.TryParseExact(chat,"D",out previous)&&
            (history.Any(r=>Equals(r["id"],chat)&&Equals(ReviewField(r,"room"),"browser"))||
             (loadedRows!=null&&loadedRows.Length>0&&ReviewField(loadedRows[0] as Map,"room")=="browser"))){
            return await LoadRoomPage(chat,loadedRows);
        }
        CancelRoomLoad();
        if(railName=="AI 채팅방")CloseRailPage();
        if(loadedRows==null&&Guid.TryParse(chat,out previous)){
            var redirect=Path.Combine(BaseDir,"대화기록","replays",previous.ToString()+".origin");
            if(File.Exists(redirect)){
                Guid original;
                if(Guid.TryParse(File.ReadAllText(redirect),out original)&&File.Exists(Path.Combine(BaseDir,"대화기록",original.ToString()+".json")))chat=original.ToString();
                else{await Refresh();return false;}
            }
        }
        
        if(busy){
            if(chat==id||runChat==null){await window.Dispatcher.InvokeAsync(Filter);return false;}
            StashRun();
            if(chat==runChat){RestoreRun();return true;}
        }
        ClearEdited();targetHandle=0;targetProcess=0;targetTitle="";KeepDraft();int version=++view;id=chat;SwitchBrowserChat();ShowUsage();Record(id);loading=true;
        var skeleton=Find<Grid>("ChatSkeleton");
        skeleton.Visibility=Visibility.Visible;
        welcome.Visibility=Visibility.Collapsed;
        status.Text="";
        var selected=history.FirstOrDefault(x=>Equals(x["id"],chat));
        Find<TextBlock>("ThreadTitle").Text=selected==null?"대화 불러오는 중…":(string)selected["title"];
        messages.Children.Clear();
        RestoreDraft();SyncControls();Find<Button>("ChangeChip").Visibility=Visibility.Collapsed;
        try{
            if(chat==parallelChat&&parallelView!=null){
                foreach(var item in parallelView)messages.Children.Add(item);
                Filter();FollowMessage(true);return true;
            }
            var rows=loadedRows??(object[])await Rpc("load");if(version!=view||closed)return false;
            var replayDir=Path.Combine(BaseDir,"대화기록","replays",chat);
            var retries=Directory.Exists(replayDir)?Directory.GetFiles(replayDir,"*.json").Select(ReadReplayMap).OrderBy(x=>ReviewField(x,"started")).ToList():new List<Map>();
            int rendered=0;foreach(Map m in rows){
                if(closed||version!=view)return false;
                if(m.ContainsKey("activity"))RestoreActivity(m);
                if(Equals(m["role"],"assistant"))Find<Button>("ChangeChip").Visibility=Visibility.Collapsed;
                Add((string)m["role"],(string)m["content"],m.ContainsKey("retryable")&&Equals(m["retryable"],true),m.ContainsKey("previewImages")?((object[])m["previewImages"]).OfType<string>():null,m.ContainsKey("image")?m["image"] as string:null,m.ContainsKey("sourceOutput")&&Equals(m["sourceOutput"],true),m.ContainsKey("createdAt")?Convert.ToString(m["createdAt"]):"",m.ContainsKey("undoManifest")?Convert.ToString(m["undoManifest"]):null,CanDiagnose(m)||Flag(m,"interrupted",true));
                if(Equals(m["role"],"assistant"))ShowTurnResults(m);
                if(rendered>0&&Equals(m["role"],"assistant")){
                    foreach(var entry in retries){
                        var original=rows[rendered-1] as Map;
                        if(original==null||ReviewField(entry,"index")!=(rendered-1).ToString()||ReviewField(original,"role")!="user"||ReviewField(original,"content")!=ReviewField(entry,"request"))continue;
                        var answer=ReplayAnswer(entry,"answer");
                        DateTime stamp;
                        string when=DateTime.TryParse(ReviewField(entry,"started"),out stamp)?stamp.ToString("yyyy-MM-dd HH:mm:ss"):"";
                        messages.Children.Add(new Expander{Header="자동 재시험 · "+(ReviewField(entry,"verified")=="True"?"검증 통과":"미완료")+" · "+when,Content=Readable(ReviewField(answer,"content")),Margin=new Thickness(16,4,16,12)});
                    }
                }
                if(++rendered%8==0)await System.Windows.Threading.Dispatcher.Yield(System.Windows.Threading.DispatcherPriority.Background);
            }
            if(closed||version!=view)return false;
            if(rows.OfType<Map>().Any(m=>m.ContainsKey("inProgress")&&Equals(m["inProgress"],true)))WatchOtherWork(chat);
            Filter();
            welcome.Visibility=rows.Length==0?Visibility.Visible:Visibility.Collapsed;
            if(selected==null)Find<TextBlock>("ThreadTitle").Text=rows.Length==0?"새 채팅":"대화";
            // Keep the cover through layout and the final scroll-to-end.
            await System.Windows.Threading.Dispatcher.Yield(System.Windows.Threading.DispatcherPriority.Loaded);
            if(closed||version!=view)return false;
            if(Elsewhere)status.Text="";
            return true;}
        catch(Exception x){
            if(!closed&&version==view){
                messages.Children.Clear();
                status.Text="대화를 불러오지 못했어요. "+x.Message;
                if(selected==null)Find<TextBlock>("ThreadTitle").Text="대화";
                messages.Children.Add(RailButton("다시 불러오기",async()=>{if(!loading&&id==chat)await Open(chat);}));
            }
            return false;
        }finally{if(!closed&&version==view){skeleton.Visibility=Visibility.Collapsed;loading=false;SyncControls();DrawScheduleBar();}}
    }
    const double ChatFontSize=14,ChatLineHeight=23;
    TextBox Readable(string text){var box=new TextBox{Text=text,FontFamily=window.FontFamily,IsReadOnly=true,TextWrapping=TextWrapping.Wrap,Background=Brushes.Transparent,Foreground=Brushes.Black,BorderThickness=new Thickness(0),FontSize=ChatFontSize,Padding=new Thickness(4),IsReadOnlyCaretVisible=false};TextBlock.SetLineHeight(box,ChatLineHeight);return box;}
    Button Copy(string text,string label,Action<string> feedback=null){
        bool icon=label=="응답 복사"||label=="답변 복사"||label=="메시지 복사";
        var b=icon?MessageAction(label,"\uE8C8"):new Button{Content=label,FontSize=13,Padding=new Thickness(7,3,7,3),Foreground=Brushes.DimGray};
        b.HorizontalAlignment=HorizontalAlignment.Left;
        object normal=b.Content;int sequence=0;
        b.Click+=async(s,e)=>{
            if(String.IsNullOrEmpty(text)){if(feedback!=null)feedback("복사할 내용이 없어요");return;}
            int current=++sequence;
            try{
                Clipboard.SetText(text);b.Content=icon?ActionSymbol("\uE73E"):"복사됨";
                if(feedback!=null)feedback("복사했어요");
                await Task.Delay(1200);
            }catch(System.Runtime.InteropServices.COMException){
                if(feedback!=null)feedback("복사 실패 · 다시 눌러 주세요");
                else status.Text="클립보드가 사용 중입니다. 다시 복사해 주세요.";
            }finally{if(current==sequence)b.Content=normal;}
        };
        return b;
    }
    void ShowFiles(object[] files){
        if(files==null||files.Length==0)return;
        var rows=files.Cast<Map>().ToArray();
        lastChanges=String.Join("\n",rows.Select(f=>f["relative"]+(f["added"]==null?"":"   +"+f["added"]+"  −"+f["removed"])));
        var label=new StackPanel{Orientation=Orientation.Horizontal};
        label.Children.Add(new TextBlock{Text=rows.Length+"개 파일 변경됨"});
        if(rows.All(f=>f["added"]!=null)){
            label.Children.Add(new TextBlock{Text="  +"+rows.Sum(f=>Convert.ToInt32(f["added"])),Foreground=Brushes.SeaGreen});
            label.Children.Add(new TextBlock{Text="  −"+rows.Sum(f=>Convert.ToInt32(f["removed"])),Foreground=Brushes.Firebrick});
        }
        var chip=Find<Button>("ChangeChip");chip.Content=label;chip.Visibility=Visibility.Visible;
    }
    static Map[] TurnEvents(Map turn){
        object value;
        return turn.TryGetValue("events",out value) && value is object[]
            ? ((object[])value).OfType<Map>().ToArray() : new Map[0];
    }
    static bool Flag(Map turn,string key,bool expected){
        object value;
        return turn.TryGetValue(key,out value) && Equals(value,expected);
    }
    static bool CanDiagnose(Map turn){
        return Flag(turn,"complete",false)&&!Flag(turn,"needsInput",true)&&!Flag(turn,"cancelled",true)
            &&!Flag(turn,"scheduled",true)&&!Flag(turn,"untrusted",true)&&!Flag(turn,"diagnosis",true);
    }
    static string TurnOutcome(Map turn,Map[] events){
        if(Flag(turn,"needsInput",true))return "사용자 확인 필요";
        if(Flag(turn,"complete",false) || Flag(turn,"scriptComplete",false))return "미완료";
        bool verified=Flag(turn,"complete",true) || Flag(turn,"scriptComplete",true);
        if(!verified && events.Any(e=>Flag(e,"ok",false)))return "실행 실패";
        if(verified)return events.Any(e=>Flag(e,"ok",true) && !Equals(e["tool"],"look"))?"작업 완료":"답변 완료";
        return events.Any(e=>Flag(e,"ok",true))?"실행 기록":"";
    }
    static bool NeedsAttention(string outcome){
        return outcome=="사용자 확인 필요" || outcome=="미완료" || outcome=="실행 실패";
    }
    void ShowTurnResults(Map turn){
        var events=TurnEvents(turn);
        string outcome=TurnOutcome(turn,events);
        object files;
        var changed=turn.TryGetValue("files",out files)?files as object[]:null;
        if(changed!=null && changed.Length>0)ShowFiles(changed);
        if(events.Length==0 && !NeedsAttention(outcome))return;
        var chip=Find<Button>("ChangeChip");
        if(events.Length==0 && (changed==null || changed.Length==0) && chip.Visibility!=Visibility.Visible)return;
        string log=String.Join("\n",events.Select(e=>String.Format("{0} {1} · {2}",
            e.ContainsKey("tool")?e["tool"]:"실행",e.ContainsKey("path")?e["path"]:"",Flag(e,"ok",true)?"실행됨":"실패")));
        lastChanges=String.Join("\n",new[]{outcome,log,changed!=null && changed.Length>0?lastChanges:""}.Where(s=>!String.IsNullOrEmpty(s)));
        if(events.Length>0&&(changed==null||changed.Length==0)&&chip.Visibility!=Visibility.Visible){
            // A restored timeline already contains the steps. Only add a fallback for turns without one.
            var activity=turn.ContainsKey("activity")?turn["activity"] as object[]:null;
            var n=messages.Children.Count;
            if((activity==null||activity.Length==0)&&!(n>=2&&messages.Children[n-2] is Expander)){
                var details=new StackPanel();
                details.Children.Add(Readable(lastChanges));
                LogCard("실행 내역 "+events.Length+"건",details);
            }
            return;
        }
        if(NeedsAttention(outcome))chip.Content=outcome+" · 기록 보기";
        
        chip.ToolTip="이 작업의 실행 기록";
        chip.Visibility=Visibility.Visible;
    }
    static object ActionSymbol(string glyph){
        string data;
        switch(glyph){
            case "\uE8C8":data="M5.5,5.5 V3 Q5.5,1.5 7,1.5 H13 Q14.5,1.5 14.5,3 V9 Q14.5,10.5 13,10.5 H10.5 M3,5.5 H9 Q10.5,5.5 10.5,7 V13 Q10.5,14.5 9,14.5 H3 Q1.5,14.5 1.5,13 V7 Q1.5,5.5 3,5.5 Z";break;
            case "\uE767":data="M1.5,5.5 H4 L8,2 V14 L4,10.5 H1.5 Z M10.5,5.5 Q12,8 10.5,10.5 M13,3.5 Q16,8 13,12.5";break;
            case "\uE712":data="M2,8 H2.6 M7.7,8 H8.3 M13.4,8 H14";break;
            case "\uE72C":data="M2,2 V6 H6 M2,6 A6,6 0 1 1 2.5,11";break;
            case "\uE8E1":data="M1,5 H3 V10 H1 Z M3,5 L5,1 Q7,1 6,5 H9 L8,10 H3 M13,6 H15 V11 H13 Z M13,11 L11,15 Q9,15 10,11 H9.5 M10.5,6 H13";break;
            case "\uE73E":data="M2,8 L6,12 L14,4";break;
            case "\uE71A":data="M3.5,3.5 H12.5 V12.5 H3.5 Z";break;
            case "\uE70F":data="M2,14 L3,10 L11.5,1.5 L14.5,4.5 L6,13 Z M9.5,3.5 L12.5,6.5";break;
            case "up":case "down":data="M1.5,6.5 H4.5 V14.5 H1.5 Z M4.5,6.5 C7,5 7,1.5 8.5,1.5 Q10.5,1.5 9.5,6 H13 Q15,6 14,9 L13,13 Q12.5,14.5 11,14.5 H4.5";break;
            default:return glyph;
        }
        var path=new System.Windows.Shapes.Path{Data=Geometry.Parse(data),Width=16,Height=16,StrokeThickness=glyph=="\uE712"?1.8:1.1,StrokeLineJoin=PenLineJoin.Round,StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round,SnapsToDevicePixels=true,UseLayoutRounding=true};
        if(glyph=="down")path.RenderTransform=new RotateTransform(180,8,8);
        path.SetBinding(System.Windows.Shapes.Shape.StrokeProperty,new System.Windows.Data.Binding("Foreground"){RelativeSource=new System.Windows.Data.RelativeSource(System.Windows.Data.RelativeSourceMode.FindAncestor,typeof(Button),1)});
        return path;
    }
    Button MessageAction(string name,string glyph){
        var button=new Button{Content=ActionSymbol(glyph),Width=28,Height=28,Padding=new Thickness(0),
            FontSize=14,FontFamily=new FontFamily("Segoe MDL2 Assets"),Foreground=Brushes.DimGray,ToolTip=name};
        AutomationProperties.SetName(button,name);
        return button;
    }
    sealed class UserMessageRow:StackPanel{
        public string Original;
        public int Index;
    }
    async Task SendFromHistory(UserMessageRow row,string revised,bool textOnly,Action<string> feedback=null){
        if(busy||loading)return;
        if(String.IsNullOrWhiteSpace(revised)){if(feedback!=null)feedback("다시 보낼 텍스트가 없어요");return;}
        if(textOnly&&prefs.brain=="gemini"){if(feedback!=null)feedback("로컬 모델을 선택해 주세요");return;}
        revised=revised.Trim();
        if(revised.Length>12000){status.Text="메시지를 12,000자 이내로 줄여 주세요.";return;}
        await BranchFromHistory("forkBeforeMessage",new{userIndex=row.Index,content=row.Original},revised,textOnly,feedback);
    }
    UserMessageRow AddUserMessage(string text,IEnumerable<string> pictures=null){
        bool hasPhotos=pictures!=null && pictures.Any(p=>!String.IsNullOrEmpty(p) && FileIcon(p)=="🖼");
        bool hasAttachments=hasPhotos || Regex.IsMatch(text,@"(?m)^(?:📎|\[첨부 자료\]|첨부 (?:파일 |폴더 |이미지))");
        if(hasPhotos){
            var label=Regex.Match(text,@"(?:\r?\n)+📎 (?:첨부: )?(?<files>[^\r\n]+)\z");
            if(label.Success){
                string entries=label.Groups["files"].Value;
                // 사진 파일 이름(붙여넣은 그림 포함)은 사진으로 이미 보이므로 목록에서 뺍니다.
                var kept=String.Join(", ",entries.Split(new[]{", "},StringSplitOptions.RemoveEmptyEntries).Where(x=>!Regex.IsMatch(x.Trim(),@"\.(png|jpe?g|gif|bmp|webp|heic)(?: \([^)]*\))?$",RegexOptions.IgnoreCase)));
                text=text.Substring(0,label.Index)+(kept.Length==0?"":"\n📎 "+kept);
            }
            if(text=="(파일만 보냄)"||text=="(첨부만 보냄)")text="";
            else if(text.StartsWith("(파일만 보냄)\n")||text.StartsWith("(첨부만 보냄)\n"))text=text.Substring(text.IndexOf('\n')+1);
        }
        var message=new TextBox{
            Text=text,FontFamily=window.FontFamily,FontWeight=FontWeights.Normal,FontSize=ChatFontSize,
            IsReadOnly=true,IsReadOnlyCaretVisible=false,TextWrapping=TextWrapping.Wrap,
            TextAlignment=TextAlignment.Left,Background=Brushes.Transparent,Foreground=Brushes.White,
            BorderThickness=new Thickness(0),Padding=new Thickness(0),
            HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled,VerticalScrollBarVisibility=ScrollBarVisibility.Disabled
        };
        TextBlock.SetLineHeight(message,ChatLineHeight);
        TextOptions.SetTextFormattingMode(message,TextFormattingMode.Ideal);
        var row=new UserMessageRow{Original=text,Index=messages.Children.OfType<UserMessageRow>().Count(),Margin=new Thickness(0,8,-4,7)};
        var bubble=new Border{Child=message,Background=Brushes.Black,Padding=new Thickness(15,10,15,10),
            HorizontalAlignment=HorizontalAlignment.Right,MaxWidth=516,CornerRadius=new CornerRadius(16)};
        AddPhotoStrip(row,pictures);
        if(text.Length>0)row.Children.Add(bubble);
        var actions=new StackPanel{Orientation=Orientation.Horizontal,HorizontalAlignment=HorizontalAlignment.Right,Margin=new Thickness(0,3,0,0)};
        if(text.Length>0)actions.Children.Add(Copy(text,"메시지 복사"));

        var edit=MessageAction("메시지 편집","\uE70F");
        // Older conversations store attachment labels inside the text and cannot replay their files.
        if(!hasAttachments){
            actions.Children.Add(edit);
            edit.Click+=(s,e)=>{
                if(busy||loading){status.Text="진행 중인 작업이 끝나면 편집할 수 있어요.";return;}
                if(row.Children.Count>2)return;
                var editor=new TextBox{Text=text,TextWrapping=TextWrapping.Wrap,AcceptsReturn=true,MaxHeight=180,
                    VerticalScrollBarVisibility=ScrollBarVisibility.Auto,FontSize=14.5,Padding=new Thickness(8)};
                var panel=new StackPanel();
                panel.Children.Add(editor);
                var buttons=new StackPanel{Orientation=Orientation.Horizontal,HorizontalAlignment=HorizontalAlignment.Right};
                var cancel=new Button{Content="취소",Margin=new Thickness(0,0,6,0)};
                var submit=new Button{Content="새 대화로 보내기",ToolTip="여기까지의 대화를 복사하고 수정한 메시지를 보냅니다."};
                buttons.Children.Add(cancel);buttons.Children.Add(submit);panel.Children.Add(buttons);
                var frame=new Border{Background=new SolidColorBrush(Color.FromRgb(245,245,245)),BorderBrush=Brushes.LightGray,BorderThickness=new Thickness(1),CornerRadius=new CornerRadius(12),Padding=new Thickness(8),Child=panel};
                Action close=()=>{row.Children.Remove(frame);bubble.Visibility=actions.Visibility=Visibility.Visible;edit.Focus();};
                cancel.Click+=(a,b)=>close();
                editor.PreviewKeyDown+=(a,b)=>{if(b.Key==Key.Escape){b.Handled=true;close();}};
                editor.TextChanged+=(a,b)=>submit.IsEnabled=!String.IsNullOrWhiteSpace(editor.Text);
                submit.Click+=async(a,b)=>await SendFromHistory(row,editor.Text,false);
                bubble.Visibility=actions.Visibility=Visibility.Collapsed;
                row.Children.Add(frame);editor.Focus();editor.CaretIndex=editor.Text.Length;
            };
        }
        row.Background=Brushes.Transparent;
        Action reveal=()=>{bool show=row.IsMouseOver||row.IsKeyboardFocusWithin;actions.Opacity=show?1:0;actions.IsHitTestVisible=show;};
        row.MouseEnter+=(s,e)=>reveal();row.MouseLeave+=(s,e)=>reveal();
        row.IsKeyboardFocusWithinChanged+=(s,e)=>reveal();reveal();
        row.Children.Add(actions);
        messages.Children.Add(row);if(!loading)Appear(row);FollowMessage(true);return row;
    }
    void Add(string role,string text,bool retryable=false,IEnumerable<string> pictures=null,string imagePath=null,bool sourceOutput=false,string createdAt=null,string trustedUndoManifest=null,bool? failed=null){
        welcome.Visibility=Visibility.Collapsed;bool user=role=="user";
        if(user){AddUserMessage(text,pictures);return;}
        string originalAnswer=text;
        var body=new StackPanel();
        {
            var outputs=new System.Collections.Generic.List<OutFile>();string undo="";
            if(!sourceOutput)text=StripFileLines(text,outputs,ref undo);
            undo=trustedUndoManifest??""; // Prose is never authority to delete or restore files.
            if(sourceOutput)body.Children.Add(Readable(text));
            else if(text.Length>0)body.Children.Add(FormattedAnswer(text));
            if(outputs.Any(f=>String.Equals(f.Path,imagePath,StringComparison.OrdinalIgnoreCase)))imagePath=null;
            if(!String.IsNullOrEmpty(imagePath) && File.Exists(imagePath)){
                try{var preview=new Image{Source=ChatBitmap(imagePath,1000),MaxWidth=560,MaxHeight=400,Stretch=Stretch.Uniform,HorizontalAlignment=HorizontalAlignment.Left};
                    System.Windows.Automation.AutomationProperties.SetName(preview,"답변에 첨부된 캡처");body.Children.Add(preview);}
                catch(IOException){}catch(NotSupportedException){}catch(FileFormatException){}
            }
            if(!sourceOutput)AddReplyPreviews(body,text,outputs,imagePath);
            if(outputs.Count>0){body.Children.Add(ChangesCard(outputs,undo));TrackEdited(outputs);RefreshEditedChip();}
            var actions=AnswerActions(body,text,originalAnswer,createdAt,retryable,!sourceOutput&&(failed??UnfinishedWorkAnswer(originalAnswer)));
            body.Children.Add(actions);
        }
        var border=new AnswerBorder{Child=body,Tag=text,Margin=new Thickness(0,8,0,20)};
        messages.Children.Add(border);if(!loading&&((busy&&id==runChat)||id==parallelChat))RevealReply(border,text.Length);else if(!loading)Appear(border);FollowMessage(false);
    }
    Task Send(bool textOnly=false,string retryRequest=null){return SendCore(textOnly,retryRequest,null);}
    StackPanel parallelQuestion;
    string parallelQuestionId;
    void ClearParallelQuestion(string key){
        if(parallelQuestion==null||key!=parallelQuestionId)return;
        parallelQuestionId=null;SyncAskLayout();parallelQuestion.Children.Clear();parallelQuestion.Visibility=Visibility.Collapsed;
    }
    void AskAlongside(string chat,Map q){
        Guid key,owner;
        if(parallelQuestion==null||parallelChat!=chat||!Guid.TryParse(chat,out owner)||!Guid.TryParse(ReviewField(q,"askId"),out key))throw new InvalidDataException("질문을 연결할 수 없어요.");
        var panel=parallelQuestion;
        parallelQuestionId=key.ToString();
        ShowAsk(q,panel,(ask,answer,shown)=>{
            if(panel!=parallelQuestion||id!=chat||parallelChat!=chat||ask!=parallelQuestionId||closed)return;
            try{
                if(answer=="Google 로그인 열기"&&!OpenPersonalChrome(new Uri("https://accounts.google.com/")))return;
                var file=Path.Combine(BaseDir,"대화기록","inbox",owner.ToString()+".jsonl");
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                File.AppendAllText(file,json.Serialize(new{askId=ask,answer,at=DateTime.Now.ToString("s")})+"\n",new UTF8Encoding(false));
                ClearParallelQuestion(ask);
                parallelLog.Header="답변 전달 완료";
            }catch(IOException){parallelLog.Header="답변을 보내지 못했어요. 다시 시도해 주세요.";}
            catch(UnauthorizedAccessException){parallelLog.Header="답변을 저장할 권한이 없어요.";}
        });
        if(id==chat)FollowMessage(true);
    }
    Expander parallelLog;
    UIElement[] parallelView;
    void UpdateParallelLog(string progress){
        if(parallelLog==null||String.IsNullOrWhiteSpace(progress))return;
        var lines=(StackPanel)parallelLog.Content;
        try{LogLine(lines,progress);}catch(Exception e){CrashLog("별도 채팅 표시",e);}
        if(id==parallelChat)followChat(false);
        if(IsThinkingStatus(progress))return;
        parallelLog.Header=StepHeadline(progress).Split('\n')[0].Trim();
    }
    async Task<string> ReadAlongside(Process proc,string chat){
        var errors=new StringBuilder();string line;
        while((line=await proc.StandardError.ReadLineAsync())!=null){
            if(line.StartsWith("@progress ")){
                var progress=json.Deserialize<string>(line.Substring(10));
                if(parallelChat==chat)UpdateParallelLog(progress);
            }else if(line.StartsWith("@worktab ")&&line.EndsWith("chrome")){
                var parts=line.Split(' ');Guid ticket;
                if(parts.Length==3&&Guid.TryParse(parts[1],out ticket))ShowChatBrowser(chat,ticket.ToString());
            }else if(line.StartsWith("@roomQuestion ")){
                ShowLocalFolderApproval(proc,line,true);
            }else if(line.StartsWith("@ask ")){
                AskAlongside(chat,json.Deserialize<Map>(line.Substring(5)));
            }else if(line.StartsWith("@askdone ")){
                ClearParallelQuestion(json.Deserialize<string>(line.Substring(9)));
            }else if(!line.StartsWith("@"))errors.AppendLine(line);
        }
        return errors.ToString();
    }
    async Task SendAlongside(string text,bool textOnly,bool fromComposer){
        string chat=id;parallelChat=chat;parallelRequest=text;parallelGeneration++;
        var elapsed=Stopwatch.StartNew();
        var clock=new System.Windows.Threading.DispatcherTimer{Interval=TimeSpan.FromSeconds(1)};
        var running=new StackPanel{Orientation=Orientation.Horizontal,Margin=new Thickness(2,2,0,10)};
        running.Children.Add(ProgressDots());
        var time=new TextBlock{Text="진행 중 · 0초",FontSize=13,Foreground=ReviewInk("#235597"),VerticalAlignment=VerticalAlignment.Center};
        running.Children.Add(time);
        clock.Tick+=(s,e)=>{if(id==chat)time.Text=(parallelQuestionId==null&&parallelFolderApproval==null?"진행 중 · ":"답변 대기 · ")+ElapsedLabel((long)elapsed.Elapsed.TotalSeconds);};
        try{
            var paths=submittedFiles.ToArray();
            if(fromComposer){input.Clear();attachment="";attachedFiles.Clear();RenderAttachList();}
            Add("user",text,false,paths.Concat(new[]{submittedImage}));
            Find<Button>("ChangeChip").Visibility=Visibility.Collapsed;
            status.Text="";
            parallelLog=LogCard("요청 확인 중",new StackPanel{Margin=new Thickness(1,6,0,2)});
            parallelLog.IsExpanded=true;
            AutomationProperties.SetName(parallelLog,"현재 요청의 작업 내역");
            messages.Children.Add(running);clock.Start();
            parallelQuestion=new StackPanel{Visibility=Visibility.Collapsed};
            messages.Children.Add(parallelQuestion);
            parallelView=messages.Children.Cast<UIElement>().ToArray();Filter();
            FollowMessage(true);SyncControls();
            var file=Path.Combine(BaseDir,"대화기록","inbox",chat+".jsonl");
            if(File.Exists(file))File.Delete(file);
            var reply=(Map)await Rpc("ask",text,chat,textOnly,true);
            if(id==chat&&!closed){
                if(parallelLog!=null){
                    messages.Children.Remove(running);messages.Children.Remove(parallelQuestion);parallelLog.IsExpanded=false;
                    var count=TurnEvents(reply).Length;
                    if(((StackPanel)parallelLog.Content).Children.Count==0&&((StackPanel)parallelLog.Tag).Children.Count==1)messages.Children.Remove(parallelLog);
                    else parallelLog.Header=ElapsedLabel((long)elapsed.Elapsed.TotalSeconds)+" · "+(count>0?"실행 내역 "+count+"건":"작업 내역");
                }
                Add("assistant",Convert.ToString(reply["answer"]));ShowTurnResults(reply);status.Text="";
            }
        }catch(Exception err){
            if(!closed&&id==chat){
                if(parallelLog!=null){
                    if(((StackPanel)parallelLog.Content).Children.Count==0&&((StackPanel)parallelLog.Tag).Children.Count==1)messages.Children.Remove(parallelLog);
                    else {parallelLog.IsExpanded=false;parallelLog.Header=ElapsedLabel((long)elapsed.Elapsed.TotalSeconds)+" · 실행 내역";}
                }
                var note=err.Message.StartsWith("추가 확인이 필요한 요청")?"승인이 필요한 단계에서 멈췄어요. 다른 채팅의 예약은 유지됩니다.":err.Message;
                var notice=RequestFailure(note,window.TryFindResource("ActivityTemplate") as ControlTemplate);
                AutomationProperties.SetName(notice,RoomErrorGuide(note)[0]);
                messages.Children.Add(notice);
                status.Text="";FollowMessage(true);
            }
        }
        finally{ShowThinking(parallelLog,null);clock.Stop();messages.Children.Remove(running);if(parallelQuestion!=null)messages.Children.Remove(parallelQuestion);parallelQuestion=null;parallelQuestionId=null;parallelView=null;parallelLog=null;parallelWorker=null;parallelChat=null;parallelRequest=null;if(!closed){SyncControls();RenderQueue();RunQueue();}}
        if(!closed)try{await Refresh();}catch(Exception err){status.Text=err.Message;}
    }
    async Task SendCore(bool textOnly,string retryRequest,Action<Map> onResult,QueuedMessage pending=null){
        bool queued=pending!=null;
        if(loading||parallelChat==id||(busy&&!(CanSendAlongside&&(retryRequest==null||queued))))return;
        // 재시도는 입력창의 초안과 첨부를 읽거나 비우지 않는다.
        bool fromComposer=retryRequest==null;
        string draft=fromComposer?input.Text:retryRequest,attached=fromComposer?attachment:queued?pending.Attachment:"";
        submittedImage=attached.StartsWith(imagePrefix)?attached.Substring(imagePrefix.Length):"";
        submittedAttachment=submittedImage.Length==0?attached:"";
        submittedFiles=fromComposer?attachedFiles.ToArray():queued?pending.Files:new string[0];
        if(queued&&((submittedImage.Length>0&&!File.Exists(submittedImage))||submittedFiles.Any(x=>!File.Exists(x)))){
            status.Text="대기 중인 첨부 파일을 찾지 못했습니다. 요청을 수정해 주세요.";return;
        }
        string text=draft.Trim();if(text.Length+attached.Length+submittedFiles.Length==0)return;
        if(fromComposer&&!textOnly&&attached.Length==0&&submittedFiles.Length==0&&TryLocalCommand(text))return;
        if(text.Length+submittedAttachment.Length>12000){status.Text="입력과 첨부를 합쳐 12,000자 이내로 줄여 주세요.";return;}
        // 화면 조작은 에이전트가 직접 화면을 보고 처리하므로 대상 창을 미리 고르게 하지 않습니다(＋ 메뉴에서 고르는 것은 계속 가능).
        string newFolder=testRpc==null&&!prefs.chatFolders.ContainsKey(id)?(prefs.projectDir??""):null;
        webGrant="";
        if(!planning && !textOnly && Regex.IsMatch(text,@"웹에서|웹\s*검색|인터넷에서|검색해|검색해서|https?://",RegexOptions.IgnoreCase)){
            if(!prefs.webEnabled||prefs.webMode=="off"){status.Text="설정 → 일반에서 인터넷 사용을 켜세요.";return;}
            webGrant=text;
        }
        if(CanSendAlongside){await SendAlongside(text,textOnly,fromComposer);return;}
        if(!fromComposer){targetHandle=0;targetProcess=0;targetTitle="";}
        string sent=id;runChat=id;runTitle=Find<TextBlock>("ThreadTitle").Text;runStash=null; // 이 작업이 속한 채팅. 작업 중에 다른 채팅을 열어도 결과는 이 채팅 것입니다.
        sendGeneration++;lastRunText=text;busy=true;stopping=false;SyncControls();send.Content=SendGlyph(true);StartEscWatch();send.ToolTip="응답 중지";AutomationProperties.SetName(send,"응답 중지");
        status.Text="";
        if(fromComposer){input.Clear();attachment="";attachedFiles.Clear();RenderAttachList();}
        var otherFiles=submittedFiles.Where(x=>FileIcon(x)!="🖼").ToList();
        Add("user",text+(otherFiles.Count>0?(text.Length>0?"\n":"")+"📎 "+String.Join(", ",otherFiles.Select(Path.GetFileName)):""),false,submittedFiles.Concat(new[]{submittedImage}));
        BeginActivity();
        if(!planning&&!textOnly&&(text=="제미나이한테 코드 고치기"||text=="클로드한테 코드 고치기"||text=="지피티한테 코드 고치기"||text=="실패 진단 및 자동 수정"||text=="자가 수정 적용"))
            ShowRepairStage(text=="자가 수정 적용"?"수정 중":"진단 중");
        else Filter();
        var elapsed=Stopwatch.StartNew();var timer=new System.Windows.Threading.DispatcherTimer{Interval=TimeSpan.FromSeconds(1)};
        timer.Tick+=(s,e)=>UpdateActivityTime(elapsed);timer.Start();
        Find<Button>("ChangeChip").Visibility=Visibility.Collapsed;
        bool delivered=false;
        try{
            // 설정 저장과 node.exe 시작이 느려도 재시도 말풍선을 먼저 그릴 수 있게 한다.
            if(!fromComposer)await System.Windows.Threading.Dispatcher.Yield(System.Windows.Threading.DispatcherPriority.Loaded);
            if(closed)return;
            if(newFolder!=null){prefs.chatFolders[sent]=newFolder;if(folderComparer.Equals(newFolder,DefaultFolder))prefs.explicitProjects=(prefs.explicitProjects??new string[0]).Concat(new[]{sent}).Distinct().ToArray();SavePreferences();}
            try{File.Delete(InboxPath());}catch{}
            var reply=(Map)await Rpc("ask",text,sent,textOnly);timer.Stop();
            string outcome=TurnOutcome(reply,TurnEvents(reply));
            if(onResult!=null)onResult(reply);
            EndActivity(elapsed,outcome.Length>0?outcome:"응답");
            bool here=id==sent; // 작업이 끝난 지금도 그 채팅을 보고 있는지
            bool notifyWhenDone=prefs.notify && testRpc==null && (!window.IsActive||!here) && (outcome=="작업 완료" || outcome=="답변 완료");
            if(here){
            Add("assistant",(string)reply["answer"],reply.ContainsKey("retryable")&&Equals(reply["retryable"],true),null,reply.ContainsKey("image")?reply["image"] as string:null,reply.ContainsKey("sourceOutput")&&Equals(reply["sourceOutput"],true),null,reply.ContainsKey("undoManifest")?Convert.ToString(reply["undoManifest"]):null,CanDiagnose(reply));delivered=true;status.Text="";
            ShowTurnResults(reply);
            }else{
                // 다른 채팅을 보는 중에 끝났습니다. 답은 그 채팅 기록에 저장돼 있으니, 보고 있는 채팅에는 그리지 않고 알리기만 합니다.
                delivered=true;runStash=null;status.Text="다른 채팅("+(runTitle??"")+")의 작업이 끝났어요. 목록에서 그 채팅을 누르면 결과를 볼 수 있어요.";
            }
            if(notifyWhenDone)System.Media.SystemSounds.Asterisk.Play();
            // 작업이 끝나는 순간에 들어와서 반영되지 못한 '지금 보내기'는 대기열 맨 앞으로 되돌립니다.
            if(here&&reply.ContainsKey("late")&&reply["late"] is object[]){var lateList=((object[])reply["late"]).Select(lateObj=>Convert.ToString(lateObj)).Where(lateText=>lateText.Length>0).ToList();for(int lateIndex=lateList.Count-1;lateIndex>=0;lateIndex--)queue.Insert(0,new QueuedMessage(lateList[lateIndex]));if(lateList.Count>0)status.Text="작업이 끝나는 순간에 보낸 메시지 "+lateList.Count+"개는 대기열로 옮겼어요.";}
        }
        catch(Exception x){if(closed)return;if(!delivered){
                if(!stopping){
                    CrashLog("요청 처리",x);
                    string reason=x.Message;
                    if(reason.IndexOf("CUDA error",StringComparison.OrdinalIgnoreCase)>=0)
                        reason="GPU 초기화에 실패해 모델을 실행하지 못했어요.";
                    else if(reason.Contains("응답 실패") || reason.Contains("llama-server") || reason.Contains("{\"error\""))
                        reason="모델이 응답하지 못했어요. 자세한 내용은 앱 오류 로그에서 확인할 수 있어요.";
                    if(activeLines!=null)LogLine(activeLines,CleanFailure(reason));
                    if(activeLog!=null)RunInsertAfterLog(RequestFailure(x.Message,window.TryFindResource("ActivityTemplate") as ControlTemplate));
                    else if(id==sent)status.Text=RoomErrorGuide(reason)[0];
                }
                EndActivity(elapsed,stopping?"응답 중지":"작업 중단");
                if(fromComposer && !stopping && id==sent && input.Text.Length==0 && attachedFiles.Count==0 && attachment.Length==0){
                    input.Text=draft;attachment=attached;attachedFiles.AddRange(submittedFiles);RenderAttachList();input.CaretIndex=input.Text.Length;
                }
            }
            if(stopping)status.Text="응답을 중지했어요. 작업 내역은 저장되어 있어요.";
            else if(!delivered&&id!=sent)status.Text="다른 채팅("+(runTitle??"")+")의 작업이 중단됐어요. 목록에서 그 채팅을 누르면 내역을 볼 수 있어요.";
            else if(!delivered&&!fromComposer)status.Text="다시 시도하지 못했어요. 작업 내역을 확인해 주세요.";
        }
        finally{timer.Stop();StopEscWatch();HideAsk(null);if(stopping){
            if(id==sent)queuePaused=queue.Count>0;
            else if(drafts.ContainsKey(sent)){drafts[sent].Paused=true;readyChats.Remove(sent);}
        }if(courseHidden&&courseTray!=null&&!closed)courseTray.ShowBalloonTip(3500,"PPADA 에이전트","강의 작업이 끝났습니다. 클릭해 결과를 확인하세요.",System.Windows.Forms.ToolTipIcon.Info);
        busy=false;stopping=false;runChat=null;if(repairStage!=null){repairStage=null;repairCodeRows=null;repairCodePanel=null;}runStash=null;if(!closed)Filter();targetHandle=0;targetProcess=0;targetTitle="";SyncControls();if(window.IsActive)input.Focus();RenderQueue();RunQueue();if(syncWorkPane!=null)syncWorkPane();}
                if(!delivered&&!busy&&!closed&&id==sent&&testRpc==null){
                    try{
                        var history=(object[])await Rpc("load");
                        var last=history.OfType<Map>().LastOrDefault();
                        if(!busy&&!closed&&id==sent&&last!=null&&Equals(last["role"],"assistant")&&Flag(last,"interrupted",true)
                           &&history.OfType<Map>().Count(m=>Equals(m["role"],"assistant"))==messages.Children.OfType<AnswerBorder>().Count()+1)
                            Add("assistant",Convert.ToString(last["content"]),false,null,null,false,last.ContainsKey("createdAt")?Convert.ToString(last["createdAt"]):null,null,true);
                    }catch(Exception readError){CrashLog("중단 기록 표시",readError);}
                }
        // 채팅 목록 갱신 중에도 방금 받은 답변을 바로 다시 시도할 수 있게 한다.
        try{await Refresh();}catch(Exception refreshError){if(!closed)CrashLog("응답 후 채팅 목록",refreshError);}
    }
    // 예상 못한 오류가 나도 앱이 꺼지지 않게 막고, 원인을 작업로그\앱오류.log 에 남깁니다.

    internal static void ShowFault(Window owner,Exception err,string title){
        string tip="작업이 완료되지 않았습니다. 아래 원인을 확인해 주세요.";
        if(err is UnauthorizedAccessException)tip="접근 권한이 없습니다. 권한이 있는 위치를 선택하세요.";
        else if(err is FileNotFoundException||err is DirectoryNotFoundException)tip="원본 위치를 확인하고 파일을 다시 선택하세요.";
        else if(err is IOException)tip="파일 사용 여부와 저장 공간을 확인하세요.";
        else if(title=="사진 열기")tip="파일이 손상됐거나 지원하지 않는 형식일 수 있습니다. 다른 사진을 선택하세요.";
        else if(title=="개인 설정 가져오기")tip="이 앱에서 내보낸 64,000바이트 이하의 JSON 파일을 선택하세요.";
        else if(title=="플러그인 다시 추가")tip="플러그인 연결 상태를 확인한 뒤 다시 시도하세요.";
        else if(title=="확장 관리")tip="선택한 브라우저가 설치되어 있는지 확인하세요.";
        else if(title=="앱 시작"||title=="화면 처리")tip="작업로그 폴더의 앱오류.log에서 발생 시각과 원인을 확인하세요.";
        CardNotice.Show(owner,tip+"\n\n"+CleanFailure(err.Message),title);
    }
    static void CrashLog(string where,Exception e){
        try{string dir=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"작업로그");Directory.CreateDirectory(dir);
            File.AppendAllText(Path.Combine(dir,"앱오류.log"),DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")+" ["+where+"] "+CleanFailure(e.ToString())+"\r\n\r\n",new UTF8Encoding(false));}catch{}
    }
    internal static void RunApplication(){
        var app=new Application();
        app.DispatcherUnhandledException+=(s,e)=>{CrashLog("화면",e.Exception);e.Handled=true;
            try{ShowFault(null,e.Exception,"화면 처리");}catch{}};
        AppDomain.CurrentDomain.UnhandledException+=(s,e)=>CrashLog("앱",e.ExceptionObject as Exception??new Exception(Convert.ToString(e.ExceptionObject)));
        System.Threading.Tasks.TaskScheduler.UnobservedTaskException+=(s,e)=>{CrashLog("작업",e.Exception);e.SetObserved();};
        try{app.Run(new DesktopChat().window);}catch(Exception e){CrashLog("시작",e);ShowFault(null,e,"앱 시작");}
    }
}

static class DesktopLauncher {
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h,int cmd);
    // 2026-12-09 빌드 오류 수정: Main에서 부르는 RestoreCursorAtStart가 정의되지 않아 앱 빌드가 실패했습니다.
    // 에이전트가 컴퓨터 조작 중 커서를 바꿔 둔 채 앱이 꺼졌을 수 있으니, 앱을 켤 때 Windows 기본 커서 모양을 다시 불러옵니다(SPI_SETCURSORS).
    [System.Runtime.InteropServices.DllImport("user32.dll",SetLastError=true)] static extern bool SystemParametersInfo(uint action,uint param,IntPtr value,uint winIni);
    static void RestoreCursorAtStart(){try{SystemParametersInfo(0x0057,0,IntPtr.Zero,0);}catch{}}
    internal static System.Threading.EventWaitHandle restore;
    static System.Threading.Mutex single;
    // The Claude CLI invokes BROWSER with its own loopback sign-in link.
    // Return that link to the waiting desktop session before the single-instance check.
    static bool RoomBrowserHook(){
        var key=Environment.GetEnvironmentVariable("PPADA_CLAUDE_BROWSER");
        if(key==null)return false;
        var args=Environment.GetCommandLineArgs();
        if(!Regex.IsMatch(key,"^[0-9a-f]{32}$")||args.Length!=2||args[1].Length>8192)return true;
        try{
            using(var pipe=new System.IO.Pipes.NamedPipeClientStream(".","GemmaRoomOAuth-"+key,System.IO.Pipes.PipeDirection.Out,System.IO.Pipes.PipeOptions.None,System.Security.Principal.TokenImpersonationLevel.Identification)){
                pipe.Connect(3000);
                byte[] data=Encoding.UTF8.GetBytes(args[1]+"\n");
                pipe.Write(data,0,data.Length);
            }
        }catch(IOException){}catch(TimeoutException){}
        return true;
    }

    [STAThread] static void Main(){
        if(RoomBrowserHook())return;
        // 같은 폴더의 앱이 이미 켜져 있으면 새 창을 만들지 않고 기존 창을 앞으로 가져옵니다.
        // (두 번 켜지면 이전 작업이 화면과 끊긴 채 뒤에서 계속 도는 문제가 생깁니다.)
        bool created;
        string key="LocalGemmaDesktop-"+Convert.ToBase64String(System.Security.Cryptography.SHA1.Create().ComputeHash(Encoding.UTF8.GetBytes(AppDomain.CurrentDomain.BaseDirectory.ToLowerInvariant()))).Replace('/','_').Replace('+','-');
        single=new System.Threading.Mutex(true,key,out created);
        if(created)restore=new System.Threading.EventWaitHandle(false,System.Threading.EventResetMode.AutoReset,key+"-restore");
        if(!created){
            try{using(var signal=System.Threading.EventWaitHandle.OpenExisting(key+"-restore")){signal.Set();return;}}catch(System.Threading.WaitHandleCannotBeOpenedException){}
            try{
                var me=Process.GetCurrentProcess();
                foreach(var p in Process.GetProcessesByName(me.ProcessName)){
                    if(p.Id==me.Id||p.MainWindowHandle==IntPtr.Zero)continue;
                    ShowWindow(p.MainWindowHandle,9);SetForegroundWindow(p.MainWindowHandle);break;
                }
            }catch{}
            return;
        }
        RestoreCursorAtStart();
        // Set the WPF options before the first WPF object or window is created.
        AppContext.SetSwitch("Switch.System.Windows.DoNotScaleForDpiChanges",false);
        AppContext.SetSwitch("Switch.System.Windows.DoNotUsePresentationDpiCapabilityTier2OrGreater",false);
        DesktopChat.RunApplication();
    }
}



