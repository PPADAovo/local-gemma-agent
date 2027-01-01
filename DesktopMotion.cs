using System;
using System.IO;
using System.Text;
using System.Linq;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Animation;
using Map=System.Collections.Generic.Dictionary<string,object>;

partial class DesktopChat {
    Expander activeLog;
    static double RoomCurve(double x){
        x=Math.Min(1,Math.Max(0,x));
        return x*x*(3-2*x);
    }
    const double RoomFlightMs=380;
    // Keep the laid-out text at 1:1. A relative VisualBrush maps the ink bounds
    // (often much smaller than a wrapped panel) onto the entire rectangle.
    static Action<double> RoomFlight(FrameworkElement row,Border card,Canvas layer,Rect origin,bool mine){
        var child=card.Child;
        var bounds=new Rect(child.RenderSize);
        var inner=child.TranslatePoint(new Point(),card);
        var brush=new VisualBrush(child){
            ViewboxUnits=BrushMappingMode.Absolute,Viewbox=new Rect(inner,child.RenderSize),
            ViewportUnits=BrushMappingMode.Absolute,Viewport=bounds,
            Stretch=Stretch.None,AlignmentX=AlignmentX.Left,AlignmentY=AlignmentY.Top
        };
        var shell=new Border{Background=card.Background,IsHitTestVisible=false};
        // Fade in only once the shell can contain every line, including the footer.
        var print=new System.Windows.Shapes.Rectangle{Width=bounds.Width,Height=bounds.Height,Fill=brush,IsHitTestVisible=false};
        layer.Children.Add(shell);layer.Children.Add(print);
        double w=card.ActualWidth,h=card.ActualHeight;
        var radius=card.CornerRadius;
        card.Opacity=0;
        return ms=>{
            if(ms>=RoomFlightMs){
                brush.Visual=null;
                layer.Children.Clear();row.Opacity=1;card.Opacity=1;return;
            }
            var dest=card.TranslatePoint(new Point(),layer);
            double t=ms/RoomFlightMs;
            // The trailing edge lifts out of the composer. Bound the rebound
            // in DIPs so a tall reply or a wide window never magnifies it.
            double lift=Math.Pow(1-t,4);
            double open=Math.Pow(1-Math.Min(1,ms/86),3);
            double shrink=origin.Width<w?open:Math.Pow(1-Math.Min(1,t/.64),3);
            double settle=RoomCurve(t/.68);
            double bounce=RoomCurve((t-.32)/.27)*(1-RoomCurve((t-.59)/.41));
            double width=w+(origin.Width-w)*shrink+2*bounce;
            double height=h+(origin.Height-h)*open+bounce;
            double x=mine?dest.X+w+(origin.Right-dest.X-w)*lift-width:dest.X;
            double y=dest.Y+h-height+(origin.Bottom-dest.Y-h)*lift-bounce;
            row.Opacity=RoomCurve((t-.22)/.54);
            shell.Width=width;shell.Height=height;
            double round=21*(1-settle);
            shell.CornerRadius=new CornerRadius(round+radius.TopLeft*settle,round+radius.TopRight*settle,round+radius.BottomRight*settle,round+radius.BottomLeft*settle);
            Canvas.SetLeft(shell,x);Canvas.SetTop(shell,y);
            shell.Opacity=RoomCurve(ms/55);
            Canvas.SetLeft(print,x+inner.X);Canvas.SetTop(print,y+inner.Y);
            print.Opacity=RoomCurve((ms-86)/76);
        };
    }
    void ShowRoomMessage(FrameworkElement row,Border card,Grid viewport,ScrollViewer scroll,FrameworkElement composer,bool replay,bool mine){
        if(replay||!viewport.IsVisible||!WaveOn())return;
        row.Opacity=0;
        row.Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Loaded,new Action(()=>{
            row.Opacity=1;
            if(!row.IsVisible||!card.IsDescendantOf(viewport)||card.Child==null||card.Child.RenderSize.Width<1||
                card.Child.RenderSize.Height<1||card.ActualHeight>viewport.ActualHeight*.72||!WaveOn())return;
            var pos=card.TranslatePoint(new Point(),viewport);
            if(pos.Y>=scroll.ActualHeight||pos.Y+card.ActualHeight<=0)return;
            var layer=new Canvas{IsHitTestVisible=false,ClipToBounds=true};
            bool fromBox=mine&&LatestChatOffset(scroll)-scroll.VerticalOffset<1&&composer.IsVisible&&composer.ActualWidth>0;
            if(fromBox){
                Grid.SetRowSpan(layer,2);viewport.Children.Add(layer);
            }else{
                layer.Margin=scroll.Margin;
                viewport.Children.Insert(viewport.Children.IndexOf(scroll)+1,layer);
            }
            var size=card.RenderSize;
            var child=card.Child;
            var bodySize=child.RenderSize;
            var origin=fromBox?new Rect(composer.TranslatePoint(new Point(),viewport),new Size(composer.ActualWidth,Math.Min(46,composer.ActualHeight))):
                new Rect(pos.X,pos.Y+16,size.Width-Math.Min(16,size.Width*.1),Math.Max(1,size.Height-8));
            var draw=RoomFlight(row,card,layer,origin,mine);
            var watch=Stopwatch.StartNew();
            EventHandler tick=null;
            RoutedEventHandler leave=null;
            Action finish=()=>{
                CompositionTarget.Rendering-=tick;
                row.Unloaded-=leave;
                draw(RoomFlightMs);
                viewport.Children.Remove(layer);
            };
            leave=(s,e)=>finish();
            tick=(s,e)=>{
                double ms=watch.Elapsed.TotalMilliseconds;
                if(ms>=RoomFlightMs||!row.IsVisible||!WaveOn()||!card.IsDescendantOf(viewport)||
                    card.Child!=child||child.RenderSize!=bodySize||card.RenderSize!=size||card.TranslatePoint(new Point(),viewport)!=pos){
                    finish();return;
                }
                draw(ms);
            };
            draw(0);row.Unloaded+=leave;CompositionTarget.Rendering+=tick;
        }));
    }
    StackPanel activeLines;
    static DoubleAnimation Ease(double from,double to,int ms){
        return new DoubleAnimation(from,to,TimeSpan.FromMilliseconds(ms)){EasingFunction=new QuadraticEase{EasingMode=EasingMode.EaseOut},FillBehavior=FillBehavior.Stop};
    }
    void Appear(FrameworkElement element){
        if(loading||!WaveOn())return;
        var slide=new TranslateTransform();element.RenderTransform=slide;
        slide.BeginAnimation(TranslateTransform.YProperty,Ease(4,0,145));
        element.BeginAnimation(UIElement.OpacityProperty,Ease(.35,1,140));
    }
    // Keep whole words together. Long uninterrupted Korean text gets syllable boundaries.
    static int[] PhraseEnds(string text){
        var ends=new System.Collections.Generic.List<int>();
        int start=0;
        foreach(System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(text,@"\s+|[가-힣]{12}(?=[가-힣])|[^\s]+?\s+|[^\s]+$")){
            int end=m.Index+m.Length;
            if(end-start>=9||end==text.Length||".!?。！？".Contains(m.Value.TrimEnd().LastOrDefault())){ends.Add(end);start=end;}
        }
        if(ends.Count==0||ends.Last()!=text.Length)ends.Add(text.Length);
        return ends.ToArray();
    }
    static void QueuePhrases(System.Collections.Generic.List<Action> frames,string value,Action<string> show){
        var ends=PhraseEnds(value);
        int count=Math.Min(17,ends.Length);
        for(int i=0;i<count;i++){
            int n=ends[count==1?0:i*(ends.Length-1)/(count-1)];
            frames.Add(()=>show(value.Substring(0,n)));
        }
    }
    void RevealReply(FrameworkElement view,int length){
        if(!WaveOn()||loading||length<10)return;
        var frames=new System.Collections.Generic.List<Action>();
        var note=view as TextBlock;
        if(note!=null)QueuePhrases(frames,note.Text,t=>note.Text=t);
        else{
            var border=view as Border;
            var body=border==null?null:border.Child as StackPanel;
            if(body==null||body.Children.Count==0)return;
            var outer=body.Children[0] as StackPanel;
            var host=outer??body;
            if(host.Children.Count==0)return;
            var box=host.Children[0] as RichTextBox;
            if(box==null)return;
            var blocks=box.Document.Blocks;
            var original=blocks.ToArray();
            if(original.Length==0||original.Length>160||length>16000)return;
            // Work on parsed blocks, so a link, table or code panel is never reparsed mid-word.
            foreach(var block in original){
                var paragraph=block as System.Windows.Documents.Paragraph;
                var run=paragraph!=null&&paragraph.Inlines.Count==1?paragraph.Inlines.FirstInline as System.Windows.Documents.Run:null;
                if(run==null||run.Text.Length<10){
                    frames.Add(()=>blocks.Add(block));continue;
                }
                string full=run.Text;
                QueuePhrases(frames,full,t=>{run.Text=t;if(block.Parent==null)blocks.Add(block);});
            }
            if(frames.Count<2)return;
            blocks.Clear();
            var footer=body.Children.Cast<UIElement>().Skip(1).Concat(outer==null?Enumerable.Empty<UIElement>():outer.Children.Cast<UIElement>().Skip(1)).Where(x=>x.Visibility==Visibility.Visible).ToArray();
            foreach(var item in footer)item.Visibility=Visibility.Collapsed;
            frames.Add(()=>{foreach(var item in footer)item.Visibility=Visibility.Visible;});
        }
        if(frames.Count<2)return;
        int index=0;
        var watch=Stopwatch.StartNew();
        var clock=new System.Windows.Threading.DispatcherTimer(System.Windows.Threading.DispatcherPriority.Render){Interval=TimeSpan.FromMilliseconds(30)};
        RoutedEventHandler leave=null;
        Action<int> advance=limit=>{
            while(index<limit)frames[index++]();
            if(index==frames.Count){clock.Stop();view.Unloaded-=leave;}
        };
        leave=(sender,args)=>advance(frames.Count);
        view.Unloaded+=leave;
        clock.Tick+=(sender,args)=>{
            int ticks=1+(int)(watch.ElapsedMilliseconds/30);
            int count=Math.Min(17,frames.Count);
            advance(!WaveOn()||ticks>=count?frames.Count:Math.Min(frames.Count,Math.Max(index+1,ticks*frames.Count/count)));
        };
        advance(1);clock.Start();
    }
    void AddChatSpinner(DockPanel row){
        var spin=new RotateTransform();
        var ring=new Grid{Width=12,Height=12,Margin=new Thickness(8,0,3,0),VerticalAlignment=VerticalAlignment.Center,
            ToolTip=repairStage??"응답 중",Tag="ChatSpinner"};
        System.Windows.Automation.AutomationProperties.SetName(ring,repairStage??"응답 중");
        ring.Children.Add(new System.Windows.Shapes.Ellipse{Stroke=new SolidColorBrush(Color.FromArgb(66,131,140,151)),StrokeThickness=1.5});
        var arc=new System.Windows.Shapes.Path{Data=Geometry.Parse("M 6,0.75 A 5.25,5.25 0 0 1 10.55,8.625"),
            Stroke=repairStage==null?new SolidColorBrush(Color.FromRgb(113,122,133)):Brushes.DarkOrange,StrokeThickness=1.5,
            StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round,Width=12,Height=12,
            RenderTransformOrigin=new Point(.5,.5),RenderTransform=spin};
        ring.Children.Add(arc);
        ring.Loaded+=(s,e)=>{if(prefs.motion&&SystemParameters.ClientAreaAnimation)
            spin.BeginAnimation(RotateTransform.AngleProperty,new DoubleAnimation(0,360,TimeSpan.FromMilliseconds(900)){RepeatBehavior=RepeatBehavior.Forever});};
        ring.Unloaded+=(s,e)=>spin.BeginAnimation(RotateTransform.AngleProperty,null);
        DockPanel.SetDock(ring,Dock.Right);row.Children.Add(ring);
    }
    void UpdateModelActivity(){
        var icon=Find<System.Windows.Shapes.Path>("ModelActivity");
        bool visible=busy;
        if((icon.Visibility==Visibility.Visible)==visible)return;
        icon.Visibility=visible?Visibility.Visible:Visibility.Collapsed;
        var spin=(RotateTransform)icon.RenderTransform;
        var motion=visible && prefs.motion && SystemParameters.ClientAreaAnimation;
        spin.BeginAnimation(RotateTransform.AngleProperty,motion?new DoubleAnimation(0,360,TimeSpan.FromSeconds(1)){RepeatBehavior=RepeatBehavior.Forever}:null);
    }
    // Keep three more lines clear of the fade, then allow another three by wheel.
    const double ChatReadingSpace=3*ChatLineHeight, ChatWheelSpace=3*ChatLineHeight;
    static double LatestChatOffset(ScrollViewer scroll){
        return Math.Max(0,scroll.ScrollableHeight-ChatWheelSpace);
    }
    bool followingLatest=true;
    Action<bool> followChat;
    void FollowMessage(bool user){
        if(!user && Elsewhere && !loading)return; // 다른 채팅을 보는 중에는 뒤에서 도는 작업의 진행 줄 때문에 화면이 끌려 내려가지 않게 합니다.
        followChat(loading || user);
    }
    static Action<bool> BindChatScroll(ScrollViewer scroller,System.Windows.Controls.Primitives.ScrollBar bar,Button jump,TextBox input,Func<bool> getFollow,Action<bool> setFollow){
        var transcript=(FrameworkElement)scroller.Content;
        var margin=transcript.Margin;
        margin.Bottom+=ChatReadingSpace+ChatWheelSpace;
        transcript.Margin=margin;
        // Each view remembers its own manual position below the automatic stop.
        double extra=0;
        Action<bool> follow=reset=>{
            if(reset){setFollow(true);extra=0;}
            if(!getFollow())return;
            double target=Math.Min(scroller.ScrollableHeight,LatestChatOffset(scroller)+extra);
            if(Math.Abs(target-scroller.VerticalOffset)>.5)scroller.ScrollToVerticalOffset(target);
        };
        bar.Scroll+=(s,e)=>scroller.ScrollToVerticalOffset(e.NewValue);
        bar.PreviewMouseWheel+=(s,e)=>{scroller.RaiseEvent(new System.Windows.Input.MouseWheelEventArgs(e.MouseDevice,e.Timestamp,e.Delta){RoutedEvent=UIElement.MouseWheelEvent});e.Handled=true;};
        jump.Click+=(s,e)=>{follow(true);input.Focus();};
        scroller.ScrollChanged+=(s,e)=>{
            if(e.OriginalSource!=scroller)return;
            double gap=LatestChatOffset(scroller)-scroller.VerticalOffset;
            if(e.ExtentHeightChange!=0 || e.ViewportHeightChange!=0)follow(false);
            else if(e.VerticalChange!=0){
                extra=Math.Max(0,-gap);
                setFollow(gap<4);
            }
            jump.Visibility=!getFollow() && gap>24 ? Visibility.Visible:Visibility.Collapsed;
        };
        return follow;
    }
    void BindMotion(){
        var scroller=Find<ScrollViewer>("Scroller");
        var bar=Find<System.Windows.Controls.Primitives.ScrollBar>("ChatScrollBar");
        followChat=BindChatScroll(scroller,bar,Find<Button>("JumpLatest"),input,()=>followingLatest,value=>followingLatest=value);
        // Window-scoped handlers die with their owner; global class handlers retained closed windows.
        window.AddHandler(ContextMenuService.ContextMenuOpeningEvent,new ContextMenuEventHandler((s,e)=>{
            var element=e.OriginalSource as FrameworkElement;
            if(element!=null&&element.ContextMenu!=null)Appear(element.ContextMenu);
        }));
        window.AddHandler(UIElement.PreviewMouseDownEvent,new System.Windows.Input.MouseButtonEventHandler((s,e)=>{
            if(!prefs.motion || !SystemParameters.ClientAreaAnimation)return;
            var at=e.OriginalSource as DependencyObject;
            while(at is Visual && !(at is Button))at=VisualTreeHelper.GetParent(at);
            var button=at as Button;if(button==null||!button.IsEnabled)return;
            var scale=new ScaleTransform();button.RenderTransformOrigin=new Point(.5,.5);button.RenderTransform=scale;
            scale.BeginAnimation(ScaleTransform.ScaleXProperty,Ease(.95,1,120));scale.BeginAnimation(ScaleTransform.ScaleYProperty,Ease(.95,1,120));
        }),true);
    }
    Expander LogCard(string header, StackPanel lines){
        var template = (ControlTemplate)window.FindResource("ActivityTemplate");
        var card = new Expander {
            Template = template, Header = header, Content = lines,
            Foreground = new SolidColorBrush(Color.FromRgb(111,116,120)),
            FontSize = 14, Margin = new Thickness(0,7,0,10)
        };
        card.Expanded += (sender,e) => {
            if (e.OriginalSource == card) Appear(lines);
        };
        var summary=PlanArea(lines);
        card.Tag=summary;
        card.Expanded+=(s,e)=>{if(e.OriginalSource==card)SyncThinking(card);};
        card.Collapsed+=(s,e)=>{if(e.OriginalSource==card)SyncThinking(card);};
        messages.Children.Add(card);
        return card;
    }
    static string ElapsedLabel(long seconds){
        seconds=Math.Max(0,seconds);
        long hours=seconds/3600, minutes=(seconds%3600)/60;
        return (hours>0?hours+"시간 ":"")+(minutes>0?minutes+"분 ":"")+(seconds%60)+"초";
    }
    Button workBrowserButton;
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr hwnd,int cmd);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd,IntPtr after,int x,int y,int width,int height,uint flags);
    Action showBrowser;
    bool keepBrowserButton;
    // 사용자가 이번 작업에서 [브라우저 보기]로 작업 창을 보고 있는지(작업 창이 새로 만들어져도 보던 화면을 이어 주기 위해).
    bool workBrowserShown;
    // shown=false: 작업 창이 화면에 붙지 않은 채(백그라운드) 시작하므로 버튼이 "브라우저 보기"로 시작합니다(2026-12-13).
    // 2026-12-13 사용자 요청("이런건 할수있게 세팅을 해줘야지", "버튼 하나만 누를수있게"): Claude 구독이 로그인 안 돼 있으면
    // 채팅에 [Claude 로그인] 버튼 하나를 띄웁니다. 누르면 Claude Code 로그인 창(브라우저로 계정 확인)이 열리고,
    // 창이 닫힌 뒤 로그인이 확인되면 멈췄던 요청을 자동으로 다시 보냅니다. 비밀번호는 앱이 다루지 않고 사용자가 브라우저에서 직접 넣습니다.
    string lastRunText="";
    Button claudeLoginButton;
    static string ClaudeLauncher(){return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"npm","node_modules","@anthropic-ai","claude-code","cli-wrapper.cjs");}
    static bool ClaudeLoggedIn(){
        try{
            var info=new ProcessStartInfo("node.exe","\""+ClaudeLauncher()+"\" auth status --json"){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,StandardOutputEncoding=Encoding.UTF8};
            foreach(var k in new[]{"ANTHROPIC_API_KEY","ANTHROPIC_AUTH_TOKEN","ANTHROPIC_BASE_URL"})info.EnvironmentVariables.Remove(k);
            using(var p=Process.Start(info)){string o=p.StandardOutput.ReadToEnd();p.WaitForExit(20000);return o.Contains("\"loggedIn\": true")&&o.Contains("claude.ai");}
        }catch{return false;}
    }
    void ShowClaudeLogin(){
        if(activeLog==null)return;
        RunRemove(claudeLoginButton);
        string retry=lastRunText;
        var button=new Button{Content="Claude 로그인",HorizontalAlignment=HorizontalAlignment.Left,Padding=new Thickness(14,6,14,6),Margin=new Thickness(0,0,0,8),Background=Brushes.Black,Foreground=Brushes.White,FontWeight=FontWeights.SemiBold,Cursor=System.Windows.Input.Cursors.Hand};
        button.Click+=async(s,e)=>{
            button.IsEnabled=false;button.Content="로그인 창에서 Claude 계정을 확인해 주세요…";
            bool ok=false;
            try{
                if(!File.Exists(ClaudeLauncher()))throw new Exception("Claude Code가 설치돼 있지 않습니다.");
                var info=new ProcessStartInfo("cmd.exe","/c title Claude 로그인 && echo 브라우저가 열리면 Claude 계정으로 로그인하세요. 끝나면 이 창은 저절로 닫힙니다. && node \""+ClaudeLauncher()+"\" auth login --claudeai"){UseShellExecute=false,CreateNoWindow=false};
                foreach(var k in new[]{"ANTHROPIC_API_KEY","ANTHROPIC_AUTH_TOKEN","ANTHROPIC_BASE_URL"})info.EnvironmentVariables.Remove(k);
                var login=Process.Start(info);
                ok=await Task.Run(()=>{login.WaitForExit();return ClaudeLoggedIn();});
            }catch(Exception x){status.Text="Claude 로그인 창을 열지 못했습니다: "+x.Message;}
            if(!ok){button.IsEnabled=true;button.Content="다시 Claude 로그인";return;}
            button.Content="연결됨";RunRemove(button);claudeLoginButton=null;
            if(!String.IsNullOrWhiteSpace(retry)){status.Text="Claude 구독이 연결됐습니다 · 요청을 다시 보냅니다.";SendNow(retry);}
            else status.Text="Claude 구독이 연결됐습니다.";
        };
        claudeLoginButton=button;RunInsertAfterLog(button);
    }
    void BindBrowserButton(Action show,Action hide,bool shown=true){
        showBrowser=show;workBrowserShown=shown;
        if(activeLog==null)return;
        RunRemove(workBrowserButton);
        var button=new Button{Content=shown?"브라우저 숨기기":"브라우저 보기",HorizontalAlignment=HorizontalAlignment.Left,Padding=new Thickness(10,4,10,4),Margin=new Thickness(0,0,0,6)};
        bool visible=shown;showBrowser=()=>{show();visible=true;workBrowserShown=true;button.Content="브라우저 숨기기";};
        button.Click+=(s,e)=>{if(visible && Equals(button.Content,"브라우저 숨기기")){hide();visible=false;workBrowserShown=false;button.Content="브라우저 보기";}else showBrowser();};workBrowserButton=button;
        RunInsertAfterLog(button);
    }
    static long BrowserHandleForProcess(int pid,long requested,long main,Func<long,int> owner){
        // Chrome shares a process across windows. A lost work handle must not select a personal window.
        long candidate=requested!=0?requested:main;
        return candidate!=0 && owner(candidate)==pid?candidate:0;
    }
    void OfferWorkBrowser(int pid,long handle=0,bool side=false){
        var browser=Process.GetProcessById(pid);
        Func<IntPtr> current=()=>{
            browser.Refresh();
            return new IntPtr(BrowserHandleForProcess(pid,handle,handle==0?browser.MainWindowHandle.ToInt64():0,h=>{uint actual;GetWindowThreadProcessId(new IntPtr(h),out actual);return (int)actual;}));
        };
        Action show=async()=>{
            try{
                if(browser.HasExited){status.Text="종료된 작업 창입니다.";return;}
                var hwnd=current();
                for(int attempt=0;handle==0 && hwnd==IntPtr.Zero && attempt<20 && !browser.HasExited;attempt++){await Task.Delay(100);hwnd=current();}
                if(closed)return;
                if(hwnd==IntPtr.Zero){status.Text=handle!=0?"작업 창이 종료되었습니다.":"브라우저 창이 아직 준비되지 않았습니다. 브라우저 보기를 눌러 다시 확인하세요.";return;}
                var r=System.Windows.Forms.Screen.FromHandle(hwnd).WorkingArea;
                ShowWindowAsync(hwnd,9);
                if(!SetWindowPos(hwnd,IntPtr.Zero,r.Left+r.Width/2,r.Top,r.Width-r.Width/2,r.Height,0x0014)){status.Text="브라우저 창의 오른쪽 배치를 확인하지 못했습니다.";return;}
                SetForegroundWindow(hwnd);status.Text="";
            }catch(InvalidOperationException){status.Text="작업 창이 종료되었습니다.";}
        };
        Action hide=()=>{if(browser.HasExited)return;var hwnd=current();if(hwnd!=IntPtr.Zero)ShowWindowAsync(hwnd,6);};
        BindBrowserButton(show,hide);show();
    }
    string liveAction;
    long liveSeconds;
    StackPanel livePanel;
    TextBlock liveTime, liveSummary, liveTool;
    string repairStage;
    Expander repairCodePanel;
    StackPanel repairCodeRows;
    void ShowRepairCode(Map payload){
        if(runChat==null||liveAction==null||livePanel==null)return;
        var entries=((System.Collections.IEnumerable)payload["entries"]).OfType<Map>().ToArray();
        if(entries.Length==0)return;
        if(repairStage==null)ShowRepairStage("진단 중");
        if(repairCodePanel==null)return;
        var picker=(ComboBox)repairCodeRows.Children[0];
        var paths=entries.Select(x=>Convert.ToString(x["file"]).Split(new[]{"  ·  "},StringSplitOptions.None)[0]).Distinct(StringComparer.OrdinalIgnoreCase);
        string title=Convert.ToString(payload["title"])+"  ·  "+String.Join(", ",paths);
        var item=new ComboBoxItem{Content=title,Tag=payload,ToolTip=title};
        picker.Items.Insert(0,item);
        picker.Visibility=picker.Items.Count>1?Visibility.Visible:Visibility.Collapsed;
        picker.SelectedItem=item;
        repairCodePanel.Visibility=Visibility.Visible;
    }
    StackPanel RepairHistory(Expander panel){
        var picker=new ComboBox{Margin=new Thickness(0,4,0,6),FontSize=13,MaxDropDownHeight=240};
        System.Windows.Automation.AutomationProperties.SetName(picker,"검토 회차 선택");
        var rows=new StackPanel();
        var view=new ScrollViewer{Content=rows,MaxHeight=300,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled};
        picker.SelectionChanged+=(s,e)=>{
            var item=picker.SelectedItem as ComboBoxItem;
            if(item==null)return;
            var payload=(Map)item.Tag;
            var header=(TextBlock)panel.Header;
            header.Text=Convert.ToString(item.Content);
            header.ToolTip=header.Text;
            rows.Children.Clear();
            string reason=Convert.ToString(payload["cause"]);
            if(reason.Length>0)rows.Children.Add(new TextBlock{Text=reason,TextWrapping=TextWrapping.Wrap,FontSize=13,Foreground=Brushes.DimGray});
            foreach(var entry in ((System.Collections.IEnumerable)payload["entries"]).OfType<Map>()){
                rows.Children.Add(new TextBlock{Text=Convert.ToString(entry["file"]),FontWeight=FontWeights.SemiBold,FontSize=13,TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,8,0,4)});
                rows.Children.Add(new TextBox{Text=Convert.ToString(entry["body"]),IsReadOnly=true,AcceptsReturn=true,
                    FontFamily=new FontFamily("Cascadia Mono, Consolas, Malgun Gothic"),FontSize=12.5,
                    HorizontalScrollBarVisibility=ScrollBarVisibility.Auto,VerticalScrollBarVisibility=ScrollBarVisibility.Disabled,
                    Padding=new Thickness(9,7,9,7),BorderThickness=new Thickness(0),Background=Brushes.WhiteSmoke,Foreground=Brushes.DarkSlateGray});
            }
            view.ScrollToTop();
        };
        var content=new StackPanel();
        content.Children.Add(picker);content.Children.Add(view);
        panel.Content=new Border{BorderThickness=new Thickness(1,0,0,0),BorderBrush=Brushes.Gainsboro,Margin=new Thickness(7,3,0,6),Padding=new Thickness(15,0,0,0),Child=content};
        return content;
    }
    void ShowRepairStage(string stage){
        if(livePanel==null||runChat==null||repairStage==stage)return;
        repairStage=stage;
        ShowPhase(stage=="진단 중"?"실패 원인 확인 중":stage=="검사 중"?"수정 결과 검사 중":"코드 개선 중");
        if(repairCodePanel==null){
            repairCodePanel=new Expander{Style=(Style)window.FindResource("RepairDisclosure"),
                Header=new TextBlock{FontSize=14,Foreground=Brushes.DimGray,TextWrapping=TextWrapping.Wrap},
                Visibility=Visibility.Collapsed,Margin=new Thickness(0,3,0,5)};
            repairCodeRows=RepairHistory(repairCodePanel);
            livePanel.Children.Insert(0,repairCodePanel);
        }
        Filter();
    }
    TextBlock phaseLabel;
    StackPanel phaseDots;
    string phaseName;
    StackPanel ProgressDots(){
        var phaseDots=new StackPanel{Orientation=Orientation.Horizontal,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(0,0,8,0)};
        for(int i=0;i<3;i++){
            var lift=new TranslateTransform();
            var dot=new System.Windows.Shapes.Ellipse{Width=5,Height=5,Fill=new SolidColorBrush(Color.FromRgb(48,110,196)),Margin=new Thickness(0,0,3,0),RenderTransform=lift};
            var delay=TimeSpan.FromMilliseconds(i*145);
            dot.IsVisibleChanged+=(sender,args)=>{
                bool play=dot.IsVisible&&WaveOn();
                lift.BeginAnimation(TranslateTransform.YProperty,play?new DoubleAnimation(1.5,-2.5,TimeSpan.FromMilliseconds(430)){AutoReverse=true,BeginTime=delay,RepeatBehavior=RepeatBehavior.Forever,EasingFunction=new SineEase{EasingMode=EasingMode.EaseInOut}}:null);
                dot.BeginAnimation(UIElement.OpacityProperty,play?new DoubleAnimation(.35,1,TimeSpan.FromMilliseconds(430)){AutoReverse=true,BeginTime=delay,RepeatBehavior=RepeatBehavior.Forever}:null);
            };
            phaseDots.Children.Add(dot);
        }
        return phaseDots;
    }
    StackPanel PhaseStrip(){
        var bar=new StackPanel{Orientation=Orientation.Horizontal,Margin=new Thickness(2,8,0,6)};
        phaseDots=ProgressDots();
        bar.Children.Add(phaseDots);
        phaseLabel=new TextBlock{FontSize=14,FontWeight=FontWeights.SemiBold,Foreground=new SolidColorBrush(Color.FromRgb(35,85,151)),VerticalAlignment=VerticalAlignment.Center,MaxWidth=420,TextTrimming=TextTrimming.CharacterEllipsis};
        var caption=phaseLabel;
        var blue=Color.FromRgb(35,85,151);
        var brush=new LinearGradientBrush{StartPoint=new Point(0,0),EndPoint=new Point(1,0)};
        brush.GradientStops.Add(new GradientStop(blue,0));
        brush.GradientStops.Add(new GradientStop(Color.FromRgb(37,144,190),.5));
        brush.GradientStops.Add(new GradientStop(blue,1));
        var travel=new TranslateTransform();
        brush.RelativeTransform=travel;
        caption.Foreground=brush;
        Action animate=()=>{
            bool play=!ReservationWaiting&&caption.IsVisible&&WaveOn()&&String.IsNullOrEmpty(pendingAsk);
            travel.BeginAnimation(TranslateTransform.XProperty,play?new DoubleAnimation(-1,1,TimeSpan.FromMilliseconds(1850)){RepeatBehavior=RepeatBehavior.Forever}:null);
        };
        caption.IsVisibleChanged+=(s,e)=>animate();
        phaseDots.IsVisibleChanged+=(s,e)=>animate();
        bar.Children.Add(phaseLabel);
        liveTime.Margin=new Thickness(12,0,0,0);liveTime.VerticalAlignment=VerticalAlignment.Center;
        liveTime.FontSize=12;bar.Children.Add(liveTime);
        phaseName="요청 확인 중";return bar;
    }
    bool leaseParked;
    bool ReservationWaiting{get{return phaseName=="예약 대기 중" && liveAction!=null;}}
    string wakeLabel="",currentMedia="";
    TextBlock waitDetail;
    void ShowPhase(string name){
        if(phaseLabel==null||liveAction==null)return;
        bool wasWaiting=ReservationWaiting;
        phaseName=name;
        if(wasWaiting!=ReservationWaiting){
            if(!closed&&busy)Filter();
            var badge=Find<TextBlock>("RunningPhase");
            if(badge!=null)badge.Text=ReservationWaiting?"예약 대기":"작업 중";
            if(ReservationWaiting){StopShimmer();RunQueue();}
            if(waitDetail!=null){
                waitDetail.Visibility=ReservationWaiting?Visibility.Visible:Visibility.Collapsed;
                waitDetail.Text=currentMedia.Length>0?currentMedia+"\n다른 채팅에서 바로 작업할 수 있어요.":"다른 채팅에서 바로 작업할 수 있어요.";
            }
            if(send!=null)SyncSendButton();
        }
        RefreshLiveHeader();
    }
    void UpdatePhase(string label,bool thinking){
        if((leaseParked||ReservationWaiting)&&label.StartsWith("다른 채팅의 작업이 끝나기를 기다리는 중"))return;
        if(label.StartsWith("⏳ ")&&label.Contains(" 확인 예약")){
            wakeLabel=label.Substring(2).Split(new[]{" 확인 예약"},StringSplitOptions.None)[0].Trim()+" 확인 예정";
            ShowPhase("예약 대기 중");return;
        }
        if(label.StartsWith("◆")){
            try{
                var r=json.Deserialize<Map>(label.Substring(1));
                if(r.ContainsKey("detail")){
                    var match=System.Text.RegularExpressions.Regex.Match(Convert.ToString(r["detail"]),@"\[\d+주차\s*\d+차시\]\s*[^\r\n]{1,100}");
                    if(match.Success)currentMedia=match.Value;
                }
                if(!r.ContainsKey("kind")||Convert.ToString(r["kind"])!="step")return;
                string tool=r.ContainsKey("tool")?Convert.ToString(r["tool"]):"";
                if(r.ContainsKey("pending")&&Equals(r["pending"],true)){
                    ShowPhase(tool=="run"||tool=="terminal"?"명령 실행 중":tool=="list"?"폴더 목록 확인 중":tool=="read"?"파일 읽는 중":"작업 실행 중");
                }else ShowPhase(String.Empty);
            }catch(ArgumentException){}catch(InvalidOperationException){}
            return;
        }
        if(label.Contains("개선")||label.Contains("자가 수정")||label.Contains("수정 중"))ShowPhase("코드 개선 중");
        else if(label.Contains("진단"))ShowPhase("실패 원인 확인 중");
        else if(thinking||label.Contains("응답")||label.Contains("모델이 요청"))ShowPhase(String.Empty);
        else if(label.Contains("명령")&&label.Contains("실행"))ShowPhase(label.Contains("했습니다")?"실행 결과 확인 중":"명령 실행 중");
        else ShowPhase("요청 처리 중");
    }
    void RefreshLiveHeader(){
        if(liveAction==null || liveTime==null)return;
        liveTime.Text=ElapsedLabel(liveSeconds)+(String.IsNullOrEmpty(pendingAsk)?" 동안 작업 중입니다":" 동안 사용자 확인을 기다리고 있습니다");
        if(phaseLabel!=null){
            bool waiting=!String.IsNullOrEmpty(pendingAsk);
            phaseDots.Visibility=waiting||ReservationWaiting?Visibility.Collapsed:Visibility.Visible;
            string caption=waiting?"사용자 확인 대기":phaseName;
            phaseLabel.Visibility=String.IsNullOrEmpty(caption)?Visibility.Collapsed:Visibility.Visible;
            if(phaseLabel.Text!=caption){
                phaseLabel.Text=caption;
                if(WaveOn())Appear(phaseLabel);
            }
            liveTime.Text=ReservationWaiting&&!waiting?wakeLabel:ElapsedLabel(liveSeconds);
        }
        if(activeLog!=null)activeLog.ToolTip=liveTime.Text;
    }
    void UpdateActivityTime(Stopwatch elapsed){
        liveSeconds=(long)elapsed.Elapsed.TotalSeconds;RefreshLiveHeader();
    }
    void BeginActivity(){
        leaseParked=false;wakeLabel="";
        keepBrowserButton=false;workBrowserButton=null;showBrowser=null;workBrowserShown=false;
        activeLines=new StackPanel{Margin=new Thickness(1,7,0,2)};
        liveAction="요청을 확인하고 있습니다.";liveSeconds=0;activeLog=LogCard(liveAction,activeLines);activeLog.HorizontalAlignment=HorizontalAlignment.Stretch;
        activeLog.IsExpanded=true;StartShimmer(activeLog);
        livePanel=new StackPanel{Margin=new Thickness(0,2,0,8)};
        liveTime=new TextBlock{FontSize=14,Foreground=Brushes.Gray};
        livePanel.Children.Add(PhaseStrip());
        currentMedia="";
        waitDetail=new TextBlock{TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,4,0,6),Foreground=Brushes.DimGray,Visibility=Visibility.Collapsed};
        livePanel.Children.Add(waitDetail);
        liveSummary=new TextBlock{Text=liveAction,TextWrapping=TextWrapping.Wrap,FontSize=14};
        activeLog.Header=liveSummary.Text;
        liveTool=new TextBlock{FontSize=14,Foreground=Brushes.DimGray,TextTrimming=TextTrimming.CharacterEllipsis,Margin=new Thickness(0,10,0,0),Visibility=Visibility.Collapsed};

        messages.Children.Insert(messages.Children.IndexOf(activeLog)+1,livePanel);
        LogLine(activeLines,liveAction);RefreshLiveHeader();FollowMessage(false);
    }
    static FrameworkElement TerminalIcon(){
        var drawing=new System.Windows.Shapes.Path{
            Data=Geometry.Parse("M2,2.5 H12 Q13.5,2.5 13.5,4 V12 Q13.5,13.5 12,13.5 H2 Q0.5,13.5 0.5,12 V4 Q0.5,2.5 2,2.5 Z M3.4,6 L5.4,8 L3.4,10 M7.3,10 H10.2"),
            Stroke=Brushes.Gray,StrokeThickness=1.05,StrokeLineJoin=PenLineJoin.Round,StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round,
            Width=14,Height=16,Margin=new Thickness(0,0,7,0),VerticalAlignment=VerticalAlignment.Center};
        return drawing;
    }
    static string ActivityIcon(string action){
        if(action.Contains("명령")||action.Contains("코드 실행")||action=="terminal"||action=="run")return "\uE756";
        if(action.Contains("검색")||action=="find_file")return "\uE721";
        if(action.Contains("브라우저")||action.Contains("페이지")||action.Contains("주소"))return "\uE774";
        if(action.Contains("화면")||action.Contains("스크롤")||action.Contains("클릭")||action.Contains("창 "))return "\uE7F4";
        if(action.Contains("파일")||action.Contains("문서")||action.StartsWith("make_"))return "\uE8A5";
        if(action=="생각 중")return "\uE712";
        return "\uE946";
    }
    StackPanel PlanArea(StackPanel lines){
        var area=lines.Tag as StackPanel;
        if(area!=null)return area;
        area=new StackPanel();
        var thinking=ThinkingLabel(prefs.motion);
        thinking.Visibility=Visibility.Collapsed;
        area.Children.Add(thinking);
        lines.Tag=area;
        return area;
    }
    static void SyncThinking(Expander card){
        var area=card.Tag as StackPanel;
        if(area==null)return;
        var hint=(TextBlock)area.Children[0];
        hint.Visibility=!card.IsExpanded&&Equals(hint.Tag,true)?Visibility.Visible:Visibility.Collapsed;
    }
    static void ShowThinking(Expander card,string label){
        if(card==null||!(card.Tag is StackPanel))return;
        var hint=(TextBlock)((StackPanel)card.Tag).Children[0];
        hint.Tag=label!=null;
        if(label!=null)hint.Text=label.Contains("Gemini")||label.Contains("제미나이")?"Gemini가 생각 중":label.Contains("Claude")?"Claude가 생각 중":"생각 중";
        SyncThinking(card);
    }
    static bool IsThinkingStatus(string label){
        if(System.Text.RegularExpressions.Regex.IsMatch(label,@"^(?:진행 \d+/\d+ · )?(?:Gemini|제미나이|Claude|GPT|ChatGPT)(?: 구독| 웹| API)?(?: · 응답을 기다리는 중|가? 생각 ?중)(?: \(\d+초\))?$"))return true;
        return label=="생각 중"||label=="요청을 이해하고 있습니다."||label=="다음 행동을 정하고 있습니다."||label=="요청을 정확한 작업 명세로 바꾸고 있습니다.";
    }
    // One mask spans the whole label even when WPF splits it into glyph runs.
    static void SweepOnce(TextBlock line){
        if(!SystemParameters.ClientAreaAnimation)return;
        var mask=new LinearGradientBrush{StartPoint=new Point(0,0),EndPoint=new Point(1,0)};
        var light=Color.FromArgb(112,0,0,0);
        mask.GradientStops.Add(new GradientStop(Colors.Black,0));
        mask.GradientStops.Add(new GradientStop(light,.4));
        mask.GradientStops.Add(new GradientStop(light,.6));
        mask.GradientStops.Add(new GradientStop(Colors.Black,1));
        var move=new TranslateTransform(-1,0);mask.RelativeTransform=move;
        line.OpacityMask=mask;
        var pass=new DoubleAnimation(-1,1,TimeSpan.FromMilliseconds(1150)){FillBehavior=FillBehavior.Stop};
        pass.Completed+=(s,e)=>{if(line.OpacityMask==mask)line.OpacityMask=null;};
        move.BeginAnimation(TranslateTransform.XProperty,pass);
    }
    static TextBlock ThinkingLabel(bool motion){
        var label=new TextBlock{Text="생각 중",Foreground=Brushes.DimGray,FontSize=14,HorizontalAlignment=HorizontalAlignment.Left};
        if(motion)label.IsVisibleChanged+=(s,e)=>{if(label.IsVisible)SweepOnce(label);else label.OpacityMask=null;};
        return label;
    }
    RichTextBox LogDocument(StackPanel panel){
        var existing=panel.Children.OfType<RichTextBox>().FirstOrDefault();
        if(existing!=null)return existing;
        var detail=new RichTextBox(new System.Windows.Documents.FlowDocument{PagePadding=new Thickness(0),FontFamily=window.FontFamily,FontSize=ChatFontSize,LineHeight=ChatLineHeight}){IsReadOnly=true,IsDocumentEnabled=true,BorderThickness=new Thickness(0),Padding=new Thickness(0),Background=Brushes.Transparent,Foreground=new SolidColorBrush(Color.FromRgb(119,119,119)),FontSize=14,VerticalScrollBarVisibility=ScrollBarVisibility.Disabled,HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled};
        var menu=new ContextMenu();
        menu.Items.Add(new MenuItem{Header="선택한 내용 복사",Command=System.Windows.Input.ApplicationCommands.Copy,CommandTarget=detail});
        menu.Items.Add(new MenuItem{Header="전체 선택",Command=System.Windows.Input.ApplicationCommands.SelectAll,CommandTarget=detail});
        var copyAll=new MenuItem{Header="작업 내역 전체 복사"};
        copyAll.Click+=(s,e)=>{try{Clipboard.SetText(new System.Windows.Documents.TextRange(detail.Document.ContentStart,detail.Document.ContentEnd).Text);}catch(Exception err){status.Text="복사 실패: "+err.Message;}};
        menu.Items.Add(copyAll);detail.ContextMenu=menu;panel.Children.Add(detail);
        return detail;
    }
    void RemoveThinkingRow(StackPanel panel){
        if(panel==null)return;
        var detail=panel.Children.OfType<RichTextBox>().FirstOrDefault();
        if(detail==null)return;
        var last=detail.Document.Blocks.LastBlock;
        if(last!=null&&Equals(last.Tag,"생각 중"))detail.Document.Blocks.Remove(last);
    }
    void SettleTodos(StackPanel panel,string outcome){
        if(panel==null)return;
        var area=panel.Tag as StackPanel;
        if(area==null)return;
        var box=area.Children.OfType<RichTextBox>().FirstOrDefault();
        if(box==null)return;
        foreach(var p in box.Document.Blocks.OfType<System.Windows.Documents.Paragraph>()){
            if(!Convert.ToString(p.Tag).StartsWith("할 일\n"))continue;
            foreach(var r in p.Inlines.OfType<System.Windows.Documents.Run>()){
                if(r.Tag==null)continue;
                var brush=r.Foreground as LinearGradientBrush;
                if(brush!=null)foreach(var stop in brush.GradientStops)stop.BeginAnimation(GradientStop.OffsetProperty,null);
                if(Equals(r.Tag,"done")||outcome=="작업 완료"||outcome=="답변 완료")r.Foreground=Brushes.Black;
                else r.ClearValue(System.Windows.Documents.TextElement.ForegroundProperty);
            }
        }
    }
    Brush TodoHighlight(){
        if(!WaveOn())return Brushes.DimGray;
        var brush=new LinearGradientBrush{StartPoint=new Point(0,0),EndPoint=new Point(1,0)};
        for(int i=0;i<3;i++){
            double start=(i-2)*0.22;
            var stop=new GradientStop(i==1?Colors.Silver:Colors.DarkSlateGray,start);
            stop.BeginAnimation(GradientStop.OffsetProperty,new DoubleAnimation(start,start+1.44,TimeSpan.FromSeconds(1.7)){RepeatBehavior=RepeatBehavior.Forever});
            brush.GradientStops.Add(stop);
        }
        return brush;
    }
    void ShowTodos(StackPanel panel,string[] rows,bool[] done){
        var area=PlanArea(panel);
        var blocks=LogDocument(area).Document.Blocks;
        var p=blocks.OfType<System.Windows.Documents.Paragraph>().LastOrDefault(x=>Convert.ToString(x.Tag).StartsWith("할 일\n"));
        if(p==null){
            p=new System.Windows.Documents.Paragraph{Margin=new Thickness(0,4,0,4)};
            blocks.Add(p);
        }else{
            SettleTodos(panel,"");
            var old=Convert.ToString(p.Tag).Split('\n');
            for(int i=0;i<rows.Length&&i+1<old.Length;i++)
                if(old[i+1].StartsWith(rows[i]+" (",StringComparison.Ordinal))rows[i]=old[i+1];
            p.Inlines.Clear();
        }
        p.Tag="할 일\n"+String.Join("\n",rows);
        p.Inlines.Add(new System.Windows.Documents.Run("작업 계획"){FontWeight=FontWeights.SemiBold});
        int current=panel==activeLines&&liveAction!=null?Array.IndexOf(done,false):-1;
        for(int i=0;i<rows.Length;i++){
            var run=new System.Windows.Documents.Run(rows[i]){Tag=done[i]?"done":i==current?"current":"waiting"};
            if(done[i])run.Foreground=Brushes.Black;
            else if(i==current)run.Foreground=TodoHighlight();
            p.Inlines.Add(new System.Windows.Documents.LineBreak());
            p.Inlines.Add(run);
        }
    }
    void LogLine(StackPanel panel,string label){
        if(String.IsNullOrWhiteSpace(label))return;
        var owner=panel==activeLines&&liveAction!=null?activeLog:parallelLog!=null&&parallelLog.Content==panel?parallelLog:null;
        bool thinking=IsThinkingStatus(label);
        ShowThinking(owner,thinking?label:null);
        if(thinking){if(owner==activeLog&&owner!=null)UpdatePhase(label,true);return;}
        if(label.StartsWith("할 일\n")){
            var rows=label.Replace("\r","").Split('\n').Skip(1).Where(row=>!String.IsNullOrWhiteSpace(row)).ToArray();
            if(rows.Length>0)ShowTodos(panel,rows,new bool[rows.Length]);
            return;
        }
        if(label.StartsWith("◆{\"kind\":\"todo\"",StringComparison.Ordinal)){
            Map data;
            try{data=json.Deserialize<Map>(label.Substring(1));}
            catch(ArgumentException){return;}
            catch(InvalidOperationException){return;}
            object raw;
            if(data==null||!data.TryGetValue("steps",out raw))return;
            var entries=raw as System.Collections.IEnumerable;
            if(entries==null)return;
            var steps=entries.OfType<Map>().Select(step=>{
                object title,done;
                return new{
                    Title=step.TryGetValue("title",out title)?title as string:null,
                    Done=step.TryGetValue("done",out done)&&Equals(done,true)
                };
            }).Where(step=>!String.IsNullOrWhiteSpace(step.Title)).ToArray();
            if(steps.Length>0)ShowTodos(panel,steps.Select((step,i)=>(i+1)+". "+step.Title).ToArray(),steps.Select(step=>step.Done).ToArray());
            return;
        }
        const string modelNotice=" 모델이 요청을 처리하고 있습니다.";
        if(panel==activeLines && label.EndsWith(modelNotice,StringComparison.Ordinal)){
            var used=label.Substring(0,label.Length-modelNotice.Length).Trim();
            if(used.Length>0 && used!=runningModel){runningModel=used;try{UpdateModelChip();}catch{}}
        }

        if(panel==activeLines && liveAction!=null){
            UpdatePhase(label,thinking);
            if(label.StartsWith("실패 진단 ·"))ShowRepairStage("진단 중");
            if(label.StartsWith("자가 수정 ·"))ShowRepairStage(label.Contains("백업")?"검사 중":"수정 중");

            if(!thinking){
                var summary=label.StartsWith("📷 ")?"화면 확인":StepHeadline(label).Replace("\r"," ").Replace("\n"," ");
                liveAction=summary.Length>110?summary.Substring(0,109)+"…":summary;
                bool changed=System.Text.RegularExpressions.Regex.Replace(liveSummary.Text,@"\s*\(\d+초\)$","")!=System.Text.RegularExpressions.Regex.Replace(liveAction,@"\s*\(\d+초\)$","");
                liveSummary.Text=liveAction;activeLog.Header=label.StartsWith("◆")||label.StartsWith("작업 계획 · ")?"작업 중":liveAction;
                if(!ReservationWaiting&&changed&&activeLog.IsLoaded)StartShimmer(activeLog);
            }
            RefreshLiveHeader();
        }
        var detail=LogDocument(panel);
        var blocks=detail.Document.Blocks;
        var previous=blocks.LastBlock;
        if(previous!=null&&Equals(previous.Tag,label))return;
        // "… (N초)"처럼 걸린 시간만 바뀌는 줄은 새로 쌓지 않고 같은 줄을 바꿉니다.
        var timed=new System.Text.RegularExpressions.Regex(@"\s\(\d+초\)$");
        // 파도치는 줄은 시간 숫자만 바꿉니다(줄을 새로 만들면 파도가 처음부터 다시 시작돼 끊겨 보입니다).
        if(previous!=null && previous==waveParagraph && waveTime!=null && timed.IsMatch(label) && timed.Replace(waveLabel??"","")==timed.Replace(label,"")){
            waveTime.Text=timed.Match(label).Value;previous.Tag=label;waveLabel=label;return;
        }
        // 작업 기록 정리(2026-12-08): "◆{…}" 줄은 "클릭함 · 파일 수정함 · … 실패"처럼 한 줄씩 구분선이 있는 목록으로,
        // 모델이 한 말은 짙은 글씨 한 줄로 그립니다. 목록이 생긴 뒤의 "…하고 있어요" 상태 줄은 맨 위 제목만 바꾸고 쌓지 않습니다.
        // 2회차 검토 반영: 이 경우에도 단계가 넘어간 것이므로 이전 대기 줄의 파도는 멈춥니다(줄 지우기보다 먼저 판단).
        if(!label.StartsWith("◆{") && blocks.Any(x=>Convert.ToString(x.Tag).StartsWith("◆")) && IsStatusOnly(label)){if(panel==activeLines)StopWave();return;}
        if(panel==activeLines)StopWave(); // 새 줄이 오면 이전 줄의 파도는 멈추고 보통 글씨로 돌아갑니다(아래에서 지워질 줄이어도 먼저 멈춤).
        if(previous!=null && timed.IsMatch(label) && timed.Replace(Convert.ToString(previous.Tag)??"","")==timed.Replace(label,""))blocks.Remove(previous);
        RemoveThinkingRow(panel);
        if(label.StartsWith("모델 불러오는 중")&&previous!=null&&Convert.ToString(previous.Tag).StartsWith("모델 불러오는 중"))blocks.Remove(previous);
        if(label.StartsWith("◆{\"kind\":\"say\"")||label.StartsWith("작업 계획 · ")||System.Text.RegularExpressions.Regex.IsMatch(label,@"^\(\d+/\d+\) ")){
            string speech=StepHeadline(label);
            if(panel.Tag is StackPanel && ((StackPanel)panel.Tag).Children.Count>1 &&
                (speech.StartsWith("이 순서로 진행할게요. ")||speech.StartsWith("계획을 조정했습니다. ")))return;
            if(label.StartsWith("작업 계획 · "))speech=label.Substring("작업 계획 · ".Length).Split('\n')[0];
            if(String.IsNullOrWhiteSpace(speech))return;
            var note=new TextBlock{Text=speech,FontFamily=window.FontFamily,FontWeight=FontWeights.Normal,FontSize=ChatFontSize,LineHeight=ChatLineHeight,TextWrapping=TextWrapping.Wrap,Foreground=new SolidColorBrush(Color.FromRgb(35,35,35)),Margin=new Thickness(0,8,0,6)};
            blocks.Add(new System.Windows.Documents.BlockUIContainer(note){Tag=label,Margin=new Thickness(0)});
            if(panel==activeLines||(parallelLog!=null&&parallelLog.Content==panel)){
                RevealReply(note,speech.Length);
                if(panel==activeLines)FollowMessage(false);
            }
            // 원하는 작업은 요약 한 문장만 보이고, 누르면 상세가 펼쳐집니다.
            string wished=SayDetail(label);
            if(wished!=""){
                var wish=new Expander{Template=(ControlTemplate)window.FindResource("ActivityTemplate"),Header="상세 보기",Foreground=Brushes.Gray,Content=new TextBlock{Text=wished,FontFamily=window.FontFamily,FontSize=ChatFontSize,TextWrapping=TextWrapping.Wrap,LineHeight=ChatLineHeight,Margin=new Thickness(12,5,0,6)}};
                wish.Expanded+=(o,e)=>wish.Header="상세 접기";
                wish.Collapsed+=(o,e)=>wish.Header="상세 보기";
                blocks.Add(new System.Windows.Documents.BlockUIContainer(wish){Tag="◆wish",Margin=new Thickness(0)});
            }
            if(!label.StartsWith("작업 계획 · "))return;
            int split=label.IndexOf('\n');
            if(split<0)return;
            var plan=new Expander{Template=(ControlTemplate)window.FindResource("ActivityTemplate"),Header="실행 순서와 완료 기준",Foreground=Brushes.Gray,Content=new TextBlock{Text=label.Substring(split+1),FontFamily=window.FontFamily,FontSize=ChatFontSize,TextWrapping=TextWrapping.Wrap,LineHeight=ChatLineHeight,Margin=new Thickness(12,5,0,6)}};
            blocks.Add(new System.Windows.Documents.BlockUIContainer(plan){Tag="◆plan",Margin=new Thickness(0)});
            return;
        }
        if(label.StartsWith("◆{")){AddStepRow(panel,blocks,label);return;}
        if(label.StartsWith("📷 ")){
            var list=StepBox(panel,blocks);
            var last=list.Children.OfType<Border>().LastOrDefault();
            var file=label.Substring("📷 ".Length).Trim();
            if(last!=null && ((StackPanel)last.Child).Tag!=null){
                AddStepRow(panel,blocks,(string)last.Tag,last,file);
            }else AddStepRow(panel,blocks,"◆"+json.Serialize(new {label="화면 확인",tool="screenshot",ok=File.Exists(file)}),null,file);
            return;
        }
        var paragraph=new System.Windows.Documents.Paragraph{Tag=label,Margin=new Thickness(0,4,0,4)};
        // 여러 줄 문구("요청 정리\n① …\n② …")는 줄마다 끊어 보여 줍니다.
        var parts=label.Replace("\r","").Split('\n');
        // 작업 중 맨 아래 상태 줄(예: "진행 3/5 · Claude 구독 · 응답을 기다리는 중 (15초)")은 글자가 왼쪽부터 오른쪽으로 파도치게 그립니다(2026-12-09).
        if(panel==activeLines && liveAction!=null && parts.Length==1 && WaveOn()){
            var tm=timed.Match(label);string body=tm.Success?label.Substring(0,tm.Index):label;
            waveTime=new TextBlock{Text=tm.Success?tm.Value:"",FontSize=14,Foreground=new SolidColorBrush(Color.FromRgb(150,154,158))};
            paragraph.Inlines.Add(new System.Windows.Documents.InlineUIContainer(WaveText(body,14,waveTime)){BaselineAlignment=BaselineAlignment.Center});
            blocks.Add(paragraph);waveParagraph=paragraph;waveLabel=label;
            return;
        }
        for(int k=0;k<parts.Length;k++){if(k>0)paragraph.Inlines.Add(new System.Windows.Documents.LineBreak());paragraph.Inlines.Add(new System.Windows.Documents.Run(parts[k]));}
        blocks.Add(paragraph);
    }

    static bool IsStatusOnly(string label){
        if(new System.Text.RegularExpressions.Regex(@"\(\d+초\)$").IsMatch(label))return false; // "응답을 기다리는 중 (N초)" 같은 시간 줄은 박스 사이에 그대로 보여 줍니다(사용자 요청).
        return new System.Text.RegularExpressions.Regex(@"(?:있어요|있습니다|중입니다|중이에요|기다리는 중)\.?$").IsMatch(label.Trim());
    }
    string StepHeadline(string label){
        if(!label.StartsWith("◆{"))return label;
        try{var r=json.Deserialize<Map>(label.Substring(1));object v;
            if(r.TryGetValue("label",out v)&&v!=null)return Convert.ToString(v);
            if(r.TryGetValue("text",out v)&&v!=null)return Convert.ToString(v);
        }catch{}
        return "작업 중";
    }
    string SayDetail(string label){
        if(!label.StartsWith("◆{\"kind\":\"say\""))return "";
        try{object v;return json.Deserialize<Map>(label.Substring(1)).TryGetValue("detail",out v)&&v!=null?Convert.ToString(v).Trim():"";}catch{return "";}
    }
    // 단계 목록 박스(2026-12-08): 연속된 단계·설명 줄을 둥근 테두리 박스 하나에 담고 줄 사이에 구분선을 넣습니다.
    StackPanel StepBox(StackPanel panel,System.Windows.Documents.BlockCollection blocks){
        var last=blocks.LastBlock as System.Windows.Documents.BlockUIContainer;
        if(last!=null&&Equals(last.Tag,"◆box")){var held=(last.Child as Border);if(held!=null&&held.Tag is StackPanel)return (StackPanel)held.Tag;}
        var list=new StackPanel();
        var group=new Expander{Template=(ControlTemplate)window.FindResource("ActivityTemplate"),Content=list,Foreground=Brushes.Gray,FontSize=14};
        group.Expanded+=(s,e)=>{if(e.OriginalSource==group)Appear(list);};
        group.PreviewMouseLeftButtonDown+=(s,e)=>{
            var toggle=group.Template.FindName("HeaderSite",group) as System.Windows.Controls.Primitives.ToggleButton;
            if(toggle!=null&&toggle.IsMouseOver){e.Handled=true;group.IsExpanded=!group.IsExpanded;}
        };
        list.Tag=group;
        var frame=new Border{Child=group,Tag=list,Margin=new Thickness(0,4,0,6)};
        blocks.Add(new System.Windows.Documents.BlockUIContainer(frame){Tag="◆box",Margin=new Thickness(0)});Appear(frame);
        return list;
    }
    static System.Windows.Media.Imaging.BitmapImage CaptureBitmap(string path,int width){
        var bmp=new System.Windows.Media.Imaging.BitmapImage();
        using(var input=File.OpenRead(path)){
            bmp.BeginInit();bmp.CacheOption=System.Windows.Media.Imaging.BitmapCacheOption.OnLoad;
            bmp.StreamSource=input;if(width>0)bmp.DecodePixelWidth=width;bmp.EndInit();bmp.Freeze();
        }
        return bmp;
    }
    void OpenCapture(string path){
        try{
            var bmp=CaptureBitmap(path,0);
            var image=new Image{Source=bmp,Stretch=Stretch.Uniform};
            var view=new ScrollViewer{Content=image,HorizontalScrollBarVisibility=ScrollBarVisibility.Auto,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
            var viewer=new Window{Owner=window,Title="화면 크게 보기 · 휠로 확대/축소 · 두 번 클릭하면 화면 맞춤",WindowStartupLocation=WindowStartupLocation.CenterOwner,
                Width=Math.Min(1200,SystemParameters.WorkArea.Width*.9),Height=Math.Min(850,SystemParameters.WorkArea.Height*.9),Background=Brushes.Black,Content=view};
            double zoom=1;
            Action fit=delegate{zoom=Math.Min(Math.Max(1,view.ActualWidth-2)/bmp.PixelWidth,Math.Max(1,view.ActualHeight-2)/bmp.PixelHeight);image.Width=bmp.PixelWidth*zoom;};
            view.SizeChanged+=(o,e)=>fit();
            view.PreviewMouseWheel+=(o,e)=>{
                var pt=e.GetPosition(image);var cursor=e.GetPosition(view);
                double next=Math.Max(.01,Math.Min(16,zoom*(e.Delta>0?1.25:.8)));
                image.Width=bmp.PixelWidth*next;
                view.ScrollToHorizontalOffset(pt.X*next/zoom-cursor.X);
                view.ScrollToVerticalOffset(pt.Y*next/zoom-cursor.Y);
                zoom=next;e.Handled=true;
            };
            view.PreviewMouseLeftButtonDown+=(o,e)=>{if(e.ClickCount==2)fit();};
            viewer.PreviewKeyDown+=(o,e)=>{if(e.Key==System.Windows.Input.Key.Escape)viewer.Close();};
            viewer.Show();
        }catch(Exception){CardNotice.Show("캡처 원본을 열 수 없습니다.","화면 크게 보기");}
    }
    void AddStepRow(StackPanel panel,System.Windows.Documents.BlockCollection blocks,string label,Border target=null,string capture=null){
        Map r;try{r=json.Deserialize<Map>(label.Substring(1));}catch{return;}
        object v;
        string kind=r.TryGetValue("kind",out v)?Convert.ToString(v):"step";
        bool ok=!(r.TryGetValue("ok",out v)&&Equals(v,false));
        string text=kind=="say"?(r.TryGetValue("text",out v)?Convert.ToString(v):""):(r.TryGetValue("label",out v)?Convert.ToString(v):"");
        string more=kind=="say"?"":(r.TryGetValue("detail",out v)?Convert.ToString(v).Trim():"");
        string asked=kind=="say"?"":(r.TryGetValue("request",out v)&&v!=null?Convert.ToString(v).Trim():"");
        if(text.Trim().Length==0)return;
        if(kind!="say"){
            foreach(string suffix in new[]{" · 응답 확인"," · 명령 응답을 확인했어요"," 실패 또는 미확인"," 실패"})
                if(text.EndsWith(suffix,StringComparison.Ordinal)&&text.Length>suffix.Length){text=text.Substring(0,text.Length-suffix.Length);break;}
        }
        // 진행 중 줄(pending)은 같은 id의 완료 줄이 오면 그 자리에서 바뀝니다. 아이콘은 도구 종류로 고릅니다.
        string rid=r.TryGetValue("id",out v)&&v!=null?Convert.ToString(v):"";
        bool pending=r.TryGetValue("pending",out v)&&Equals(v,true);
        string tool=r.TryGetValue("tool",out v)&&v!=null?Convert.ToString(v):"";
        Border old=target??(rid.Length>0?FindStepRow(blocks,rid):null);
        var list=old!=null&&old.Parent is StackPanel?(StackPanel)old.Parent:StepBox(panel,blocks);
        var row=new Grid{Background=Brushes.Transparent};
        row.ColumnDefinitions.Add(new ColumnDefinition{Width=GridLength.Auto});
        row.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(1,GridUnitType.Star)});
        row.ColumnDefinitions.Add(new ColumnDefinition{Width=GridLength.Auto});
        row.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(19)});
        var title=new TextBlock{FontSize=14,TextWrapping=TextWrapping.Wrap,Foreground=new SolidColorBrush(kind=="say"?Color.FromRgb(40,43,48):Color.FromRgb(85,88,92)),VerticalAlignment=VerticalAlignment.Center,MaxWidth=640};
        title.Inlines.Add(new System.Windows.Documents.Run(text));
        string stepState=kind=="say"?"":pending?"진행 중":!r.ContainsKey("ok")||!(r["ok"] is bool)?"미확인":ok?"성공":"실패";
        if(kind!="say"){
            var glyph=new TextBlock{Text=StepGlyph(tool),FontFamily=new FontFamily("Segoe Fluent Icons, Segoe MDL2 Assets"),FontSize=13,Foreground=new SolidColorBrush(Color.FromRgb(82,92,102)),VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(0,0,10,0)};
            var ink=stepState=="진행 중"?Color.FromRgb(95,113,137):stepState=="성공"?Color.FromRgb(87,116,103):stepState=="실패"?Color.FromRgb(153,92,95):Color.FromRgb(103,109,117);
            var outcomeText=new TextBlock{Text=stepState,FontSize=13,FontWeight=FontWeights.Normal,Foreground=new SolidColorBrush(ink),TextAlignment=TextAlignment.Right,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(12,0,0,0)};
            Grid.SetColumn(outcomeText,2);
            row.Children.Add(outcomeText);
            row.Children.Add(glyph);
        }
        if(pending){title.Foreground=new SolidColorBrush(Color.FromRgb(130,134,138));
            if(panel==activeLines&&liveAction!=null&&WaveOn()){title.Inlines.Clear();title.Inlines.Add(new System.Windows.Documents.InlineUIContainer(WaveText(text,14)){BaselineAlignment=BaselineAlignment.Center});}}
        Grid.SetColumn(title,1);title.HorizontalAlignment=HorizontalAlignment.Left;
        row.Children.Add(title);
        var chevron=new TextBlock{Text="\uE76C",FontFamily=new FontFamily("Segoe Fluent Icons, Segoe MDL2 Assets"),FontSize=10,Foreground=Brushes.DimGray,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(8,1,0,0),RenderTransformOrigin=new Point(.5,.5)};
        // 코드·파일 내용 같은 자세한 내용은 접혀 있고, 줄을 눌러 펼칠 때만 "요청"(무엇을 시켰는지)과 "응답"(결과·오류) 칸이 보입니다.
        var body=new StackPanel{Margin=new Thickness(12,0,12,10),Visibility=Visibility.Collapsed};
        // 명령 실행 줄은 펼치면 "실행한 명령어"(정확한 명령 전체)와 "실행 결과"가 보입니다(2026-12-09).
        bool isCommand=tool=="run"||tool=="terminal"||tool=="run_js"||tool=="check_js"||tool=="project_check";
        Action<string,string,bool> pane=(name,value,bad)=>{
            if(value.Length==0)return;
            bool isAsk=name=="요청";
            if(isCommand)name=isAsk?(tool=="run_js"||tool=="check_js"?"실행한 코드":"실행한 명령어"):(bad?"오류 내용":"실행 결과");
            var box=new StackPanel();
            box.Children.Add(new TextBlock{Text=name,FontSize=12,Foreground=new SolidColorBrush(Color.FromRgb(120,124,128)),Margin=new Thickness(0,0,0,6)});
            box.Children.Add(new TextBox{Text=value,IsReadOnly=true,TextWrapping=TextWrapping.Wrap,BorderThickness=new Thickness(0),Background=Brushes.Transparent,Padding=new Thickness(0),
                FontFamily=new FontFamily("Cascadia Mono, Consolas"),FontSize=12,MaxHeight=260,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,
                Foreground=new SolidColorBrush(bad?Color.FromRgb(0xB0,0x3A,0x3A):isAsk?Color.FromRgb(0x1F,0x5F,0xA8):Color.FromRgb(50,53,57))});
            body.Children.Add(new Border{Child=box,CornerRadius=new CornerRadius(8),Background=new SolidColorBrush(Color.FromRgb(0xF4,0xF5,0xF6)),Padding=new Thickness(12,10,12,10),Margin=new Thickness(0,0,0,6)});
        };
        pane("요청",asked,false);pane("응답",more,!ok);
        var paths=old==null?null:((StackPanel)old.Child).Tag as System.Collections.Generic.List<string>;
        if(paths==null)paths=new System.Collections.Generic.List<string>();
        if(capture!=null&&!paths.Contains(capture))paths.Add(capture);
        bool expandable=asked.Length>0||more.Length>0||paths.Count>0;
        var item=new StackPanel();
        if(kind!="say")item.Tag=paths;
        var mini=new StackPanel{Orientation=Orientation.Horizontal,HorizontalAlignment=HorizontalAlignment.Right,VerticalAlignment=VerticalAlignment.Center};
        if(paths.Count>0){
            Grid.SetColumn(mini,1);row.Children.Add(mini);
            title.Margin=new Thickness(0,0,paths.Count>1?88:58,0);
            if(paths.Count>1)mini.Children.Add(new TextBlock{Text=paths.Count+"장",VerticalAlignment=VerticalAlignment.Center,FontSize=11,Foreground=Brushes.Gray,Margin=new Thickness(0,0,5,0)});
            try{
                mini.Children.Add(new Image{Source=CaptureBitmap(paths.Last(),120),Width=48,Height=28,Stretch=Stretch.Uniform,ToolTip="원본 크게 보기"});
            }catch{mini.Children.Add(new TextBlock{Text="만료",FontSize=11,Foreground=Brushes.Gray});}
            foreach(var path in paths){
                var file=path;
                var large=new Image{MaxWidth=420,MaxHeight=240,Stretch=Stretch.Uniform,HorizontalAlignment=HorizontalAlignment.Left,Cursor=System.Windows.Input.Cursors.Hand,ToolTip="원본 크게 보기",Margin=new Thickness(0,0,0,8)};
                large.IsVisibleChanged+=(o,e)=>{
                    if(!large.IsVisible){large.Source=null;return;}
                    try{large.Source=CaptureBitmap(file,840);}
                    catch{large.Visibility=Visibility.Collapsed;body.Children.Add(new TextBlock{Text="캡처 원본을 열 수 없습니다."});}
                };
                large.PreviewMouseLeftButtonDown+=(o,e)=>{e.Handled=true;OpenCapture(file);};
                body.Children.Add(large);
            }
        }
        var head=new Border{Child=row,Padding=new Thickness(12,9,12,9),Background=Brushes.Transparent};
        if(expandable){
            Grid.SetColumn(chevron,3);row.Children.Add(chevron);head.Cursor=System.Windows.Input.Cursors.Hand;head.ToolTip=isCommand?"눌러서 실행한 명령어와 결과 보기":"눌러서 자세히 보기";
            // 2026-12-10 실제 화면 확인: 작업 내역은 글 상자(RichTextBox) 안에 있어서 버튼에서 손을 뗄 때(MouseLeftButtonUp)를 글 상자가 글자 선택용으로 가로채
            // 눌러도 펼쳐지지 않았습니다(마우스를 올리면 회색만 됨). 누르는 순간(PreviewMouseLeftButtonDown)에 펼치고, 글 상자로 넘기지 않습니다.
            Action<bool> show=open=>{body.Visibility=open?Visibility.Visible:Visibility.Collapsed;mini.Visibility=open?Visibility.Collapsed:Visibility.Visible;chevron.RenderTransform=open?new RotateTransform(90):null;};
            if(old!=null&&((StackPanel)old.Child).Children[1].Visibility==Visibility.Visible)show(true);
            head.PreviewMouseLeftButtonDown+=(s,e)=>{e.Handled=true;if(mini.IsMouseOver&&paths.Count>0){OpenCapture(paths.Last());return;}show(body.Visibility!=Visibility.Visible);};
            head.MouseEnter+=(s,e)=>head.Background=new SolidColorBrush(Color.FromRgb(0xF4,0xF5,0xF6));
            head.MouseLeave+=(s,e)=>head.Background=Brushes.Transparent;
        }
        item.Children.Add(head);
        if(isCommand&&asked.Length>0){
            var preview=new TextBlock{Text=asked.Replace("\r"," ").Replace("\n"," "),TextTrimming=TextTrimming.CharacterEllipsis,FontSize=13,Foreground=Brushes.Gray,Margin=new Thickness(35,0,12,6),Cursor=System.Windows.Input.Cursors.Hand};
            row.RowDefinitions.Add(new RowDefinition{Height=GridLength.Auto});
            row.RowDefinitions.Add(new RowDefinition{Height=GridLength.Auto});
            Grid.SetRow(preview,1);Grid.SetColumnSpan(preview,4);row.Children.Add(preview);
        }
        item.Children.Add(body);
        var wrap=new Border{Child=item,BorderBrush=new SolidColorBrush(Color.FromRgb(0xEC,0xEE,0xF0)),BorderThickness=new Thickness(0,list.Children.Count==0?0:1,0,0),Tag=label,Uid=rid};
        System.Windows.Automation.AutomationProperties.SetName(wrap,(stepState+" "+text).Trim());
        if(panel==activeLines&&liveAction!=null&&!pending&&kind=="step"&&WaveOn()){
            var shift=new TranslateTransform();row.RenderTransform=shift;
            shift.BeginAnimation(TranslateTransform.XProperty,Ease(-7,0,270));
            row.BeginAnimation(UIElement.OpacityProperty,Ease(.35,1,270));
        }
        if(old!=null){int at=list.Children.IndexOf(old);wrap.BorderThickness=old.BorderThickness;StopWavesIn(old);list.Children.RemoveAt(at);list.Children.Insert(at,wrap);}
        else{list.Children.Add(wrap);Appear(wrap);}
        var group=list.Tag as Expander;
        if(group!=null){
            var rows=list.Children.OfType<Border>().ToArray();
            int errors=rows.Count(x=>System.Windows.Automation.AutomationProperties.GetName(x).StartsWith("실패 "));
            group.Header=(rows.Length>1?"작업 "+rows.Length+"건 · ":"")+StepHeadline(Convert.ToString(rows.Last().Tag))+(errors>0?" · 실패 "+errors+"건":"");
        }
        if(panel==activeLines)FollowMessage(false);
    }
    Border FindStepRow(System.Windows.Documents.BlockCollection blocks,string rid){
        foreach(var block in blocks){
            var holder=block as System.Windows.Documents.BlockUIContainer;
            if(holder==null||!Equals(holder.Tag,"◆box"))continue;
            var frame=holder.Child as Border;var list=frame==null?null:frame.Tag as StackPanel;if(list==null)continue;
            foreach(var child in list.Children){var row=child as Border;if(row!=null&&row.Uid==rid)return row;}
        }
        return null;
    }
    static string StepGlyph(string tool){
        switch(tool){
            case "enable_tools":return "\uE90F"; // 도구(렌치)
            case "skill":return "\uE8F1"; // 책
            case "click":case "double_click":case "right_click":case "drag":case "scroll":case "browser_click":case "browser_scroll":return "\uE962"; // 마우스
            case "type":case "key":case "browser_type":case "browser_key":return "\uE765"; // 키보드
            case "look":case "capture":case "browser_capture":case "photo_view":return "\uE722"; // 카메라
            case "web_search":case "find_file":case "plugin_search":case "discover_tools":return "\uE721"; // 돋보기
            case "run":case "terminal":case "run_js":case "check_js":case "project_check":return "\uE756"; // 명령 창
            case "wait_for":case "browser_wait_for":case "schedule_add":return "\uE823"; // 시계
            case "plugin_call":case "service_call":return "\uEA86"; // 퍼즐
            case "windows":case "focus":case "open_app":case "installed_apps":return "\uE737"; // 창
            case "read":case "write":case "edit":case "list":case "delete":case "rename":case "open_file":return "\uE8A5"; // 문서
        }
        if(tool.StartsWith("browser_")||tool=="web_read"||tool=="open_url"||tool=="show_page"||tool=="open_page")return "\uE774"; // 지구본
        return "\uE9D9"; // 반짝임(기타)
    }
    System.Windows.Documents.Paragraph waveParagraph;string waveLabel;TextBlock waveTime;
    readonly System.Collections.Generic.List<Action> liveWaves=new System.Collections.Generic.List<Action>();
    bool WaveOn(){return prefs.motion&&SystemParameters.ClientAreaAnimation;}
    void StopAllWaves(){foreach(var stop in liveWaves.ToArray())stop();liveWaves.Clear();}
    FrameworkElement WaveText(string text,double size,TextBlock tail=null){
        var dim=Color.FromRgb(100,105,110);
        var line=new TextBlock{FontSize=size,TextWrapping=TextWrapping.Wrap,MaxWidth=620,HorizontalAlignment=HorizontalAlignment.Left,Foreground=new SolidColorBrush(dim)};
        line.Inlines.Add(new System.Windows.Documents.Run(text??""));
        System.ComponentModel.DependencyPropertyDescriptor tailProp=null;EventHandler tailChanged=null;
        if(tail!=null){
            // 초 표시는 같은 글씨 안의 한 조각으로 넣고, 바뀔 때마다(waveTime.Text) 그 조각만 고칩니다.
            var tailRun=new System.Windows.Documents.Run(tail.Text??"");line.Inlines.Add(tailRun);
            tailProp=System.ComponentModel.DependencyPropertyDescriptor.FromProperty(TextBlock.TextProperty,typeof(TextBlock));
            tailChanged=(s,e)=>{tailRun.Text=tail.Text??"";};tailProp.AddValueChanged(tail,tailChanged);
        }
        Action stop=null;bool played=false,stopped=false;
        stop=()=>{
            stopped=true;line.OpacityMask=null;
            if(tailProp!=null&&tailChanged!=null){tailProp.RemoveValueChanged(tail,tailChanged);tailChanged=null;}
            liveWaves.Remove(stop);
        };
        liveWaves.Add(stop);line.Tag=stop;
        line.IsVisibleChanged+=(s,e)=>{if(line.IsVisible&&!played&&!stopped){played=true;SweepOnce(line);}};
        System.Windows.Automation.AutomationProperties.SetName(line,(text??"")+(tail!=null?tail.Text:""));
        return line;
    }
    // 진행 중 줄이 완료 줄로 바뀌어 빠질 때, 그 안의 파도를 직접 멈춥니다(한 번도 보이지 않았던 줄은 Unloaded가 오지 않음 — 2회차 검토 반영).
    void StopWavesIn(DependencyObject root){
        if(root==null)return;
        var fe=root as FrameworkElement;var stop=fe==null?null:fe.Tag as Action;if(stop!=null)stop();
        var host=root as System.Windows.Documents.InlineUIContainer;if(host!=null)StopWavesIn(host.Child);
        foreach(var child in LogicalTreeHelper.GetChildren(root)){var d=child as DependencyObject;if(d!=null)StopWavesIn(d);}
    }
    // 파도를 멈추고 같은 글을 보통 글씨로 바꿔 둡니다(복사·검색에도 글자가 그대로 남게).
    void StopWave(){
        var p=waveParagraph;waveParagraph=null;waveTime=null;
        if(p==null)return;
        foreach(var inline in p.Inlines){var host=inline as System.Windows.Documents.InlineUIContainer;var fe=host==null?null:host.Child as FrameworkElement;var stop=fe==null?null:fe.Tag as Action;if(stop!=null)stop();}
        p.Inlines.Clear();p.Inlines.Add(new System.Windows.Documents.Run(waveLabel??""));waveLabel=null;
    }
    TextBlock shimmerText;
    void StartShimmer(Control target){
        target.Foreground=new SolidColorBrush(Color.FromRgb(111,116,120));
        if(!(prefs.motion&&SystemParameters.ClientAreaAnimation))return;
        Action apply=()=>{
            if(target!=activeLog||liveAction==null)return; // 이미 끝난 작업이면 빛 효과를 다시 켜지 않습니다.
            target.ApplyTemplate();
            var site=target.Template==null?null:target.Template.FindName("HeaderSite",target) as System.Windows.Controls.Primitives.ToggleButton;
            if(site==null)return;site.ApplyTemplate();
            var text=ShimmerFindChild<TextBlock>(site);if(text==null)return;
            StopShimmer();
            text.HorizontalAlignment=HorizontalAlignment.Left;
            text.Foreground=Brushes.DimGray;shimmerText=text;
            SweepOnce(text);
        };
        if(target.IsLoaded)apply();else{RoutedEventHandler once=null;once=(s,e)=>{target.Loaded-=once;apply();};target.Loaded+=once;}
    }
    void StopShimmer(){
        if(shimmerText==null)return;
        shimmerText.OpacityMask=null;shimmerText.ClearValue(TextBlock.ForegroundProperty);shimmerText.ClearValue(FrameworkElement.HorizontalAlignmentProperty);shimmerText=null;
    }
    static T ShimmerFindChild<T>(DependencyObject root) where T:DependencyObject{
        for(int i=0;i<VisualTreeHelper.GetChildrenCount(root);i++){
            var child=VisualTreeHelper.GetChild(root,i);
            var hit=child as T;if(hit!=null)return hit;
            var deeper=ShimmerFindChild<T>(child);if(deeper!=null)return deeper;
        }
        return null;
    }

    void EndActivity(Stopwatch watch,string outcome){
        leaseParked=false;
        if(activeLog==null)return;
        if(workBrowserButton!=null){if(!keepBrowserButton)RunRemove(workBrowserButton);workBrowserButton=null;}
        ShowThinking(activeLog,null);
        SettleTodos(activeLines,outcome);
        StopShimmer();StopWave();StopAllWaves();activeLog.Foreground=new SolidColorBrush(Color.FromRgb(111,116,120));
        if(repairCodePanel!=null&&repairCodePanel.Visibility==Visibility.Visible&&livePanel!=null&&livePanel.Children.Contains(repairCodePanel)){
            livePanel.Children.Remove(repairCodePanel);
            RunInsertAfterLog(repairCodePanel);
        }
        liveAction=null;phaseLabel=null;phaseDots=null;RunRemove(livePanel);activeLog.Visibility=Visibility.Visible;RemoveThinkingRow(activeLines);
        activeLog.HorizontalAlignment=HorizontalAlignment.Stretch;activeLog.IsExpanded=false;activeLog.Header=ElapsedLabel((long)watch.Elapsed.TotalSeconds)+" 동안 작업함"+OutcomeSuffix(outcome);
    }
    static string OutcomeSuffix(string outcome){
        return new[]{"완료","작업 완료","답변 완료","응답",""}.Contains(outcome)?"":" · "+outcome;
    }
    void RestoreActivity(Map m){
        var lines=new StackPanel{Margin=new Thickness(1,7,0,2)};
        foreach(object label in (object[])m["activity"])LogLine(lines,Convert.ToString(label));
        long seconds;
        var events=TurnEvents(m);
        string outcome=m.ContainsKey("interrupted")&&Equals(m["interrupted"],true)?"작업 중단":TurnOutcome(m,events);
        if(outcome=="답변 완료" && events.Length==0 && !m.ContainsKey("scriptComplete"))outcome="완료";
        SettleTodos(lines,outcome);
        string header="작업 내역"+(outcome.Length>0?" · "+outcome:"");
        if(m.ContainsKey("seconds")&&Int64.TryParse(Convert.ToString(m["seconds"]),out seconds))header=ElapsedLabel(seconds)+" 동안 작업함"+OutcomeSuffix(outcome);
        // 다른 창이나 예약이 아직 하고 있는 작업은 끝난 것처럼 적지 않습니다.
        if(m.ContainsKey("inProgress")&&Equals(m["inProgress"],true))header="작업 중";
        LogCard(header,lines);
    }
    async Task<string> ReadDiagnostics(StreamReader reader,bool live){return await ReadDiagnostics(reader,live,live);}
    // control: 이 작업의 "조작 중" 신호를 화면에 표시할지(직접 시킨 작업·예약 작업 모두 true, 2026-12-09)
    async Task<string> ReadDiagnostics(StreamReader reader,bool live,bool control,Process askProcess=null){
        var errors=new StringBuilder();string line;
        while((line=await reader.ReadLineAsync())!=null){
            try{
            if(askProcess!=null&&line.StartsWith("@roomQuestion ",StringComparison.Ordinal)){ShowLocalFolderApproval(askProcess,line,false);continue;}
            if(control && line.StartsWith("@control ",StringComparison.Ordinal)){HandleControlLine(line);continue;}
            if(live && line.StartsWith("@panelurl ",StringComparison.Ordinal)){
                OpenWebPanel(json.Deserialize<string>(line.Substring(10)));continue;
            }
            if(line.StartsWith("@usage ",StringComparison.Ordinal)){
                if(live)RecordUsage(json.Deserialize<Map>(line.Substring(7)));continue;
            }
            if(live && line.StartsWith("@repairCode ",StringComparison.Ordinal)){
                ShowRepairCode(json.Deserialize<Map>(line.Substring("@repairCode ".Length)));continue;
            }
            if(live && (line=="@park released"||line=="@park acquired")){
                leaseParked=line=="@park released";if(leaseParked)RunQueue();
                if(leaseParked){
                    if(wakeLabel.Length==0)wakeLabel="다른 작업 가능";
                    ShowPhase("예약 대기 중");
                }else if(ReservationWaiting)ShowPhase("예약 확인 중");
                SyncSendButton();
                continue;
            }
            if(live && line.StartsWith("@progress ",StringComparison.Ordinal)){
                string label=json.Deserialize<string>(line.Substring(10));
                if(activeLines!=null)LogLine(activeLines,label);
            }else if(live && line.StartsWith("@worktab ",StringComparison.Ordinal) && line!="@worktab keep"){
                var parts=line.Split(' ');Guid ticket;
                // 2026-12-13 "새 창으로 채팅을 물어보는데 앱 내 브라우저로 쓰게 해": 끝에 show가 붙으면(Gemini 웹 채팅 창) 따로 띄우지 않고 앱 브라우저 패널에 바로 붙입니다.
                bool attachNow=parts.Length==4 && parts[3]=="show";
                if((parts.Length==3 || attachNow) && Guid.TryParse(parts[1],out ticket)){
                    if(parts[2]=="chrome"){
                        string owned=ticket.ToString();
                        // 2026-12-13 오전에는 "백그라운드에서 하게"에 따라 [브라우저 보기]를 누를 때만 붙였습니다.
                        // 2026-12-13 사용자 요청("브라우저작업할때 이 옆에 띄우는걸 기본으로 하라고"): 이제 브라우저 작업 창은 항상 앱 오른쪽 브라우저 패널에 바로 붙입니다.
                        // [브라우저 숨기기]로 패널을 접을 수 있고, 같은 작업 창이면 패널에 이미 있는 탭을 고르기만 합니다.
                        if(runChat!=null&&runChat!=id){ShowChatBrowser(runChat,owned);continue;}
                        BindBrowserButton(()=>ShowOwnedWorkPane(owned),()=>{if(toolsPane!=null)toolsPane.Visibility=Visibility.Collapsed;},true);
                        ShowOwnedWorkPane(owned);
                        continue;
                    }
                    string args="work-tab-client.mjs --show "+ticket.ToString()+" "+(parts[2]=="edge"?"edge":"chrome");
                    Action<string> move=verb=>Process.Start(new ProcessStartInfo("node.exe",args.Replace("--show",verb)){WorkingDirectory=AppDomain.CurrentDomain.BaseDirectory,UseShellExecute=false,CreateNoWindow=true});
                    BindBrowserButton(()=>move("--show"),()=>move("--hide"));
                }
            }else if(live && line=="@login claude"){ShowClaudeLogin();
            }else if(live && line=="@worktab keep"){keepBrowserButton=true;
            }else if(live && line.StartsWith("@browserwindow ",StringComparison.Ordinal)){
                try{var t=json.Deserialize<Map>(line.Substring("@browserwindow ".Length));OfferWorkBrowser(Convert.ToInt32(t["pid"]),Convert.ToInt64(t["handle"]),Equals(t["side"],true));}catch(ArgumentException){}
            }else if(live && line.StartsWith("@browserpid ",StringComparison.Ordinal)){
                int pid;if(Int32.TryParse(line.Substring(12),out pid))try{OfferWorkBrowser(pid);}catch(ArgumentException){}
            }else if(live && line.StartsWith("@ask ",StringComparison.Ordinal)){
                try{ShowAsk(json.Deserialize<System.Collections.Generic.Dictionary<string,object>>(line.Substring(5)));}catch(Exception x){status.Text="질문 카드를 띄우지 못했습니다: "+x.Message;}
            }else if(live && line.StartsWith("@prefs ",StringComparison.Ordinal)){
                // 첫 설정 등에서 에이전트가 정한 호칭·승인 방식·모델을 앱 설정에 반영하고 저장합니다(앱이 나중에 덮어쓰지 않게).
                try{var p=json.Deserialize<Map>(line.Substring(7));
                    if(p.ContainsKey("nickname"))prefs.nickname=Convert.ToString(p["nickname"]);
                    if(p.ContainsKey("model"))prefs.model=Convert.ToString(p["model"]);
                    if(p.ContainsKey("approval")){string k=Convert.ToString(p["approval"]);if(k=="confirm"||k=="auto"||k=="full"){permission=k;prefs.approval=k;prefs.fullAccess=k=="full";Find<Button>("Access").Content=AccessModes.Name(k);}}
                    SavePreferences();UpdateModelChip();}catch(Exception x){status.Text="설정을 저장하지 못했습니다: "+x.Message;}
            }else if(live && line.StartsWith("@askdone ",StringComparison.Ordinal)){
                try{HideAsk(json.Deserialize<string>(line.Substring(9)));}catch{}
            }else errors.AppendLine(line);
            }catch(Exception error){
                // Keep draining even when a diagnostic is malformed or its UI handler fails.
                // Otherwise the child can block on a full stderr pipe while Rpc waits for exit.
                if(errors.Length<64000)errors.AppendLine("진행 메시지 처리 오류: "+error.Message);
            }
            if(errors.Length>64000)errors.Remove(0,errors.Length-64000);
        }
        return errors.ToString();
    }
}

