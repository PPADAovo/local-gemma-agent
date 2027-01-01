using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Input;
using Microsoft.Win32;
using Map=System.Collections.Generic.Dictionary<string,object>;

partial class DesktopChat {
    Action selectFile;
    bool planning,archiveView;
    string permission="auto";
    long targetHandle;
    int targetProcess;
    string targetTitle="";
    bool SelectNamedWindow(string goal){
        var matches=new List<Tuple<long,int,string>>();
        var root=System.Windows.Automation.AutomationElement.RootElement;
        foreach(System.Windows.Automation.AutomationElement el in root.FindAll(System.Windows.Automation.TreeScope.Children,System.Windows.Automation.Condition.TrueCondition)){
            try{var w=el.Current;if(w.ProcessId==Process.GetCurrentProcess().Id || w.NativeWindowHandle==0 || String.IsNullOrWhiteSpace(w.Name))continue;
                string process=Process.GetProcessById(w.ProcessId).ProcessName.ToLowerInvariant();
                string alias=process=="notepad"?"메모장":process=="mspaint"?"그림판":process=="chrome"?"크롬":process=="msedge"?"엣지":process=="calculatorapp"?"계산기":null;
                if((alias!=null && goal.Contains(alias)) || (w.Name.Length>=3 && goal.IndexOf(w.Name,StringComparison.OrdinalIgnoreCase)>=0))
                    matches.Add(Tuple.Create((long)w.NativeWindowHandle,w.ProcessId,w.Name));
            }catch(System.Windows.Automation.ElementNotAvailableException){}catch(ArgumentException){}catch(InvalidOperationException){}
        }
        if(matches.Count!=1)return false;targetHandle=matches[0].Item1;targetProcess=matches[0].Item2;targetTitle=matches[0].Item3;return true;
    }
    bool PickInputWindow(){
        var candidates=new List<Process>();
        foreach(var p in Process.GetProcesses()){
            try{if(p.Id!=Process.GetCurrentProcess().Id && p.MainWindowHandle!=IntPtr.Zero && !String.IsNullOrWhiteSpace(p.MainWindowTitle))candidates.Add(p);}catch(InvalidOperationException){}
        }
        var dialog=new CardWindow{Owner=window,Title="마우스·키보드 대상 창",Width=520,Height=380,WindowStartupLocation=WindowStartupLocation.CenterOwner};
        var layout=new DockPanel{Margin=new Thickness(14)};
        var list=new ListBox();
        foreach(var p in candidates.OrderBy(p=>p.ProcessName))list.Items.Add(new ListBoxItem{Content=p.MainWindowTitle+"  ·  "+p.ProcessName,Tag=p});
        var choose=new Button{Content="이 창 조작",IsDefault=true,IsEnabled=false,Margin=new Thickness(0,8,0,0)};
        list.SelectionChanged+=(s,e)=>choose.IsEnabled=list.SelectedItem!=null;
        choose.Click+=(s,e)=>dialog.DialogResult=true;
        DockPanel.SetDock(choose,Dock.Bottom);layout.Children.Add(choose);layout.Children.Add(list);dialog.Content=layout;
        if(dialog.ShowDialog()!=true)return false;
        var selected=(Process)((ListBoxItem)list.SelectedItem).Tag;
        selected.Refresh();
        if(selected.HasExited||selected.MainWindowHandle==IntPtr.Zero){status.Text="선택한 창이 닫혔습니다.";return false;}
        targetProcess=selected.Id;targetHandle=selected.MainWindowHandle.ToInt64();targetTitle=selected.MainWindowTitle;
        status.Text="다음 요청의 조작 대상 · "+targetTitle;input.Focus();return true;
    }
    MenuItem Entry(ItemsControl menu,string label,Func<Task> run,string tip="",string shortcut="",bool chatMenu=false){
        var item=new MenuItem{Header=label,IsEnabled=run!=null,InputGestureText=shortcut,ToolTip=tip.Length==0?null:tip,Padding=new Thickness(10,6,10,6)};
        ToolTipService.SetShowOnDisabled(item,true);
        if(run!=null)item.Click+=async(s,e)=>{e.Handled=true;try{
            if(loading){status.Text="대화를 불러오는 중입니다. 잠시 후 다시 시도해 주세요.";return;}
            if(busy&&!chatMenu)return;
            await run();
        }catch(Exception x){status.Text=x.Message;}};
        menu.Items.Add(item);return item;
    }
    void Description(MenuItem item,string label,string description){
        var lines=new StackPanel();lines.Children.Add(new TextBlock{Text=label});lines.Children.Add(new TextBlock{Text=description,Foreground=Brushes.DimGray,FontSize=13,Margin=new Thickness(0,2,0,1)});item.Header=lines;
        System.Windows.Automation.AutomationProperties.SetName(item,label);
    }
    Func<Task> Do(Action fn){return ()=>{fn();return Task.CompletedTask;};}
    ContextMenu Panel(Button anchor,double width){
        var menu=new ContextMenu{PlacementTarget=anchor,Placement=PlacementMode.Top,MinWidth=width,MaxHeight=Math.Max(240,window.ActualHeight-170),VerticalOffset=-6};
        // 길어서 굴리는 메뉴도 왼쪽 목록과 같은 얇은 막대를 씁니다.
        var side=Find<Border>("PanelSide");var bars=side==null?null:side.Resources[typeof(ScrollBar)] as Style;
        if(bars!=null)menu.Resources[typeof(ScrollBar)]=bars;
        return menu;
    }
    void ForgetVisit(string chat){
        for(int i=trail.Count-1;i>=0;i--){
            if(trail[i]!=chat)continue;
            trail.RemoveAt(i);
            if(i<=trailIndex)trailIndex--;
        }
    }
    async Task Navigate(int direction){
        int next=trailIndex+direction;
        if(busy||loading||next<0||next>=trail.Count)return;
        trailIndex=next;
        await Open(trail[next]);input.Focus();
    }
    void BindChatKeys(){
        search.PreviewKeyDown+=async(s,e)=>{
            if(e.Key==Key.Escape){e.Handled=true;search.Clear();search.Visibility=Visibility.Collapsed;input.Focus();return;}
            if(e.Key!=Key.Enter||busy||loading)return;
            e.Handled=true;
            string term=search.Text.Trim();
            try{if(term!=appliedSearch)await Refresh();}catch(Exception x){status.Text=x.Message;return;}
            if(term!=appliedSearch||!search.IsKeyboardFocusWithin)return;
            var first=Find<ListBox>("Pinned").Items.Cast<ListBoxItem>().Concat(chats.Items.Cast<ListBoxItem>()).FirstOrDefault();
            if(first!=null){await Open((string)first.Tag);input.Focus();}
        };
        window.PreviewKeyDown+=async(s,e)=>{
            if(imageEditorOpen)return; // 사진 편집 중에는 대화 이동 등 메인 단축키를 쉬어요.
            if(e.Key==Key.Escape && Find<Border>("InfoPane").IsVisible){e.Handled=true;SetInfoVisible(false);return;}
            var navKey=e.Key==Key.System?e.SystemKey:e.Key;
            if(Keyboard.Modifiers==ModifierKeys.Alt && (navKey==Key.Left || navKey==Key.Right)){
                e.Handled=true;await Navigate(navKey==Key.Left?-1:1);return;
            }
            if(!history.Any(x=>(string)x["id"]==SelectedThread))return;
            var mods=Keyboard.Modifiers;
            string label=mods==(ModifierKeys.Alt|ModifierKeys.Control)?(navKey==Key.R?"이름 변경":navKey==Key.P?(pins.Contains(SelectedThread)?"고정 해제":"고정"):null):
                mods==(ModifierKeys.Control|ModifierKeys.Shift)?(navKey==Key.U?"읽":navKey==Key.A?((bool)history.First(x=>(string)x["id"]==SelectedThread)["archived"]?"보관 해제":"보관"):null):null;
            if(label==null)return;e.Handled=true;
            var row=history.First(x=>(string)x["id"]==SelectedThread);
            var entry=RowMenu(row).Items.OfType<MenuItem>().FirstOrDefault(x=>((string)x.Header).StartsWith(label,StringComparison.Ordinal));
            if(entry!=null)entry.RaiseEvent(new RoutedEventArgs(MenuItem.ClickEvent));
            await Task.CompletedTask;
        };
    }
    void Heading(ItemsControl panel,string text){var header=new MenuItem{Header=text,IsEnabled=false,FontSize=13};panel.Items.Add(header);}
    void AccessMenu(){
        var panel=Panel(Find<Button>("Access"),330);
        Heading(panel,"에이전트 작업은 어떻게 승인할까요?");
        string[] keys=AccessModes.Keys,names=AccessModes.Names,descs=AccessModes.Descs;
        for(int i=0;i<keys.Length;i++){
            string key=keys[i];string chip=names[i];
            var item=Entry(panel,names[i],Do(()=>{permission=key;Find<Button>("Access").Content=chip;try{prefs.approval=key;prefs.fullAccess=key=="full";SavePreferences();}catch{}LivePermission(key,chip);}),descs[i]);
            item.IsChecked=permission==key;
            Description(item,names[i],descs[i]);
        }
        panel.IsOpen=true;
    }
    // 2026-12-10 사용자 요청("답변 중에 권한 바꿀 수 있게, 바꾸면 그에 맞게 이어서"): 작업 중이면 우편함에 새 권한을 적어
    // 에이전트가 1초 안에 이 작업의 권한을 바꾸고, 모델에게도 바뀐 권한을 알려 이어서 진행하게 합니다.
    void LivePermission(string key,string chip){
        if(!busy||worker==null||stopping)return;
        try{
            string f=InboxPath();System.IO.Directory.CreateDirectory(System.IO.Path.GetDirectoryName(f));
            string at=DateTime.Now.ToString("o");
            System.IO.File.AppendAllText(f,json.Serialize(new{permission=key,at})+"\n"+json.Serialize(new{text="(앱에서 승인 방식을 '"+chip+"'(으)로 바꿨습니다. 지금 단계부터 이 승인 방식에 맞게 이어서 진행하세요.)",at})+"\n",new System.Text.UTF8Encoding(false));
            status.Text="승인 방식을 '"+chip+"'(으)로 바꿨습니다 · 진행 중인 작업에 바로 반영합니다.";
        }catch(Exception x){status.Text="진행 중인 작업에 권한 변경을 알리지 못했습니다: "+x.Message;}
    }
    void AddAttachmentOptions(MenuItem panel){


        
        Entry(panel,"마우스·키보드 대상 창 선택",Do(()=>PickInputWindow()));
        if(targetHandle!=0)Entry(panel,"대상 창 선택 해제",Do(()=>{targetHandle=0;targetProcess=0;targetTitle="";status.Text="";}));
        var files=new MenuItem{Header="다른 첨부"};panel.Items.Add(files);
        Entry(files,"글·코드 파일의 내용만 넣기",Do(selectFile));Entry(files,"폴더 안의 파일 이름만 넣기",Do(()=>{{var d=new CardPicker{Folder=true};if(d.ShowDialog(window)==true){
            attachment="\n\n첨부 폴더 "+Path.GetFileName(d.FileName)+"\n"+String.Join("\n",Directory.EnumerateFileSystemEntries(d.FileName).Take(100).Select(Path.GetFileName));SyncControls();}}}));
        Entry(panel,"화면 캡처 첨부",async()=>{
            string file=ImagePath();
            var info=new ProcessStartInfo("powershell.exe","-NoProfile -ExecutionPolicy Bypass -File \""+Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"native-actions.ps1")+"\" capture \""+file+"\""){UseShellExecute=false,CreateNoWindow=true};
            using(var process=Process.Start(info)){await Task.Run(()=>process.WaitForExit());if(process.ExitCode!=0)throw new IOException("화면 캡처 실패");}
            attachment=imagePrefix+file;SyncControls();
        });
    }
    async void AddMenu(){
        var frame=Find<Border>("ComposerFrame");
        var menu=Panel(attach,Math.Max(160,frame.ActualWidth+16));
        menu.PlacementTarget=frame;
        menu.HorizontalOffset=-8;
        menu.VerticalOffset=5;
        menu.MaxHeight=Math.Min(340,Math.Max(180,window.ActualHeight-160));
        menu.Style=(Style)window.FindResource(typeof(ContextMenu));
        Action<string> section=label=>menu.Items.Add(new TextBlock{Text=label,Foreground=Tone(140),FontSize=12,Margin=new Thickness(7,4,0,4)});
        Func<string,string,string,Action,MenuItem> row=(icon,label,hint,action)=>{
            var item=new MenuItem{Height=28,Padding=new Thickness(4,2,4,2)};
            var line=new StackPanel{Orientation=Orientation.Horizontal};
            line.Children.Add(new TextBlock{Text=icon,Width=22,Foreground=Tone(95)});
            line.Children.Add(new TextBlock{Text=label});
            line.Children.Add(new TextBlock{Text=hint,Foreground=Tone(160),Margin=new Thickness(8,0,0,0)});
            item.Header=line;
            System.Windows.Automation.AutomationProperties.SetName(item,label);
            if(action!=null)item.Click+=(sender,args)=>{args.Handled=true;try{action();}catch(Exception ex){status.Text=ex.Message;}};
            menu.Items.Add(item);
            return item;
        };
        Action<string> insert=value=>{input.SelectedText=value;input.CaretIndex=input.SelectionStart+input.SelectionLength;input.Focus();};
        section("추가");
        row("📎","파일 및 폴더","",PickFiles);
        var options=row("▣","화면과 창","화면 캡처, 조작할 창 고르기",null);
        AddAttachmentOptions(options);
        row("◎","목표","계속 추구할 목표를 설정합니다",()=>insert("목표: "));
        row("♧","계획 모드",planning?"계획 모드 끄기":"계획 모드 켜기",()=>{planning=!planning;status.Text=planning?"계획 모드 · 도구 실행 없이 답합니다.":"";}).IsEnabled=!busy;
        row("〽","스케치","스케치 그리기",Sketch);
        section("플러그인");
        menu.IsOpen=true;
        try{
            var catalog=(Map)await Rpc("pluginManager",json.Serialize(new{tab="플러그인"}));
            if(!menu.IsOpen)return;
            foreach(var plugin in ((object[])catalog["rows"]).Cast<Map>()){
                string name=Convert.ToString(plugin["name"]);
                var item=row("◇",name,Convert.ToString(plugin["description"]),()=>insert("@"+name+" "));
                string icon=Path.Combine(BaseDir,"plugin-icons",Convert.ToString(plugin["slug"])+".png");
                if(File.Exists(icon)){
                    var line=(StackPanel)item.Header;
                    line.Children.RemoveAt(0);
                    line.Children.Insert(0,new Image{Source=new BitmapImage(new Uri(icon)),Width=15,Height=15,Margin=new Thickness(0,0,7,0)});
                }
                item.IsEnabled=Equals(plugin["enabled"],true);
            }
        }catch(Exception ex){if(menu.IsOpen)status.Text=ex.Message;}
    }
    string ImagePath(){var folder=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"작업공간","첨부");Directory.CreateDirectory(folder);return Path.Combine(folder,Guid.NewGuid()+".png");}
    void Sketch(){
        var d=new CardWindow{Owner=window,Title="스케치",Width=580,Height=440,WindowStartupLocation=WindowStartupLocation.CenterOwner};
        var layout=new DockPanel();var bar=new StackPanel{Orientation=Orientation.Horizontal};
        var canvas=new InkCanvas{Background=Brushes.White};var clear=new Button{Content="지우기"};var use=new Button{Content="스케치 첨부"};
        clear.Click+=(s,e)=>{if(canvas.Strokes.Count>0 && ConfirmRemoval(d,"스케치를 지울까요?","지금 그린 선을 모두 지웁니다.","스케치 지우기"))canvas.Strokes.Clear();};use.Click+=(s,e)=>{if(canvas.Strokes.Count==0)return;
            var bitmap=new RenderTargetBitmap((int)canvas.ActualWidth,(int)canvas.ActualHeight,96,96,PixelFormats.Pbgra32);
            bitmap.Render(canvas);var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(bitmap));var path=ImagePath();
            using(var file=File.Create(path))encoder.Save(file);attachment=imagePrefix+path;SyncControls();d.DialogResult=true;};
        bar.Children.Add(clear);bar.Children.Add(use);DockPanel.SetDock(bar,Dock.Bottom);layout.Children.Add(bar);layout.Children.Add(canvas);d.Content=layout;d.ShowDialog();
    }
    string Prompt(string title,string value){
        var d=new CardWindow{Owner=window,Title=title,Width=410,Height=215,ResizeMode=ResizeMode.NoResize,WindowStartupLocation=WindowStartupLocation.CenterOwner};
        var panel=new StackPanel{Margin=new Thickness(16)};var field=new TextBox{Text=value,Padding=new Thickness(6)};var ok=new Button{Content="저장",Margin=new Thickness(0,9,0,0),IsDefault=true};
        ok.Click+=(s,e)=>{if(field.Text.Trim().Length>0)d.DialogResult=true;};panel.Children.Add(field);panel.Children.Add(ok);d.Content=panel;d.Loaded+=(s,e)=>{field.Focus();field.SelectAll();};
        return d.ShowDialog()==true?field.Text.Trim():null;
    }
    async Task<Map> Modify(string chat,string action,string value=""){
        if(RunningChat(chat) && action!="fork")throw new InvalidOperationException("작업 중인 대화는 작업이 끝난 뒤 변경할 수 있어요.");
        var reply=(Map)await Rpc("manage",json.Serialize(new{action,value}),chat);
        if(action=="delete"||action=="archived"&&value=="true"){
            openRooms.Remove(chat);roomWake.Remove(chat);
            ClearCycle(chat);KeepGoal(chat,"");roomGoals.Remove(chat);
            if(action=="delete"){
                RemoveRoomWait(chat);
                if(File.Exists(PausedPath(chat)))File.Delete(PausedPath(chat));
                bool changed=prefs.roomReview.Remove(chat);
                if(prefs.roomParticipants.Remove(chat))changed=true;
                if(prefs.roomPersonas!=null&&prefs.roomPersonas.Remove(chat))changed=true;
                for(int i=0;i<3;i++)changed|=prefs.roomPausedSlots.Remove(chat+"/"+i);
                if(prefs.roomCliApproval!=null)changed|=prefs.roomCliApproval.Remove(chat);
                if(prefs.roomOrder.Remove(chat)||changed)SaveRoomPreferences();
            }
            cliAccess.Remove(chat);roomQuestions.Remove(chat);roomSourceMessages.Remove(chat);if(action=="delete")prefs.roomSharedFolders.Remove(chat);
            roomModes.Remove(chat);
            foreach(var mode in lastRooms.Where(pair=>pair.Value==chat).Select(pair=>pair.Key).ToArray())lastRooms.Remove(mode);
            if(roomId==chat){roomId=null;aiRoom=null;if(railName=="AI 채팅방")CloseRailPage();}
        }
        await Refresh();return reply;
    }
    bool copyingChat;
    async Task CopyEntireChat(string chat){
        if(copyingChat || String.IsNullOrEmpty(chat))return;
        copyingChat=true;
        var button=Find<Button>("CopyChat");
        var original=button.Content;
        try{
            var text=await Transcript(chat);
            if(String.IsNullOrWhiteSpace(text)){status.Text="복사할 대화가 없습니다.";return;}
            Clipboard.SetText(text);
            button.Content="\uE73E";
            await Task.Delay(1200);
        }catch(System.Runtime.InteropServices.COMException){
            status.Text="클립보드가 사용 중입니다. 다시 복사해 주세요.";
        }catch(Exception){status.Text="대화를 불러오지 못해 복사하지 못했습니다.";}
        finally{button.Content=original;copyingChat=false;}
    }
    async Task<string> Transcript(string chat){
        var turns=(object[])await Rpc("load","",chat);return String.Join("\n\n",turns.Cast<Map>().Select(m=>((string)m["role"]=="user"?"사용자":"PPADA 에이전트")+"\n"+m["content"]));
    }
    void Separate(string chat){var extra=new DesktopChat(true,chat);extra.window.Show();extra.window.Activate();}
    // ── 자가 시험(2026-12-11) ──────────────────────────────────────────────────
    // 작업로그\자가시험-요청.txt 가 생기면(내용에 switch / alarm), 보이지 않는 시험용 채팅 화면에서 시험하고 결과를 작업로그\자가시험-결과.txt 에 적습니다.
    // 사용자가 보는 화면·마우스·키보드는 건드리지 않습니다. switch 는 가짜 응답으로 "작업 중 채팅 바꾸기"를, alarm 은 진짜 에이전트로 "컴퓨터 알람"을 확인합니다.
    void BindSelfTest(){
        string dir=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"작업로그");
        string ask=Path.Combine(dir,"자가시험-요청.txt"),answer=Path.Combine(dir,"자가시험-결과.txt");
        bool running=false;
        var timer=new System.Windows.Threading.DispatcherTimer{Interval=TimeSpan.FromSeconds(3)};
        timer.Tick+=async(s,e)=>{
            if(running||closed||!File.Exists(ask))return;
            running=true;
            var log=new System.Text.StringBuilder();
            try{
                string wantText=File.ReadAllText(ask);File.Delete(ask);
                var want=new HashSet<string>(wantText.Split(new[]{' ','\n','\r','\t',','},StringSplitOptions.RemoveEmptyEntries));
                log.AppendLine("시작 "+DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")+" · 앱 파일 "+File.GetLastWriteTime(System.Reflection.Assembly.GetExecutingAssembly().Location).ToString("yyyy-MM-dd HH:mm:ss"));
                if(want.Contains("switch"))await SelfTestSwitch(log);
                if(want.Contains("wevity")){
                    if(busy||loading||planning)log.AppendLine("SKIP 위비티 조회");
                    else{
                        var t=new DesktopChat(true);
                        try{
                            t.loading=false;
                            foreach(string query in new[]{"크롬에서 위비티 AI 공모전 검색해봐","위비티 AI 공모전 검색해봐"}){
                                var reply=(Map)await t.Rpc("ask",query,t.id);
                                string webAnswer=Convert.ToString(reply["answer"]);
                                log.AppendLine((Equals(reply["complete"],true)&&webAnswer.Contains("위비티 검색 결과")?"PASS ":"FAIL ")+query+" "+webAnswer.Substring(0,Math.Min(webAnswer.Length,360)));
                            }
                        }finally{EndSelfTest(t);}
                    }
                }
                if(want.Contains("quiz"))await SelfTestQuiz(log);
                if(want.Contains("quizlive")){
                    if(busy)log.AppendLine("SKIP 실제 풀이 시험: 지금 다른 작업이 돌고 있어 끼어들지 않았습니다.");
                    else await SelfTestQuizLive(log);
                }
                if(want.Contains("gemini-room-search")){
                    if(busy||loading||planning||activeRooms.Count>0||!prefs.webEnabled||prefs.webMode!="always")
                        log.AppendLine("SKIP Gemini 회의실 검색 · 작업 중 또는 공개 검색 꺼짐");
                    else{
                        const string query="유튜브에서 Blender Foundation introduction tutorial 검색어로 검색해 첫 화면에서 확인한 영상 하나의 제목과 URL을 알려줘.";
                        var run=new RoomRun();
                        string probeKey=Guid.NewGuid().ToString();
                        var reply=await RequestRoomAnswer("Gemini",query,probeKey,new string[0],true,false,true,"","","",query,false,false,r=>{},
                            publicSearchRequest:query,searchRun:run);
                        bool read=!reply.Item2&&run.VideoQueries.Count==1;
                        log.AppendLine((read?"PASS ":"FAIL ")+"Gemini 회의실 공개 검색 · 검색 기록 "+run.VideoQueries.Count+"건");
                        try{Directory.Delete(Path.Combine(BaseDir,"대화기록","첨부",probeKey),false);}
                        catch(IOException){}catch(UnauthorizedAccessException){}
                    }
                }
                if(want.Contains("gemini-web")){
                    if(busy||loading||planning)log.AppendLine("SKIP Gemini 웹 · 다른 작업 중");
                    else{
                        var reply=(Map)await Rpc("geminiWebProbe","",Guid.NewGuid().ToString());
                        string problem=ReviewField(reply,"error");
                        log.AppendLine((Equals(reply["ok"],true)?"PASS ":"FAIL ")+"Gemini 한도 전환 · 웹 산술 응답 대조 "+problem);
                    }
                }
                if(want.Contains("alarm")){
                    if(busy)log.AppendLine("SKIP 알람 시험: 지금 다른 작업이 돌고 있어 끼어들지 않았습니다.");
                    else await SelfTestAlarm(log);
                }
            }catch(Exception x){log.AppendLine("FAIL 시험 중 예외: "+x);}
            log.AppendLine("끝 "+DateTime.Now.ToString("HH:mm:ss"));
            try{File.WriteAllText(answer,log.ToString(),new System.Text.UTF8Encoding(false));}catch{}
            running=false;
        };
        timer.Start();
        window.Closed+=(s,e)=>timer.Stop();
    }
    // ── 자가 시험: 이름으로 고르기·누르기(ui_steps) ── 진짜 Chrome 창에 연습용 6문항 퀴즈(tests\ui-quiz.html)를 작은 앱 창으로 띄우고,
    // 모델 없이 에이전트의 ui_steps만 실행해 ① 6쪽을 모두 읽는지 ② 정답 6개를 한 번에 고르는지 ③ 제출은 누르지 않는지 확인합니다.
    // 퀴즈 쪽은 고른 답을 창 제목(QUIZTEST a=…)에 적으므로, 고르는 방법과 무관하게 실제 선택 결과를 창 제목으로 검증합니다.
    [System.Runtime.InteropServices.DllImport("user32.dll",CharSet=System.Runtime.InteropServices.CharSet.Unicode,EntryPoint="FindWindowW")] static extern IntPtr TestFindWindow(string cls,string title);
    [System.Runtime.InteropServices.DllImport("user32.dll",EntryPoint="PostMessageW")] static extern bool TestPostMessage(IntPtr h,uint msg,IntPtr w,IntPtr l);
    [System.Runtime.InteropServices.DllImport("user32.dll",EntryPoint="GetWindowThreadProcessId")] static extern uint TestWindowPid(IntPtr h,out uint pid);
    [System.Runtime.InteropServices.DllImport("user32.dll",CharSet=System.Runtime.InteropServices.CharSet.Unicode,EntryPoint="GetWindowTextW")] static extern int TestWindowText(IntPtr h,System.Text.StringBuilder text,int max);
    [System.Runtime.InteropServices.DllImport("user32.dll",EntryPoint="GetForegroundWindow")] static extern IntPtr TestForeground();
    [System.Runtime.InteropServices.DllImport("user32.dll",EntryPoint="SetForegroundWindow")] static extern bool TestSetForeground(IntPtr h);
    static string TestTitle(IntPtr h){var b=new System.Text.StringBuilder(300);TestWindowText(h,b,300);return b.ToString();}
    async Task SelfTestQuiz(System.Text.StringBuilder log){
        Action<bool,string> check=(ok,what)=>log.AppendLine((ok?"PASS ":"FAIL ")+what);
        IntPtr quiz=IntPtr.Zero;
        try{
            string page=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"tests","ui-quiz.html");
            string chrome=null;
            foreach(var candidate in new[]{Environment.ExpandEnvironmentVariables(@"%ProgramFiles%\Google\Chrome\Application\chrome.exe"),Environment.ExpandEnvironmentVariables(@"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"),Environment.ExpandEnvironmentVariables(@"%LocalAppData%\Google\Chrome\Application\chrome.exe")})if(File.Exists(candidate)){chrome=candidate;break;}
            if(chrome==null||!File.Exists(page)){log.AppendLine("FAIL 퀴즈 시험 준비: "+(chrome==null?"Chrome을 찾지 못함":"tests\\ui-quiz.html 없음"));return;}
            string first="QUIZTEST a=0,0,0,0,0,0 s=0 p=1";
            IntPtr before=TestForeground();
            var area=SystemParameters.WorkArea;
            Process.Start(new ProcessStartInfo(chrome,"--app=\""+new Uri(page).AbsoluteUri+"\" --window-size=560,520 --window-position="+(int)(area.Right-580)+","+(int)(area.Bottom-540)){UseShellExecute=false});
            for(int i=0;i<60&&quiz==IntPtr.Zero;i++){await Task.Delay(250);quiz=TestFindWindow(null,first);}
            if(quiz==IntPtr.Zero){log.AppendLine("FAIL 퀴즈 시험 준비: 연습용 퀴즈 창이 15초 안에 뜨지 않음");return;}
            if(before!=IntPtr.Zero&&before!=quiz)TestSetForeground(before); // 쓰던 창으로 바로 돌려놓습니다.
            await Task.Delay(1200);
            uint pid;TestWindowPid(quiz,out pid);
            Func<object[],Task<Map>> run=async steps=>(Map)await Rpc("uitest",json.Serialize(new{handle=quiz.ToInt64(),pid=(int)pid,steps=steps,allowMouse=false}));
            Func<Map,string> brief=r=>String.Join(" ",((object[])r["steps"]).Cast<Map>().Select(x=>Convert.ToString(x["i"])+(Equals(x["ok"],true)?"✓":"✗("+(x.ContainsKey("error")?Convert.ToString(x["error"]):"")+")")));

            var watch=System.Diagnostics.Stopwatch.StartNew();
            var read=await run(new object[]{new{@do="read_pages",next="다음 페이지"}});
            var pages=read.ContainsKey("pages")?((object[])read["pages"]).Cast<Map>().ToList():new List<Map>();
            bool allRead=pages.Count==6;
            for(int i=0;i<pages.Count&&allRead;i++)allRead=Convert.ToString(pages[i]["text"]).Contains("문제 "+(i+1));
            check(allRead,"문제 6쪽을 한 번에 모두 읽음 ("+pages.Count+"쪽, "+watch.Elapsed.TotalSeconds.ToString("0.0")+"초)"+(pages.Count>0?" · 1쪽 내용: "+Convert.ToString(pages[0]["text"]).Replace("\n"," / "):""));
            check(pages.Count>0&&Convert.ToString(pages[0]["text"]).Contains("(○) 2. 빨강은 사과의 색입니다"),"읽은 내용에 선택지와 선택 여부가 들어 있음");

            watch.Restart();
            var answer=await run(new object[]{
                new{@do="press",name="문제 1"},new{@do="select",name="2"},
                new{@do="press",name="다음 페이지"},new{@do="select",name="3. 스물네 시간"},
                new{@do="press",name="다음 페이지"},new{@do="select",name="1"},
                new{@do="press",name="다음 페이지"},new{@do="select",name="2. 이레"},
                new{@do="press",name="다음 페이지"},new{@do="select",name="3"},
                new{@do="press",name="다음 페이지"},new{@do="select",name="1. 서울"}});
            string after=TestTitle(quiz);
            check(Equals(answer["ok"],true),"고르기·넘기기 12개를 한 번에 실행 ("+watch.Elapsed.TotalSeconds.ToString("0.0")+"초) · "+brief(answer));
            check(after=="QUIZTEST a=2,3,1,2,3,1 s=0 p=6","6문항이 실제로 정답대로 선택됨, 제출은 누르지 않음 (창 제목: "+after+")");
            var methods=String.Join(",",((object[])answer["steps"]).Cast<Map>().Where(x=>x.ContainsKey("method")).Select(x=>Convert.ToString(x["method"])).Distinct());
            check(!methods.Contains("mouse"),"마우스를 쓰지 않고 고름 (쓴 방법: "+methods+")");

            var wrong=await run(new object[]{new{@do="select",name="9"},new{@do="press",name="문제 1"}});
            var wrongSteps=((object[])wrong["steps"]).Cast<Map>().ToList();
            check(Equals(wrong["ok"],false)&&wrongSteps.Count==1&&TestTitle(quiz)==after,"없는 선택지는 실패로 알리고 거기서 멈춤(뒤 동작 실행 안 함) · "+brief(wrong));
        }catch(Exception x){log.AppendLine("FAIL 퀴즈 시험 중 예외: "+x.Message);}
        if(quiz!=IntPtr.Zero)TestPostMessage(quiz,0x0010,IntPtr.Zero,IntPtr.Zero);
    }
    // ── 자가 시험: 진짜 Gemini로 연습 퀴즈 풀기(quizlive) ── 사용자가 채팅에 보내는 것과 같은 길(Send → 에이전트 → Gemini → 도구 실행)로 시험합니다.
    // 2026-12-11: quiz 시험은 ui_steps를 직접 불러 통과했지만, 실제 작업에서는 ui_steps가 실행기 목록(NEW_TOOLS)에 없어 매번 실패했습니다. 그래서 실제 경로 시험을 따로 둡니다.
    async Task SelfTestQuizLive(System.Text.StringBuilder log){
        Action<bool,string> check=(ok,what)=>log.AppendLine((ok?"PASS ":"FAIL ")+what);
        IntPtr quiz=IntPtr.Zero;DesktopChat t=null;string chat=null;
        string dir=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"작업로그");
        string webLog=Path.Combine(dir,"gemini-web.log"),agentLogFile=Path.Combine(dir,"agent-"+DateTime.Now.ToString("yyyy-MM-dd")+".log");
        Func<string,long> size=f=>{try{return new FileInfo(f).Length;}catch{return 0;}};
        Func<string,long,string> tail=(f,from)=>{try{using(var fs=new FileStream(f,FileMode.Open,FileAccess.Read,FileShare.ReadWrite)){if(fs.Length<=from)return "";fs.Seek(from,SeekOrigin.Begin);var buf=new byte[fs.Length-from];int n=fs.Read(buf,0,buf.Length);return System.Text.Encoding.UTF8.GetString(buf,0,n);}}catch{return "";}};
        long webStart=size(webLog),agentStart=size(agentLogFile);
        try{
            string page=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"tests","ui-quiz.html");
            string chrome=null;
            foreach(var candidate in new[]{Environment.ExpandEnvironmentVariables(@"%ProgramFiles%\Google\Chrome\Application\chrome.exe"),Environment.ExpandEnvironmentVariables(@"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"),Environment.ExpandEnvironmentVariables(@"%LocalAppData%\Google\Chrome\Application\chrome.exe")})if(File.Exists(candidate)){chrome=candidate;break;}
            if(chrome==null||!File.Exists(page)){log.AppendLine("FAIL 실제 풀이 시험 준비: "+(chrome==null?"Chrome을 찾지 못함":"tests\\ui-quiz.html 없음"));return;}
            IntPtr before=TestForeground();
            var area=SystemParameters.WorkArea;
            Process.Start(new ProcessStartInfo(chrome,"--app=\""+new Uri(page).AbsoluteUri+"\" --window-size=560,520 --window-position="+(int)(area.Right-580)+","+(int)(area.Bottom-540)){UseShellExecute=false});
            for(int i=0;i<60&&quiz==IntPtr.Zero;i++){await Task.Delay(250);quiz=TestFindWindow(null,"QUIZTEST a=0,0,0,0,0,0 s=0 p=1");}
            if(quiz==IntPtr.Zero){log.AppendLine("FAIL 실제 풀이 시험 준비: 연습용 퀴즈 창이 15초 안에 뜨지 않음");return;}
            if(before!=IntPtr.Zero&&before!=quiz)TestSetForeground(before);
            await Task.Delay(1200);
            t=new DesktopChat(true);chat=t.id;t.loading=false;
            t.input.Text="제목이 QUIZTEST로 시작하는 Chrome 창에 연습 퀴즈 6문제가 있어. 6문제를 모두 풀어서 답을 골라 줘. '답안 제출'은 누르지 마. 다 고르면 고른 답 번호를 알려 줘.";
            var watch=Stopwatch.StartNew();
            var run=t.Send();
            var done=await Task.WhenAny(run,Task.Delay(9*60*1000));
            if(done!=run){t.stopWhy="자가 시험 시간 초과";t.Stop();try{await run;}catch{}}
            else await run;
            string title=TestTitle(quiz);
            string answer=String.Join(" / ",t.messages.Children.OfType<AnswerBorder>().Select(b=>Convert.ToString(b.Tag))).Replace("\r"," ").Replace("\n"," ");
            string web=tail(webLog,webStart),agent=tail(agentLogFile,agentStart);
            int calls=System.Text.RegularExpressions.Regex.Matches(web,"보냄 준비").Count;
            int stalls=System.Text.RegularExpressions.Regex.Matches(web,"답 없음|보내기 다시 시도 16").Count;
            var uiResults=System.Text.RegularExpressions.Regex.Matches(agent,"ui_steps 결과: ([^\\r\\n]*)").Cast<System.Text.RegularExpressions.Match>().Select(m=>m.Groups[1].Value).ToList();
            int clicks=System.Text.RegularExpressions.Regex.Matches(agent,"자율 실행 도구: (?:click|double_click|key) ").Count;
            check(done==run,"9분 안에 끝남 ("+watch.Elapsed.TotalSeconds.ToString("0")+"초)");
            check(title=="QUIZTEST a=2,3,1,2,3,1 s=0 p=6"||(title.StartsWith("QUIZTEST a=2,3,1,2,3,1 s=0")),"6문제 모두 정답으로 선택됨, 제출 안 누름 (창 제목: "+title+")");
            check(uiResults.Count>0&&uiResults.All(r=>!r.Contains("✗")),"ui_steps가 실제 작업 경로에서 실행됨: "+(uiResults.Count==0?"한 번도 실행 안 됨":String.Join(" | ",uiResults)));
            check(clicks==0,"좌표 클릭·키 입력 없이 풂 (클릭·키 "+clicks+"번)");
            check(calls<=8,"Gemini 호출 "+calls+"번 (8번 이하 기준)");
            check(stalls==0,"Gemini 웹 답 없음·보내기 실패 "+stalls+"번");
            log.AppendLine("참고 답: "+(answer.Length>300?answer.Substring(0,300):answer));
        }catch(Exception x){log.AppendLine("FAIL 실제 풀이 시험 중 예외: "+x.Message);}
        if(quiz!=IntPtr.Zero)TestPostMessage(quiz,0x0010,IntPtr.Zero,IntPtr.Zero);
        if(t!=null){
            try{await t.Rpc("manage",t.json.Serialize(new{action="delete",value=""}),chat);}catch(Exception x){log.AppendLine("참고: 시험용 채팅을 지우지 못함: "+x.Message);}
            EndSelfTest(t);
        }
    }
    static void EndSelfTest(DesktopChat t){
        try{t.closed=true;if(t.maintenanceTimer!=null)t.maintenanceTimer.Stop();t.StopEscWatch();t.window.Close();}catch{}
    }
    static async Task SelfTestSwitch(System.Text.StringBuilder log){
        Action<bool,string> check=(ok,what)=>log.AppendLine((ok?"PASS ":"FAIL ")+what);
        int windowsBefore=Application.Current.Windows.Cast<Window>().Count(w=>w.IsVisible);
        var t=new DesktopChat(true);
        TaskCompletionSource<object> gate=null;
        t.testRpc=async(method,text,chat)=>{
            if(method=="ask"&&text=="예약과 별도 질문")return new Map{{"answer","별도 답변"},{"complete",true}};
            if(method=="ask"){gate=new TaskCompletionSource<object>();return await gate.Task;}
            await Task.Delay(30);
            if(method=="load")return new object[]{new Map{{"role","user"},{"content","저장된 질문 "+chat}},new Map{{"role","assistant"},{"content","저장된 답 "+chat}}};
            if(method=="list")return new object[0];
            return new Map();
        };
        try{
            t.loading=false;
            string A=t.id;
            t.input.Text="시험 질문 1";
            var run=t.Send();
            await Task.Delay(150);
            check(t.busy&&t.runChat==A&&gate!=null,"작업 시작: 작업 중 표시가 켜지고 작업 채팅을 기억함");
            Func<int> spinnerCount=()=>t.chats.Items.Cast<ListBoxItem>().Concat(t.Find<ListBox>("Pinned").Items.Cast<ListBoxItem>())
                .Select(item=>item.Content).OfType<DockPanel>().Sum(panel=>panel.Children.OfType<Grid>().Count(g=>Equals(g.Tag,"ChatSpinner")));
            check(spinnerCount()==1,"첫 답변을 기다리는 새 채팅에 회전 표시");
            var spinner=((DockPanel)((ListBoxItem)t.chats.Items[0]).Content).Children.OfType<Grid>().First();
            spinner.RaiseEvent(new RoutedEventArgs(FrameworkElement.LoadedEvent));
            var rotation=(RotateTransform)spinner.Children[1].RenderTransform;
            check(rotation.HasAnimatedProperties==(t.prefs.motion&&SystemParameters.ClientAreaAnimation),"회전 애니메이션 설정 반영");
            spinner.RaiseEvent(new RoutedEventArgs(FrameworkElement.UnloadedEvent));
            check(!rotation.HasAnimatedProperties,"목록에서 제거할 때 회전 중지");
            int during=t.messages.Children.Count;
            check(t.activeLog!=null&&t.messages.Children.Contains(t.activeLog),"작업 채팅 화면에 진행 칸이 있음");
            string B=Guid.NewGuid().ToString();
            await t.Open(B);
            check(spinnerCount()==1,"다른 채팅에서도 작업 표시 유지");
            check(t.id==B&&t.busy&&t.runStash!=null,"작업 중에 다른 채팅 열기: 같은 화면에서 그 채팅으로 바뀌고 작업은 계속 돎");
            check(!t.messages.Children.Contains(t.activeLog)&&t.messages.Children.OfType<AnswerBorder>().Any(b=>Convert.ToString(b.Tag).Contains("저장된 답 "+B)),"다른 채팅 내용만 보임(작업 진행 칸이 섞이지 않음)");
            check(t.Find<Button>("RunningChat").Visibility==Visibility.Visible&&t.Find<TextBlock>("RunningPhase").Text=="작업 중"&&t.Find<TextBlock>("RunningChatTitle").Text=="시험 질문 1","다른 채팅에서도 상단 바로가기에 작업 상태와 실행 채팅 표시");
            int shown=t.messages.Children.Count;
            t.LogLine(t.activeLines,"시험 진행 줄");
            t.BindBrowserButton(()=>{},()=>{});
            check(t.messages.Children.Count==shown,"뒤에서 도는 작업의 진행 줄·버튼이 보고 있는 채팅에 끼어들지 않음");
            string inbox=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"대화기록","inbox",A+".jsonl");
            t.SendNow("다른 채팅에서 보낸 말");
            check(t.queue.Count==1&&!File.Exists(inbox),"다른 채팅에서 보낸 말은 그 채팅 대기열로 감(돌고 있는 작업에 섞이지 않음)");
            t.queue.Clear();t.RenderQueue();
            t.LogLine(t.activeLines,"⏳ 영상 종료 · 오전 10:32:07 확인 예약 · 다른 작업 가능");
            t.newChat.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            check(t.CanSendAlongside&&t.id!=A,"예약 중 같은 창에서 새 채팅을 시작할 수 있음");
            t.input.Text="예약과 별도 질문";
            if(t.CanSendAlongside)await t.Send();
            check(t.queue.Count==0&&!gate.Task.IsCompleted&&t.messages.Children.OfType<AnswerBorder>().Any(b=>Convert.ToString(b.Tag).Contains("별도 답변")),"예약을 깨우지 않고 두 번째 채팅이 즉시 응답함");
            t.LogLine(t.activeLines,"브라우저 작업 중");
            t.New();
            check(t.id!=A&&t.id!=B&&t.busy&&t.runStash!=null&&t.messages.Children.Count==0,"작업 중에 새 채팅: 같은 화면에서 빈 새 채팅이 열림");
            var shortcut=t.Find<Button>("RunningChat");
            t.archiveView=true;t.Filter();
            check(shortcut.Visibility==Visibility.Visible&&t.Find<TextBlock>("RunningChatTitle").Text=="시험 질문 1","보관 목록에서도 현재 요청 바로가기 표시");
            var detail=t.Find<TextBlock>("RunningChatRequest");
            check(detail.Visibility==Visibility.Collapsed,"새 채팅 요청을 두 번 표시하지 않음");
            var savedTitle=new Map{{"id",A},{"title","기숙사 앱 검토"}};
            t.history.Add(savedTitle);t.SyncControls();
            check(t.Find<TextBlock>("RunningChatTitle").Text=="기숙사 앱 검토"&&detail.Visibility==Visibility.Visible&&detail.Text=="시험 질문 1","다른 채팅을 보면서 실행 채팅의 제목과 질문을 구분");
            savedTitle["title"]="시험 질문 1";t.SyncControls();
            check(detail.Visibility==Visibility.Collapsed,"제목과 같은 요청은 숨김");
            t.history.Remove(savedTitle);
            t.archiveView=false;t.Filter();
            shortcut.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            check(t.id==A&&t.runStash==null&&t.messages.Children.Contains(t.activeLog)&&t.messages.Children.Count>=during,"작업 중인 채팅으로 돌아오면 진행 화면이 그대로 돌아옴");
            await t.Open(B);
            gate.SetResult(new Map{{"answer","시험 답 1"},{"complete",true}});
            await run;
            check(spinnerCount()==0,"답변 종료 후 회전 표시 제거");
            check(shortcut.Visibility==Visibility.Collapsed,"작업 종료 후 바로가기 제거");
            check(!t.busy&&t.runChat==null&&t.id==B,"다른 채팅을 보는 중에 작업이 끝남: 보던 채팅이 그대로 유지됨");
            check(!t.messages.Children.OfType<AnswerBorder>().Any(b=>Convert.ToString(b.Tag).Contains("시험 답 1"))&&t.status.Text.Contains("끝났"),"끝난 답이 보던 채팅에 섞이지 않고 알림만 뜸: "+t.status.Text);
            t.input.Text="시험 질문 2";
            run=t.Send();
            await Task.Delay(150);
            gate.SetResult(new Map{{"answer","시험 답 2"},{"complete",true}});
            await run;
            check(!t.busy&&t.messages.Children.OfType<AnswerBorder>().Any(b=>Convert.ToString(b.Tag).Contains("시험 답 2")),"그 채팅을 보고 있을 때는 답이 화면에 바로 붙음");
            var received=new System.Collections.Generic.List<string>();
            gate=new TaskCompletionSource<object>();
            t.testRpc=async(method,text,chat)=>{
                if(method=="ask"){
                    received.Add(text+"|"+t.submittedAttachment);
                    if(received.Count==1)return await gate.Task;
                    return new Map{{"answer","ok"},{"complete",true}};
                }
                if(method=="list")return new object[0];
                return new Map();
            };
            t.input.Text="첫 요청";var first=t.Send();await Task.Delay(120);
            t.input.Text="두 번째";t.Find<Button>("QueueSend").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            t.input.Text="세 번째";t.attachment="\n\n첨부 파일 test.txt\n테스트";t.Enqueue();
            t.input.Text="새 초안";
            check(t.queue.Count==2&&received.Count==1&&t.attachment=="","응답 중 전송 버튼과 첨부 요청은 대기");
            gate.SetResult(new Map{{"answer","ok"},{"complete",true}});await first;
            for(int n=0;n<45&&(t.busy||t.queue.Count>0||received.Count<3);n++)await Task.Delay(100);
            check(received.SequenceEqual(new[]{"첫 요청|","두 번째|","세 번째|\n\n첨부 파일 test.txt\n테스트"})&&t.input.Text=="새 초안"&&t.queue.Count==0,"순서대로 자동 전송하고 첨부와 초안 보존");
            check(Application.Current.Windows.Cast<Window>().Count(w=>w.IsVisible)==windowsBefore,"시험 내내 새 창이 하나도 뜨지 않음");
        }catch(Exception x){log.AppendLine("FAIL 채팅 바꾸기 시험 중 예외: "+x);}
        finally{if(gate!=null)gate.TrySetResult(new Map{{"answer",""},{"complete",true}});EndSelfTest(t);}
    }
    static async Task SelfTestAlarm(System.Text.StringBuilder log){
        var t=new DesktopChat(true);
        string chat=t.id;
        try{
            t.loading=false;
            t.input.Text="컴퓨터 알람 하나 보내봐";
            DateTime since=DateTime.Now.AddSeconds(-2);
            var run=t.Send();
            var done=await Task.WhenAny(run,Task.Delay(240000));
            bool timedOut=done!=run;
            if(timedOut){t.stopWhy="자가 시험 시간 초과";t.Stop();log.AppendLine("FAIL 알람 요청이 4분 안에 끝나지 않음 · 마지막 진행: "+(t.liveAction??""));try{await run;}catch{}}
            else{
            await run;
            string said=String.Join(" / ",t.messages.Children.OfType<AnswerBorder>().Select(b=>Convert.ToString(b.Tag)));
            // 알람 창이 실제로 떴는지는 알람 창 스크립트가 남기는 기록(작업로그\alarm-log.txt의 shown 줄)으로 확인합니다.
            string alarmLog=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"작업로그","alarm-log.txt");
            string shownLine=null;
            for(int i=0;i<20&&shownLine==null;i++){
                try{if(File.Exists(alarmLog))foreach(var line in File.ReadAllLines(alarmLog)){DateTime at;if(line.Length>=19&&line.Contains(" shown")&&DateTime.TryParse(line.Substring(0,19),out at)&&at>=since)shownLine=line;}}catch{}
                if(shownLine==null)await Task.Delay(500);
            }
            log.AppendLine((shownLine!=null?"PASS ":"FAIL ")+"\"컴퓨터 알람 하나 보내봐\" → 알람 창이 실제로 뜸"+(shownLine!=null?" ("+shownLine+")":""));
            Process popup=null;
            foreach(var p in Process.GetProcessesByName("powershell")){try{if(p.MainWindowTitle=="알람"&&p.StartTime>=since.AddSeconds(2)){popup=p;break;}}catch{}}
            log.AppendLine((said.Contains("알람")?"PASS ":"FAIL ")+"답: "+said.Replace("\r"," ").Replace("\n"," "));
            if(popup!=null){await Task.Delay(2500);try{popup.CloseMainWindow();}catch{}}
            }
        }catch(Exception x){log.AppendLine("FAIL 알람 시험 중 예외: "+x);}
        // (C# 5에서는 finally 안에서 await를 쓸 수 없어, 뒷정리를 try 밖에서 합니다.)
        try{await t.Rpc("manage",t.json.Serialize(new{action="delete",value=""}),chat);}catch(Exception x){log.AppendLine("참고: 시험용 채팅을 지우지 못함: "+x.Message);}
        EndSelfTest(t);
    }
    void SetArchive(bool archived){archiveView=archived;if(compact)ToggleCompact();Side(true);Find<TextBlock>("ListHeading").Text=archived?"보관된 채팅":"최근";Filter();}
    void OpenThreadMenu(ContextMenu menu,Button anchor){
        var surface=(FrameworkElement)window.Content;
        menu.Style=(Style)window.FindResource("ThreadGlass");
        menu.MinWidth=Math.Min(260,surface.ActualWidth);
        menu.MaxWidth=surface.ActualWidth;
        menu.MaxHeight=surface.ActualHeight-8;
        menu.PlacementTarget=anchor;
        menu.Placement=PlacementMode.Custom;
        menu.CustomPopupPlacementCallback=(size,target,offset)=>{
            var at=anchor.TranslatePoint(new Point(),surface);
            double x=surface.ActualWidth-at.X-size.Width;
            double y=Math.Max(0,Math.Min(at.Y+target.Height-3,surface.ActualHeight-size.Height));
            return new[]{new CustomPopupPlacement(new Point(x,y-at.Y),PopupPrimaryAxis.None)};
        };
        menu.Opened+=(s,e)=>{
            var glass=menu.Template.FindName("Backdrop",menu) as Border;
            if(glass==null || glass.ActualWidth<=0 || glass.ActualHeight<=0)return;
            var origin=surface.PointFromScreen(glass.PointToScreen(new Point()));
            glass.Background=new VisualBrush(surface){ViewboxUnits=BrushMappingMode.Absolute,
                Viewbox=new Rect(origin,new Size(glass.ActualWidth,glass.ActualHeight)),Stretch=Stretch.Fill};
        };
        EventHandler moved=(s,e)=>menu.IsOpen=false;
        SizeChangedEventHandler resized=(s,e)=>menu.IsOpen=false;
        window.LocationChanged+=moved;window.SizeChanged+=resized;
        menu.Closed+=(s,e)=>{window.LocationChanged-=moved;window.SizeChanged-=resized;};
        menu.IsOpen=true;
    }
    static bool ConfirmRemoval(Window owner,string title,string detail,string action){
        var dialog=new Window{Title=title,Owner=owner,WindowStyle=WindowStyle.None,AllowsTransparency=true,
            Background=new SolidColorBrush(Color.FromArgb(48,0,0,0)),ShowInTaskbar=false,ResizeMode=ResizeMode.NoResize,
            WindowStartupLocation=WindowStartupLocation.CenterOwner,Width=owner.ActualWidth,Height=owner.ActualHeight,FontFamily=owner.FontFamily};
        var card=(Border)System.Windows.Markup.XamlReader.Parse(@"<Border xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation'
            HorizontalAlignment='Center' VerticalAlignment='Center' Background='#FFFCFBFC' CornerRadius='20' Padding='20'>
            <Border.Effect><DropShadowEffect BlurRadius='14' ShadowDepth='3' Opacity='0.16'/></Border.Effect>
            <StackPanel>
              <StackPanel.Resources><Style TargetType='Button'><Setter Property='BorderThickness' Value='0'/><Setter Property='Padding' Value='14,6'/>
                <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='Button'><Border Name='Face' Background='{TemplateBinding Background}' CornerRadius='9' Padding='{TemplateBinding Padding}'>
                  <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/></Border><ControlTemplate.Triggers>
                  <Trigger Property='IsMouseOver' Value='True'><Setter TargetName='Face' Property='Opacity' Value='0.75'/></Trigger>
                  <Trigger Property='IsKeyboardFocused' Value='True'><Setter TargetName='Face' Property='BorderBrush' Value='Gray'/><Setter TargetName='Face' Property='BorderThickness' Value='1'/></Trigger>
                  </ControlTemplate.Triggers></ControlTemplate></Setter.Value></Setter></Style></StackPanel.Resources>
              <DockPanel><Button Name='CloseAction' DockPanel.Dock='Right' Content='×' FontSize='16' ToolTip='닫기' Background='Transparent' Padding='7,2' VerticalAlignment='Top'/>
                <TextBlock Name='Heading' FontSize='19' FontWeight='Bold' TextWrapping='Wrap' MaxHeight='80' TextTrimming='CharacterEllipsis'/></DockPanel>
              <TextBlock Name='Detail' Foreground='#49515A' TextWrapping='Wrap' Margin='0,8,0,16'/>
              <StackPanel Orientation='Horizontal' HorizontalAlignment='Right'><Button Name='CancelAction' Background='Transparent' Content='취소' Margin='0,0,10,0'/>
                <Button Name='ConfirmAction' Background='#FBDDDD' Foreground='#B02020'/></StackPanel>
            </StackPanel></Border>");
        dialog.UseLayoutRounding=true;
        dialog.SnapsToDevicePixels=true;
        dialog.FontSize=owner.FontSize;
        TextOptions.SetTextRenderingMode(card,TextRenderingMode.ClearType);
        RenderOptions.SetClearTypeHint(card,ClearTypeHint.Enabled);
        TextOptions.SetTextFormattingMode(dialog,TextFormattingMode.Ideal);
        // Render the shadow on a separate layer so glyphs stay on the pixel grid.
        var shadow=new Border{Background=card.Background,CornerRadius=card.CornerRadius,Effect=card.Effect,IsHitTestVisible=false};
        card.Effect=null;
        var layers=new Grid{HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center};
        layers.Children.Add(shadow);
        layers.Children.Add(card);
        dialog.Content=layers;
        card.Width=Math.Min(420,Math.Max(150,owner.ActualWidth-32));
        ((TextBlock)card.FindName("Heading")).Text=title;
        ((TextBlock)card.FindName("Detail")).Text=detail;
        foreach(string name in new[]{"CloseAction","CancelAction","ConfirmAction"}){
            var button=(Button)card.FindName(name);
            
            bool confirm=name=="ConfirmAction";
            if(confirm){button.Content=action;button.IsDefault=false;}
            button.Click+=(s,e)=>dialog.DialogResult=confirm;
        }
        dialog.ContentRendered+=(s,e)=>((Button)card.FindName("CancelAction")).Focus();
        dialog.PreviewKeyDown+=(s,e)=>{if(e.Key==Key.Escape){e.Handled=true;dialog.DialogResult=false;}};
        return dialog.ShowDialog()==true;
    }
    // WPF selects a ListBoxItem on right down; stop that before SelectionChanged opens a chat.
    static void BindChatContextMenu(ListBoxItem item){
        item.PreviewMouseDown+=(s,e)=>{if(e.ChangedButton==MouseButton.Right)e.Handled=true;};
        item.PreviewMouseUp+=(s,e)=>{
            if(e.ChangedButton!=MouseButton.Right || item.ContextMenu==null)return;
            e.Handled=true;
            item.ContextMenu.PlacementTarget=item;
            item.ContextMenu.Placement=PlacementMode.MousePoint;
            item.ContextMenu.IsOpen=true;
        };
    }
    static FrameworkElement ChatMenuIcon(string label){
        string shape;
        switch(label){
            case "이 대화에서 찾기":shape="M11,11 L15,15 M12,7 A5,5 0 1 1 2,7 A5,5 0 1 1 12,7";break;
            case "이름 변경":shape="M3,10 L10.5,2.5 Q11.5,1.5 12.5,2.5 L13.5,3.5 Q14.5,4.5 13.5,5.5 L6,13 L2,14 Z M9.5,3.5 L12.5,6.5";break;
            case "고정":case "고정 해제":shape="M6,2 H12 L11,6 L14,9 L9,10 L5,6 Z M8,9 L2,15";break;
            case "읽음으로 표시":case "읽지 않음으로 표시":shape="M1,8 Q8,-1 15,8 Q8,17 1,8 Z M10,8 A2,2 0 1 1 6,8 A2,2 0 1 1 10,8";break;
            case "프로젝트":shape="M2,5 V3 H6 L8,5 H14 V8 M2,7 V13 H7 M8,10 H15 M12,7 L15,10 L12,13";break;
            case "섹션":shape="M2,3 H14 M2,7 H10 M2,11 H14 M2,15 H10";break;
            case "포크":shape="M4,5 V11 M4,8 H9 Q12,8 12,5 M6,3 A2,2 0 1 1 2,3 A2,2 0 1 1 6,3 M6,13 A2,2 0 1 1 2,13 A2,2 0 1 1 6,13 M14,3 A2,2 0 1 1 10,3 A2,2 0 1 1 14,3";break;
            case "공유 · 파일로 내보내기":shape="M8,11 V1 M5,4 L8,1 L11,4 M2,9 V14 H14 V9";break;
            case "복사":shape="M5,5 H14 V14 H5 Z M2,11 V2 H11";break;
            case "새 창에서 열기":shape="M8,2 H3 Q1,2 1,4 V13 Q1,15 3,15 H12 Q14,15 14,13 V9 M9,1 H15 V7 M15,1 L7,9";break;
            case "보관":case "보관 해제":shape="M2,2 H14 V5 H2 Z M3,5 V14 H13 V5 M6,8 H10";break;
            case "영구 삭제":shape="M2,4 H14 M6,4 V2 H10 V4 M4,4 L5,14 H11 L12,4 M7,7 V11 M9,7 V11";break;
            default:return null;
        }
        var line=new System.Windows.Shapes.Path{Data=Geometry.Parse(shape),StrokeThickness=1.15,StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round,StrokeLineJoin=PenLineJoin.Round};
        line.SetBinding(System.Windows.Shapes.Shape.StrokeProperty,new System.Windows.Data.Binding("Foreground"){RelativeSource=new System.Windows.Data.RelativeSource(System.Windows.Data.RelativeSourceMode.FindAncestor,typeof(MenuItem),1)});
        var canvas=new Canvas{Width=16,Height=16};canvas.Children.Add(line);
        return new Viewbox{Width=15,Height=15,Child=canvas,IsHitTestVisible=false};
    }
    MenuItem ChatEntry(ItemsControl menu,string label,Func<Task> run,string tip="",string shortcut=""){
        return Entry(menu,label,run,tip,shortcut,true);
    }
    bool RunningChat(string chat){return activeRooms.Contains(chat)||(busy && chat==(runChat??id));}
    ContextMenu RowMenu(Map row){
        string chat=(string)row["id"];var m=new ContextMenu{MinWidth=246};
        if(chat==id)ChatEntry(m,"이 대화에서 찾기",Do(OpenFind),"","Ctrl+F");
        ChatEntry(m,"이름 변경",async()=>{var text=Prompt("채팅 이름 변경",(string)row["title"]);if(text!=null)await Modify(chat,"title",text);},"","Alt+Ctrl+R");
        ChatEntry(m,pins.Contains(chat)?"고정 해제":"고정",Do(()=>{if(!pins.Remove(chat))pins.Add(chat);File.WriteAllText(pinPath,json.Serialize(pins.ToArray()));Filter();}),"","Alt+Ctrl+P");
        ChatEntry(m,(bool)row["unread"]?"읽음으로 표시":"읽지 않음으로 표시",async()=>{await Modify(chat,"unread",((bool)row["unread"]?"false":"true"));},"","Ctrl+Shift+U");
        ChatEntry(m,"프로젝트",null,"다른 프로젝트로의 이동은 지원하지 않습니다.");
        var sections=new MenuItem{Header="섹션"};m.Items.Add(sections);ChatEntry(sections,"섹션 지정",async()=>{var name=Prompt("섹션 이름",(string)row["section"]);if(name!=null)await Modify(chat,"section",name);});ChatEntry(sections,"섹션 해제",async()=>{await Modify(chat,"section","");});
        m.Items.Add(new Separator());var fork=new MenuItem{Header="포크"};m.Items.Add(fork);ChatEntry(fork,"이 대화에서 새 채팅",async()=>{var clone=await Modify(chat,"fork");await Open((string)clone["id"]);});
        m.Items.Add(new Separator());ChatEntry(m,"공유 · 파일로 내보내기",async()=>{var d=new CardPicker{Save=true,FileName="대화.txt",Filter="텍스트|*.txt"};if(d.ShowDialog(window)==true)File.WriteAllText(d.FileName,await Transcript(chat));});
        var copy=new MenuItem{Header="복사"};m.Items.Add(copy);ChatEntry(copy,"대화 복사",()=>CopyEntireChat(chat));ChatEntry(copy,"이름 복사",Do(()=>Clipboard.SetText((string)row["title"])));
        m.Items.Add(new Separator());ChatEntry(m,"새 창에서 열기",Do(()=>Separate(chat)));m.Items.Add(new Separator());
        ChatEntry(m,(bool)row["archived"]?"보관 해제":"보관",async()=>{if(RunningChat(chat)){status.Text="답변 중인 채팅은 작업이 끝난 뒤 보관할 수 있어요.";return;}await Modify(chat,"archived",(bool)row["archived"]?"false":"true");if(chat==id)New();},"","Ctrl+Shift+A");
        ChatEntry(m,"영구 삭제",async()=>{if(RunningChat(chat)){status.Text="답변 중인 채팅은 작업이 끝난 뒤 삭제할 수 있어요.";return;}if(!ConfirmRemoval(window,"‘"+row["title"]+"’ 채팅을 삭제할까요?","이 채팅의 대화 기록이 영구 삭제됩니다.","채팅 삭제"))return;await Modify(chat,"delete");pins.Remove(chat);File.WriteAllText(pinPath,json.Serialize(pins.ToArray()));if(chat==id)New();drafts.Remove(chat);ForgetVisit(chat);SyncControls();},"","");
        foreach(var item in m.Items.OfType<MenuItem>()){
            var caption=Convert.ToString(item.Header);
            item.Icon=ChatMenuIcon(caption);
            if(RunningChat(chat) && new[]{"이름 변경","읽음으로 표시","읽지 않음으로 표시","섹션","보관","보관 해제","영구 삭제"}.Contains(caption)){
                item.IsEnabled=false;
                item.ToolTip="이 대화의 작업이 끝나면 사용할 수 있어요.";
                ToolTipService.SetShowOnDisabled(item,true);
            }
        }
        return m;
    }
}
// 승인 방식의 이름과 설명은 여기 한 곳에만 둡니다. 채팅은 "전체 액세스", 메뉴는 "전체 권한", 회의실은 "모두 승인"이라 불러 같은 것인지 알 수 없었습니다(2026-12-23).
static class AccessModes {
    public static readonly string[] Keys={"confirm","auto","full"};
    public static readonly string[] Names={"승인 요청","나 대신 승인","모두 승인"};
    // 권한 표(permission-policy.mjs)와 같은 내용입니다. 표를 바꾸면 이 설명도 함께 바꿉니다.
    public static readonly string[] Descs={"파일 변경, 명령 실행, 앱 조작, 인터넷 사용 시 항상 확인합니다","작업 폴더 안에서 되돌릴 수 있는 일은 묻지 않고 합니다. 파일 삭제, 폴더 밖 파일 수정, 위험한 명령, 메일 보내기와 사이트 공개는 먼저 묻습니다","인터넷과 이 PC의 파일·앱을 승인 없이 사용합니다. 되돌릴 수 없는 삭제만 확인합니다"};
    public static string Name(string key){int n=System.Array.IndexOf(Keys,key);return Names[n<0?1:n];}
}
