using System;
using System.IO;
using System.Linq;
using System.Diagnostics;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;


partial class DesktopChat {
    static ProcessStartInfo PersonalChromeStart(Uri url){
        if(url!=null&&(!url.IsAbsoluteUri||(url.Scheme!="https"&&url.Scheme!="http")||url.UserInfo.Length>0))
            throw new ArgumentException("웹 주소를 확인해 주세요.");
        var exe=new[]{"ProgramFiles","ProgramFiles(x86)","LOCALAPPDATA"}
            .Select(x=>Environment.GetEnvironmentVariable(x)).Where(x=>!String.IsNullOrEmpty(x))
            .Select(x=>Path.Combine(x,"Google","Chrome","Application","chrome.exe")).FirstOrDefault(File.Exists);
        if(exe==null)throw new FileNotFoundException("Chrome 설치 위치를 찾지 못했습니다.");
        string address=url==null?"chrome://newtab/":url.AbsoluteUri;
        return new ProcessStartInfo(exe,"--new-window \""+address.Replace("\"","%22")+"\""){UseShellExecute=false};
    }
    bool OpenPersonalChrome(Uri url){
        try{using(var process=Process.Start(PersonalChromeStart(url))){return true;}}
        catch(Exception e){status.Text="Chrome 새 창을 열 수 없습니다. "+e.Message;return false;}
    }
    sealed class BrowserScope {
        public Border Panel, Layer;
        public string Ticket="", Pending;
        public Action<string> Attach, Navigate;
        public Action Sync;
    }
    System.Collections.Generic.Dictionary<string,BrowserScope> browserScopes;
    BrowserScope activePane;
    BrowserScope PaneFor(string chat){
        if(browserScopes==null)browserScopes=new System.Collections.Generic.Dictionary<string,BrowserScope>();
        BrowserScope pane;
        if(!browserScopes.TryGetValue(chat??"",out pane))browserScopes[chat??""]=pane=new BrowserScope();
        return pane;
    }
    string workTabTicket {get{return activePane==null?"":activePane.Ticket;}}
    Action syncWorkPane {get{return activePane==null?null:activePane.Sync;}}
    void RefreshBrowserLayer(){
        if(activePane!=null&&activePane.Layer!=null)activePane.Layer.Visibility=railView==null?Visibility.Visible:Visibility.Collapsed;
    }
    void SwitchBrowserChat(){
        if(activePane!=null&&activePane.Layer!=null)activePane.Layer.Visibility=Visibility.Collapsed;
        activePane=PaneFor(id);toolsPane=activePane.Panel;
        RefreshBrowserLayer();
        if(toolsPane!=null)PositionInfoPane();
        if(activePane.Pending!=null){
            var ticket=activePane.Pending;activePane.Pending=null;ShowOwnedWorkPane(ticket);
        }
    }
    void ShowChatBrowser(string chat,string ticket){
        if(chat!=null&&chat!=id){PaneFor(chat).Pending=ticket;return;}
        ShowOwnedWorkPane(ticket);
    }
    static string BrowserNavigationError(string message){
        return (message??"").IndexOf("Cannot find a next page in history",StringComparison.OrdinalIgnoreCase)>=0
            ?"이전 또는 다음 페이지가 없습니다.":message;
    }
    static Action BindBrowserAddress(TextBox address,Func<Uri> current,Action<string> navigate){
        bool updating=false,dirty=false;
        Action<string> display=value=>{updating=true;try{address.Text=value;}finally{updating=false;}};
        address.TextChanged+=(s,e)=>{if(!updating)dirty=true;};
        address.GotKeyboardFocus+=(s,e)=>{
            var url=current();if(!dirty&&url!=null)display(url.AbsoluteUri);
            address.SelectAll();
        };
        address.LostKeyboardFocus+=(s,e)=>{var url=current();if(!dirty&&url!=null)display(url.AbsoluteUri);};
        address.PreviewMouseLeftButtonDown+=(s,e)=>{
            if(address.IsKeyboardFocusWithin)return;
            e.Handled=true;address.Focus();Keyboard.Focus(address);
        };
        address.PreviewKeyDown+=(s,e)=>{
            if(e.Key!=Key.Enter)return;e.Handled=true;if(e.IsRepeat)return;
            string value=address.Text.Trim();if(value.Length>0){dirty=false;navigate(value);}
        };
        return ()=>{var url=current();if(url!=null&&!dirty){display(url.AbsoluteUri);address.ScrollToHome();}};
    }
    void ShowPaneAddress(string address){
        if(toolsPane==null)BuildToolsPane(activePane=PaneFor(id),null,false);else toolsPane.Visibility=Visibility.Visible;
        Find<Border>("InfoPane").Visibility=Visibility.Collapsed;
        PositionInfoPane();if(activePane.Navigate!=null)activePane.Navigate(address);
    }
    void ShowOwnedWorkPane(string ticket){
        if(toolsPane==null)BuildToolsPane(activePane=PaneFor(id),null,false);else toolsPane.Visibility=Visibility.Visible;
        PositionInfoPane();if(activePane.Attach!=null)activePane.Attach(ticket);
    }
    // 2026-12-13 사용자 지적("아이콘이 왜 죄다 지멋대로임"): 예전에는 아이콘마다 자기 모양 크기에 맞춰 늘려(Stretch) 그려 폴더는 작고 말풍선은 크게 보였습니다.
    // 이제 모든 도구 아이콘을 같은 16칸 격자에 그리고, 그 격자째로 같은 크기로 줄여 굵기·크기·가운데가 맞게 합니다.
    static FrameworkElement GridGlyph(string geometry,Brush stroke,double size){
        var canvas=new Canvas{Width=16,Height=16};
        canvas.Children.Add(new System.Windows.Shapes.Path{Data=Geometry.Parse(geometry),Stroke=stroke,StrokeThickness=1.3,StrokeLineJoin=PenLineJoin.Round,StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round});
        return new Viewbox{Child=canvas,Width=size,Height=size,Stretch=Stretch.Uniform,HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center};
    }
    static SolidColorBrush Tone(byte gray){return new SolidColorBrush(Color.FromRgb(gray,gray,gray));}
    Button PaneButton(string label,string tip,Action click){
        var b=RailButton(label,click);b.ToolTip=tip;
        var paths=new System.Collections.Generic.Dictionary<string,string>{
            {"뒤로","M13,8 H2 M7,3 L2,8 L7,13"},{"앞으로","M3,8 H14 M9,3 L14,8 L9,13"},
            {"새로고침","M14,2 V6 H10 M2,14 V10 H6 M3,6 A6,6 0 0 1 13.5,5.5 M13,10 A6,6 0 0 1 2.5,10.5"},
            {"Chrome 새 창","M8,2 V14 M2,8 H14"},{"탭 닫기","M4,4 L12,12 M12,4 L4,12"},
            {"패널 크기 전환","M6,2 H2 V6 M10,2 H14 V6 M2,10 V14 H6 M14,10 V14 H10"},
            {"브라우저 메뉴","M3,8 A.6,.6 0 1 1 2.99,8 M8,8 A.6,.6 0 1 1 7.99,8 M13,8 A.6,.6 0 1 1 12.99,8"},
            {"패널 닫기","M3,2 H13 Q15,2 15,4 V12 Q15,14 13,14 H3 Q1,14 1,12 V4 Q1,2 3,2 Z M10,2 V14"},
            {"다운로드","M8,1 V10 M4,6 L8,10 L12,6 M2,10 V13 Q2,15 4,15 H12 Q14,15 14,13 V10"}
        };string path;if(paths.TryGetValue(tip,out path))b.Content=RailGlyph(path,Tone(63),null,12);b.Padding=new Thickness(6,3,6,3);b.MinHeight=27;b.HorizontalContentAlignment=HorizontalAlignment.Center;b.Foreground=Tone(53);
        System.Windows.Automation.AutomationProperties.SetName(b,tip);return b;
    }
    Border Pill(UIElement content,int radius,bool outline){
        return new Border{Child=content,CornerRadius=new CornerRadius(radius),Background=Brushes.White,BorderBrush=Tone(228),BorderThickness=new Thickness(outline?1:0),Margin=new Thickness(2)};
    }
    FrameworkElement BrowserSiteIcon(string name,double size){
        var canvas=new Canvas{Width=24,Height=24};
        Action<string,string> shape=(geometry,color)=>canvas.Children.Add(new System.Windows.Shapes.Path{Data=Geometry.Parse(geometry),Fill=(Brush)new BrushConverter().ConvertFromString(color)});
        if(name=="YouTube"){
            shape("M5,4 H19 Q23,4 23,8 V16 Q23,20 19,20 H5 Q1,20 1,16 V8 Q1,4 5,4 Z","#FF0033");
            shape("M10,8 L17,12 L10,16 Z","#FFFFFF");
        }else if(name=="Drive"){
            shape("M9,2 H16 L23,15 H16 Z","#FFC107");
            shape("M9,2 L1,16 L5,22 L13,8 Z","#0F9D58");
            shape("M5,22 H20 L23,15 H9 Z","#4285F4");
        }else if(name=="Calendar"){
            shape("M3,2 H21 V21 H3 Z","#FFFFFF");shape("M3,2 H21 V7 H3 Z M3,7 H7 V21 H3 Z","#4285F4");
            shape("M17,7 H21 V17 H17 Z","#34A853");shape("M7,17 H17 V21 H7 Z","#FBBC04");shape("M17,17 H21 L17,21 Z","#EA4335");
            canvas.Children.Add(new TextBlock{Text="31",FontFamily=new FontFamily("Segoe UI"),FontWeight=FontWeights.SemiBold,FontSize=9,Foreground=new SolidColorBrush(Color.FromRgb(0x42,0x85,0xF4)),Margin=new Thickness(7,6,0,0)});
        }else{
            var globe=RailGlyph("M8,1 A7,7 0 1 1 7.99,1 Z M8,1 C3.5,4 3.5,12 8,15 C12.5,12 12.5,4 8,1 M1,8 H15",Tone(76),null,20);Canvas.SetLeft(globe,2);Canvas.SetTop(globe,2);canvas.Children.Add(globe);
        }
        return new Viewbox{Child=canvas,Width=size,Height=size,Stretch=Stretch.Uniform};
    }
    // The mobile web player reflows as the dock is resized, including during playback.
    static Uri PanelYouTubeUrl(Uri url,double width){
        if(width<=0 || width>=760)return url;
        var host=url.Host.ToLowerInvariant();
        if(host!="www.youtube.com" && host!="youtube.com" && host!="m.youtube.com" && host!="youtu.be")return url;
        var target=new UriBuilder(url){Host="m.youtube.com"};
        var kept=new System.Collections.Generic.List<string>();
        if(host=="youtu.be"){
            string video=url.AbsolutePath.Trim('/');
            if(video.Length==0||video.Contains("/"))return url;
            target.Path="/watch";kept.Add("v="+Uri.EscapeDataString(video));
        }
        foreach(var field in url.Query.TrimStart('?').Split('&')){
            string key=Uri.UnescapeDataString(field.Split('=')[0]);
            if(field.Length>0 && !key.Equals("app",StringComparison.OrdinalIgnoreCase) && !(host=="youtu.be" && key=="v"))kept.Add(field);
        }
        kept.Add("app=m");target.Query=String.Join("&",kept);return target.Uri;
    }
    static string PaneLocation(Uri page){
        if(page==null||!page.IsAbsoluteUri||page.Scheme!="https"||page.UserInfo.Length!=0||!page.IsDefaultPort)return null;
        string site=page.GetLeftPart(UriPartial.Authority);
        if(page.Host=="lms.kmooc.kr"){
            if(page.AbsolutePath=="/mod/vod/viewer.php")return null;
            if((page.AbsolutePath=="/course/view.php"||page.AbsolutePath=="/local/ubonattend/my_status.php")&&System.Text.RegularExpressions.Regex.IsMatch(page.Query,@"^\?id=\d+$"))return site+page.PathAndQuery;
        }
        // Never persist redirect parameters, fragments, session links or actions.
        if(page.Query.Length>0||page.Fragment.Length>0||!System.Text.RegularExpressions.Regex.IsMatch(page.AbsolutePath,@"^/(?:[a-zA-Z0-9_.-]{1,24}/?){0,1}$")||
           System.Text.RegularExpressions.Regex.IsMatch(page.AbsolutePath,"logout|signout|verify|oauth|token|callback|delete|payment|checkout|submit|reset|confirm|activate|unsubscribe|auth",System.Text.RegularExpressions.RegexOptions.IgnoreCase))return site+"/";
        return site+page.AbsolutePath;
    }
    static string PaneFile(string chat){
        Guid key;
        return Guid.TryParse(chat,out key)?Path.Combine(DataDir(),"browser-tabs",key.ToString("D")+".txt"):null;
    }
    static string[] SavedPaneUrls(string file){
        try{
            if(file!=null&&File.Exists(file))return File.ReadAllLines(file).Where(line=>{
                Uri link;return Uri.TryCreate(line,UriKind.Absolute,out link)&&PaneLocation(link)==line;
            }).Distinct().Take(8).ToArray();
        }catch(IOException){}catch(UnauthorizedAccessException){}
        return new string[0];
    }
    static void WritePaneUrls(string file,string[] urls){
        Directory.CreateDirectory(Path.GetDirectoryName(file));
        var temp=file+"."+Guid.NewGuid().ToString("N")+".tmp";
        try{
            File.WriteAllLines(temp,urls);
            if(File.Exists(file))File.Replace(temp,file,null);else File.Move(temp,file);
        }finally{if(File.Exists(temp))File.Delete(temp);}
    }
    void ToggleToolsPane(){
        if(toolsPane!=null){toolsPane.Visibility=toolsPane.IsVisible?Visibility.Collapsed:Visibility.Visible;PositionInfoPane();return;}
        BuildToolsPane(activePane=PaneFor(id),null);
    }
    void BuildToolsPane(BrowserScope scope,string room,bool restore=true){
        string panePath=room==null?PaneFile(id):null;
        var saved=SavedPaneUrls(panePath);
        var locations=new System.Collections.Generic.Dictionary<ChromePanel,string>();
        var order=new System.Collections.Generic.List<ChromePanel>();
        Action persist=()=>{
            if(panePath==null)return;
            var urls=order.Where(x=>locations.ContainsKey(x)).Select(x=>locations[x]).Reverse().Distinct().Take(8).Reverse().ToArray();
            try{WritePaneUrls(panePath,urls);}catch(Exception e){status.Text="작업 탭 저장 실패 · "+e.Message;}
        };
        var grid=new Grid();var dock=new DockPanel{Margin=new Thickness(5)};grid.Children.Add(dock);
        scope.Panel=new Border{Child=grid,Width=396,MaxWidth=Math.Max(215,window.ActualWidth-55),HorizontalAlignment=HorizontalAlignment.Right,Background=new SolidColorBrush(Color.FromRgb(245,247,250)),BorderBrush=Tone(226),BorderThickness=new Thickness(1),CornerRadius=new CornerRadius(12),Margin=new Thickness(0,0,4,4)};
        window.SizeChanged+=(s,e)=>scope.Panel.MaxWidth=Math.Max(215,window.ActualWidth-55);
        scope.Layer=new Border{Child=scope.Panel};
        if(room==null){toolsPane=scope.Panel;RefreshBrowserLayer();}
        else{
            scope.Layer.Visibility=Visibility.Collapsed;
            Action place=()=>Grid.SetColumn(scope.Layer,window.ActualWidth-sideWidth<900?2:3);
            window.SizeChanged+=(s,e)=>place();place();
        }
        System.Windows.Controls.Panel.SetZIndex(scope.Layer,room==null?4:12);Find<Grid>("Workspace").Children.Add(scope.Layer);PositionInfoPane();AddPaneGrip(grid,false,scope.Panel);
        var header=new DockPanel{Height=42,Margin=new Thickness(4,0,4,0)};DockPanel.SetDock(header,Dock.Top);dock.Children.Add(header);
        var hide=PaneButton("◧","패널 닫기",()=>{if(room==null)scope.Panel.Visibility=Visibility.Collapsed;else ToggleRoomWindows(room,false);});hide.Style=(Style)window.FindResource("PanelToggleDetail");hide.Width=32;hide.Height=32;hide.VerticalAlignment=VerticalAlignment.Center;DockPanel.SetDock(hide,Dock.Right);header.Children.Add(hide);
        double restoreWidth=396;bool expanded=false;var expand=PaneButton("⛶","패널 크기 전환",()=>{if(!expanded)restoreWidth=scope.Panel.ActualWidth;expanded=!expanded;scope.Panel.Width=expanded?scope.Panel.MaxWidth:restoreWidth;});DockPanel.SetDock(expand,Dock.Right);header.Children.Add(expand);
        var strip=new StackPanel{Orientation=Orientation.Horizontal};var scroll=new ScrollViewer{Content=strip,VerticalScrollBarVisibility=ScrollBarVisibility.Disabled,HorizontalScrollBarVisibility=ScrollBarVisibility.Hidden};header.Children.Add(scroll);
        scroll.PreviewMouseWheel+=(sender,args)=>{scroll.ScrollToHorizontalOffset(scroll.HorizontalOffset-args.Delta);args.Handled=true;};
        var pages=new Grid();dock.Children.Add(pages);
        var tabs=new System.Collections.Generic.Dictionary<ChromePanel,Action>();
        var pendingTabs=new System.Collections.Generic.Dictionary<string,ChromePanel>();
        Action<string> create=null;var plus=PaneButton("＋","Chrome 새 창",()=>OpenPersonalChrome(null));DockPanel.SetDock(plus,Dock.Right);header.Children.Insert(2,plus);
        scope.Attach=ticket=>{ChromePanel existing;if(!pendingTabs.TryGetValue(ticket,out existing))existing=tabs.Keys.FirstOrDefault(p=>p.WorkTabTicket==ticket);if(existing!=null&&tabs.ContainsKey(existing)){tabs[existing]();return;}create(ticket);};
        create=async ownedTicket=>{
            var body=new DockPanel();pages.Children.Add(body);
            var tabRow=new DockPanel{Width=room==null?148:94,Height=30,VerticalAlignment=VerticalAlignment.Center};var tab=Pill(tabRow,8,true);tab.VerticalAlignment=VerticalAlignment.Center;strip.Children.Add(tab);
            tabRow.SetBinding(FrameworkElement.MaxWidthProperty,new System.Windows.Data.Binding("ActualWidth"){Source=scroll});
            tab.Margin=new Thickness(0,2,0,2);
            Action select=()=>{foreach(UIElement p in pages.Children)p.Visibility=p==body?Visibility.Visible:Visibility.Collapsed;foreach(var item in strip.Children.OfType<Border>()){item.Background=item==tab?Brushes.White:Brushes.Transparent;item.BorderBrush=item==tab?new SolidColorBrush(Color.FromRgb(177,198,232)):Brushes.Transparent;}tab.BringIntoView();};
            var title=PaneButton("","탭 선택",()=>select());var caption=new StackPanel{Orientation=Orientation.Horizontal};caption.Children.Add(RailGlyph("M8,1 A7,7 0 1 1 7.99,1 Z M8,1 C3.5,4 3.5,12 8,15 C12.5,12 12.5,4 8,1 M1,8 H15",Tone(52),null,13));caption.Children.Add(new TextBlock{Text="새 탭",VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(6,0,0,0)});title.Content=caption;title.HorizontalContentAlignment=HorizontalAlignment.Left;

            var native=new ChromePanel();var host=new System.Windows.Forms.Integration.WindowsFormsHost{Child=native,Visibility=Visibility.Collapsed};
            if(!String.IsNullOrEmpty(ownedTicket))pendingTabs[ownedTicket]=native;
            var close=PaneButton("×","탭 닫기",()=>{bool selected=body.Visibility==Visibility.Visible;pages.Children.Remove(body);strip.Children.Remove(tab);tabs.Remove(native);order.Remove(native);if(locations.Remove(native))persist();host.Dispose();if(pages.Children.Count==0){create(null);scope.Panel.Visibility=Visibility.Collapsed;}else if(selected)((Button)((DockPanel)strip.Children.OfType<Border>().Last().Child).Children[1]).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));});DockPanel.SetDock(close,Dock.Right);tabRow.Children.Add(close);tabRow.Children.Add(title);
            var bar=new Grid{Margin=new Thickness(3,1,3,4),ClipToBounds=true};
            bar.ColumnDefinitions.Add(new ColumnDefinition{Width=GridLength.Auto});
            bar.ColumnDefinitions.Add(new ColumnDefinition());
            bar.ColumnDefinitions.Add(new ColumnDefinition{Width=GridLength.Auto});
            bar.RowDefinitions.Add(new RowDefinition{Height=GridLength.Auto});
            bar.RowDefinitions.Add(new RowDefinition{Height=GridLength.Auto});DockPanel.SetDock(bar,Dock.Top);body.Children.Add(bar);
            var nav=new StackPanel{Orientation=Orientation.Horizontal};nav.Children.Add(PaneButton("←","뒤로",async()=>{try{await native.NavigateCommand(1);if(body.Visibility==Visibility.Visible)status.Text="";}catch(Exception ex){status.Text=BrowserNavigationError(ex.Message);}}));nav.Children.Add(PaneButton("→","앞으로",async()=>{try{await native.NavigateCommand(2);if(body.Visibility==Visibility.Visible)status.Text="";}catch(Exception ex){status.Text=BrowserNavigationError(ex.Message);}}));nav.Children.Add(PaneButton("⟳","새로고침",async()=>{try{await native.NavigateCommand(3);if(body.Visibility==Visibility.Visible)status.Text="";}catch(Exception ex){status.Text=BrowserNavigationError(ex.Message);}}));nav.Margin=new Thickness(0,0,3,0);bar.Children.Add(nav);
            var actions=new StackPanel{Orientation=Orientation.Horizontal,HorizontalAlignment=HorizontalAlignment.Right};
            Grid.SetColumn(actions,2);bar.Children.Add(actions);
            Uri original=null;Action external=()=>{var url=original;if(url!=null)ShowFile(url.AbsoluteUri);};
            var options=PaneButton("⋯","브라우저 메뉴",()=>{});var menu=new ContextMenu();var open=new MenuItem{Header="Chrome 새 창에서 열기"};open.Click+=(s,e)=>external();menu.Items.Add(open);options.Click+=(s,e)=>{menu.PlacementTarget=options;menu.IsOpen=true;};actions.Children.Add(options);
            var downloads=PaneButton("↓","다운로드",()=>ShowFile(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),"Downloads")));actions.Children.Insert(0,downloads);
            foreach(var control in nav.Children.OfType<Button>().Concat(actions.Children.OfType<Button>())){control.Width=29;control.Height=34;control.Padding=new Thickness(3);}
            var addrGrid=new Grid();var addr=new TextBox{TextAlignment=TextAlignment.Left,VerticalContentAlignment=VerticalAlignment.Center,Padding=new Thickness(8,0,8,0),BorderThickness=new Thickness(0),Background=Brushes.Transparent};var hint=new TextBlock{Text="검색어 또는 웹 주소",TextTrimming=TextTrimming.CharacterEllipsis,Margin=new Thickness(10,0,6,0),FontSize=12,Foreground=Tone(105),HorizontalAlignment=HorizontalAlignment.Left,VerticalAlignment=VerticalAlignment.Center,IsHitTestVisible=false};addrGrid.Children.Add(addr);addrGrid.Children.Add(hint);addr.TextChanged+=(s,e)=>hint.Visibility=addr.Text.Length==0?Visibility.Visible:Visibility.Collapsed;var field=Pill(addrGrid,10,true);field.Height=36;bar.Children.Add(field);
            addr.GotKeyboardFocus+=(sender,args)=>field.BorderBrush=new SolidColorBrush(Color.FromRgb(55,101,192));
            addr.LostKeyboardFocus+=(sender,args)=>field.BorderBrush=Tone(228);
            Action<double> layoutBar=width=>{
                bool narrow=width<304;
                Grid.SetColumn(field,narrow?0:1);Grid.SetColumnSpan(field,narrow?3:1);Grid.SetRow(field,narrow?1:0);
            };
            layoutBar(scope.Panel.Width-18);
            bar.SizeChanged+=(sender,args)=>layoutBar(args.NewSize.Width);
            var area=new Grid();body.Children.Add(area);var list=new StackPanel{Margin=new Thickness(11,12,11,12)};var landing=new ScrollViewer{Content=list,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};area.Children.Add(landing);area.Children.Add(host);
            Action commitAddress=()=>{};
            Action<Uri,string,string> labelTab=(url,pageTitle,iconUrl)=>{
                string site=url.Host.Contains("youtube.com")||url.Host=="youtu.be"?"YouTube":url.Host=="drive.google.com"?"Drive":url.Host=="calendar.google.com"?"Calendar":url.Host.Replace("www.","");
                var tabLabel=new StackPanel{Orientation=Orientation.Horizontal};var badge=new Grid{Width=14,Height=14};var fallback=BrowserSiteIcon(site,14);badge.Children.Add(fallback);
                Uri icon;
                if(Uri.TryCreate(iconUrl,UriKind.Absolute,out icon)&&icon.Scheme=="https"){
                    try{
                        var image=new Image{Width=14,Height=14};
                        image.ImageFailed+=(sender,args)=>fallback.Visibility=Visibility.Visible;
                        fallback.Visibility=Visibility.Hidden;
                        image.Source=new System.Windows.Media.Imaging.BitmapImage(icon);badge.Children.Add(image);
                    }catch{fallback.Visibility=Visibility.Visible;}
                }
                tabLabel.Children.Add(badge);tabLabel.Children.Add(new TextBlock{Text=String.IsNullOrWhiteSpace(pageTitle)?site:pageTitle,MaxWidth=88,TextTrimming=TextTrimming.CharacterEllipsis,Margin=new Thickness(6,0,0,0)});title.Content=tabLabel;
                title.ToolTip=String.IsNullOrWhiteSpace(pageTitle)?url.AbsoluteUri:pageTitle+"\n"+url.AbsoluteUri;
            };
            // The page can move without the address bar (agent work, links, history). Ask the
            // extension for the address it can see; when it cannot see one, do not guess.
            bool syncing=false;
            Action sync=async()=>{
                if(syncing||String.IsNullOrEmpty(native.WorkTabTicket))return;syncing=true;
                try{
                    var page=await native.Status();
                    if(page==null||!pages.Children.Contains(body))return;
                    if(original==null||original.AbsoluteUri!=page.Item1.AbsoluteUri){original=page.Item1;commitAddress();}
                    labelTab(page.Item1,page.Item2,page.Item3);
                    string safe=PaneLocation(page.Item1),before;
                    if(panePath!=null&&safe!=null&&(!locations.TryGetValue(native,out before)||before!=safe)){
                        locations[native]=safe;persist();
                    }
                }catch{}finally{syncing=false;}
            };
            Action refreshPage=async()=>{sync();await System.Threading.Tasks.Task.Delay(1800);if(pages.Children.Contains(body))sync();};
            native.PageChanged+=refreshPage;
            Action<string> go=async value=>{
                value=value.Trim();if(value.Length==0)return;Uri url;
                if(!Uri.TryCreate(value,UriKind.Absolute,out url)||(url.Scheme!="https"&&url.Scheme!="http")){
                    if(!value.Contains(".")||value.Contains(" ")||!Uri.TryCreate("https://"+value,UriKind.Absolute,out url))url=new Uri("https://www.google.com/search?q="+Uri.EscapeDataString(value));
                }
                if(url.Scheme!="https"&&url.Scheme!="http")return;
                original=url;landing.Visibility=Visibility.Collapsed;host.Visibility=Visibility.Visible;commitAddress();
                labelTab(url,null,null);
                try{await native.Open(url);refreshPage();if(pages.Children.Contains(body)&&body.Visibility==Visibility.Visible){scope.Ticket=native.WorkTabTicket;status.Text="";}}catch(Exception ex){if(!pages.Children.Contains(body))return;status.Text="Chrome 작업창 연결 실패 · "+ex.Message;host.Visibility=Visibility.Collapsed;landing.Visibility=Visibility.Visible;}
            };
            System.Windows.Automation.AutomationProperties.SetName(addr,"웹 주소 또는 검색어");
            commitAddress=BindBrowserAddress(addr,()=>original,value=>{
                Uri link;
                if(!Uri.TryCreate(value,UriKind.Absolute,out link)||(link.Scheme!="https"&&link.Scheme!="http")){
                    if(!value.Contains(".")||value.Contains(" ")||!Uri.TryCreate("https://"+value,UriKind.Absolute,out link))
                        link=new Uri("https://www.google.com/search?q="+Uri.EscapeDataString(value));
                }
                OpenPersonalChrome(link);
            });
            var toolsHeading=RailLabel("작업 도구",13);toolsHeading.FontWeight=FontWeights.SemiBold;toolsHeading.Margin=new Thickness(6,8,0,9);list.Children.Add(toolsHeading);Action<string,string,string,Action> tool=(icon,name,key,act)=>{var b=PaneButton("",name,act);b.Height=40;b.Padding=new Thickness(6,0,10,0);b.HorizontalContentAlignment=HorizontalAlignment.Stretch;var line=new DockPanel();var shortcut=RailLabel(key,11);shortcut.Foreground=Tone(135);DockPanel.SetDock(shortcut,Dock.Right);if(key=="⌄"){var arrow=ChevronLabel("",true,shortcut.Foreground,0);DockPanel.SetDock(arrow,Dock.Right);line.Children.Add(arrow);}else if(key.Length>0){shortcut.Margin=new Thickness(5,0,5,0);var badge=new Border{Child=shortcut,CornerRadius=new CornerRadius(8),Background=Tone(241),VerticalAlignment=VerticalAlignment.Center};if(name=="터미널"){var more=PaneButton("⋯","터미널 옵션",()=>{});var choices=new ContextMenu();var launch=new MenuItem{Header="터미널 열기"};launch.Click+=(a,z)=>act();choices.Items.Add(launch);more.Click+=(a,z)=>{choices.PlacementTarget=more;choices.IsOpen=true;};DockPanel.SetDock(more,Dock.Right);line.Children.Add(more);}DockPanel.SetDock(badge,Dock.Right);line.Children.Add(badge);
                    line.SizeChanged+=(sender,args)=>badge.Visibility=args.NewSize.Width<186?Visibility.Collapsed:Visibility.Visible;}string shape=name=="파일"?"M1.5,4 Q1.5,2.5 3,2.5 H6 L7.5,4 H13 Q14.5,4 14.5,5.5 V12 Q14.5,13.5 13,13.5 H3 Q1.5,13.5 1.5,12 Z":name=="사이드 채팅"?"M8,2.5 C11.6,2.5 14.5,4.9 14.5,7.8 C14.5,10.7 11.6,13 8,13 C7.1,13 6.3,12.9 5.5,12.6 L2,13.8 L3,10.9 C2,10 1.5,8.9 1.5,7.8 C1.5,4.9 4.4,2.5 8,2.5 Z M8,5.5 V10 M5.75,7.75 H10.25":name=="터미널"?"M3,2.5 H13 Q14.5,2.5 14.5,4 V12 Q14.5,13.5 13,13.5 H3 Q1.5,13.5 1.5,12 V4 Q1.5,2.5 3,2.5 Z M4.5,6 L6.5,8 L4.5,10 M8,10 H11.5":name=="새 페이지"?"M4.5,1.5 H9.5 L13,5 V13 Q13,14.5 11.5,14.5 H4.5 Q3,14.5 3,13 V3 Q3,1.5 4.5,1.5 Z M9.5,1.5 V5 H13 M5.5,8.5 H10.5 M5.5,11 H9":"M3,2 H6 Q7,2 7,3 V6 Q7,7 6,7 H3 Q2,7 2,6 V3 Q2,2 3,2 Z M10,2 H13 Q14,2 14,3 V6 Q14,7 13,7 H10 Q9,7 9,6 V3 Q9,2 10,2 Z M3,9 H6 Q7,9 7,10 V13 Q7,14 6,14 H3 Q2,14 2,13 V10 Q2,9 3,9 Z M10,9 H13 Q14,9 14,10 V13 Q14,14 13,14 H10 Q9,14 9,13 V10 Q9,9 10,9 Z";
                var glyph=GridGlyph(shape,Tone(80),15);glyph.Margin=new Thickness(6,0,0,0);line.Children.Add(glyph);line.Children.Add(RailLabel(name));b.Content=line;list.Children.Add(Pill(b,9,false));
                if(key.Length>0 && key!="⌄")body.PreviewKeyDown+=(sender,args)=>{bool file=name=="파일"&&args.Key==Key.P&&Keyboard.Modifiers==ModifierKeys.Control;bool side=name=="사이드 채팅"&&args.Key==Key.S&&(Keyboard.Modifiers==(ModifierKeys.Control|ModifierKeys.Alt));bool shell=name=="터미널"&&args.Key==Key.Oem3&&Keyboard.Modifiers==ModifierKeys.Control;if(file||side||shell){args.Handled=true;act();}};};
            tool("▱","파일","Ctrl+P",()=>ShowFile(SpaceDir));tool("⊕","사이드 채팅","Ctrl+Alt+S",()=>Separate(null));tool("▣","터미널","Ctrl+`",()=>Process.Start(new ProcessStartInfo("powershell.exe"){WorkingDirectory=Directory.Exists(SpaceDir)?SpaceDir:BaseDir,UseShellExecute=true}));
            tool("▤","새 페이지","",()=>{Directory.CreateDirectory(SpaceDir);string f=Path.Combine(SpaceDir,"페이지-"+Guid.NewGuid().ToString("N").Substring(0,8)+".txt");File.WriteAllText(f,"");ShowFile(f);});
            var extra=PaneButton("플러그인 관리","플러그인 관리",OpenPluginManager);extra.Visibility=Visibility.Collapsed;tool("⊞","도구 더 보기...","⌄",()=>extra.Visibility=extra.IsVisible?Visibility.Collapsed:Visibility.Visible);list.Children.Add(extra);
            var heading=RailLabel("바로 가기",13);heading.FontWeight=FontWeights.SemiBold;heading.Margin=new Thickness(6,22,8,9);list.Children.Add(heading);var links=new System.Windows.Controls.Primitives.UniformGrid{Columns=3};list.Children.Add(links);
            foreach(var site in new[]{"YouTube|youtube.com","Drive|drive.google.com","Calendar|calendar.google.com"}){var parts=site.Split('|');var b=PaneButton("",parts[0],()=>OpenPersonalChrome(new Uri("https://"+parts[1])));b.Height=76;b.Padding=new Thickness(1);var stack=new StackPanel();var icon=BrowserSiteIcon(parts[0],26);icon.HorizontalAlignment=HorizontalAlignment.Center;stack.Children.Add(icon);stack.Children.Add(new TextBlock{Text=parts[0],FontSize=12,Margin=new Thickness(0,8,0,0),HorizontalAlignment=HorizontalAlignment.Center});b.Content=stack;links.Children.Add(Pill(b,10,false));}
            var selectOwned=select;select=()=>{selectOwned();order.Remove(native);order.Add(native);if(locations.ContainsKey(native))persist();scope.Ticket=native.WorkTabTicket??"";scope.Navigate=go;scope.Sync=sync;sync();};tabs[native]=select;
            select();
            if(room!=null&&!String.IsNullOrEmpty(ownedTicket)){
                var owned=roomWindows.FirstOrDefault(x=>x.Value.Item2=="GemmaWorkTab-"+ownedTicket);
                pendingTabs.Remove(ownedTicket);
                if(owned.Value==null||GetProp(owned.Value.Item1,owned.Value.Item2)!=new IntPtr(1))return;
                landing.Visibility=Visibility.Collapsed;host.Visibility=Visibility.Visible;
                try{
                    native.AttachRoomWindow(owned.Value.Item1,ownedTicket);
                    close.IsEnabled=false;
                    title.Content=roomTabNames.ContainsKey(owned.Key)?roomTabNames[owned.Key]:"AI";
                    title.ToolTip=title.Content;scope.Ticket=ownedTicket;
                    roomTabCleanup[ownedTicket]=()=>{
                        bool chosen=body.Visibility==Visibility.Visible;
                        native.ReleaseRoomWindow();tabs.Remove(native);pages.Children.Remove(body);strip.Children.Remove(tab);host.Dispose();
                        if(chosen&&tabs.Count>0)tabs.Values.Last()();
                    };
                }catch(Exception ex){status.Text=ex.Message;tabs.Remove(native);pages.Children.Remove(body);strip.Children.Remove(tab);host.Dispose();}
                return;
            }
            if(!String.IsNullOrEmpty(ownedTicket)){
                landing.Visibility=Visibility.Collapsed;host.Visibility=Visibility.Visible;
                try{await native.AttachOwnedTicket(ownedTicket);refreshPage();if(pages.Children.Contains(body)&&body.Visibility==Visibility.Visible)scope.Ticket=native.WorkTabTicket;}catch(Exception ex){if(!pages.Children.Contains(body))return;status.Text="Chrome 작업창 연결 실패 · "+ex.Message;host.Visibility=Visibility.Collapsed;landing.Visibility=Visibility.Visible;}finally{ChromePanel pending;if(pendingTabs.TryGetValue(ownedTicket,out pending)&&pending==native)pendingTabs.Remove(ownedTicket);}
            }
        };
        if(room==null){
            if(!restore||saved.Length==0)create(null);
            else foreach(string location in saved){
                create(null);
                locations[order.Last()]=location;
                scope.Navigate(location);
            }
        }
    }
}
