using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Input;

// 채팅 대기열: 에이전트가 일하는 동안에도 메시지를 입력해 두면, 지금 작업이 끝난 뒤 차례로 보냅니다.
partial class DesktopChat {
    sealed class QueuedMessage {
        public readonly string Text,Attachment;
        public readonly string[] Files;
        public QueuedMessage(string text,string attachment="",string[] files=null){
            Text=text;Attachment=attachment;Files=files??new string[0];
        }
        public bool HasFiles{get{return Files.Length>0||Attachment.Length>0;}}
        public string Preview{get{return (HasFiles?"📎 ":"")+(Text.Length!=0?Text:Files.Length>0?System.IO.Path.GetFileName(Files[0]):"첨부 파일");}}
    }
    readonly List<QueuedMessage> queue=new List<QueuedMessage>();
    long sendGeneration,parallelGeneration;
    bool CanDispatchOther{get{return busy&&!stopping&&parallelChat==null&&(CourseRunning||leaseParked||ReservationWaiting);}}
    string NextQueueOwner(){
        if(parallelChat!=null||closed||readyChats==null)return null;
        if(!busy)return readyChats.FirstOrDefault();
        return CanDispatchOther?readyChats.FirstOrDefault(owner=>owner!=runChat):null;
    }
    bool queuePaused,composingText,queueDispatching;
    readonly List<string> readyChats=new List<string>();
    void TrackQueue(){
        if(id==null||readyChats==null)return;
        if(queue.Count==0||queuePaused)readyChats.Remove(id);
        else if(!readyChats.Contains(id))readyChats.Add(id);
    }
    sealed class ComposerDraft {
        public bool Paused; public string Text,Attachment;
        public string[] Files; public QueuedMessage[] Queued;
    }
    void KeepDraft(){
        if(voiceAudio!=null)CancelVoice();
        if(input.Text.Length+attachment.Length+attachedFiles.Count+queue.Count==0){drafts.Remove(id);return;}
        drafts[id]=new ComposerDraft{Text=input.Text,Attachment=attachment,Files=attachedFiles.ToArray(),Paused=queuePaused,Queued=queue.ToArray()};
    }
    void RestoreDraft(){
        ComposerDraft draft;drafts.TryGetValue(id,out draft);
        attachment=draft==null?"":draft.Attachment;
        attachedFiles.Clear();queue.Clear();
        if(draft!=null){attachedFiles.AddRange(draft.Files);queue.AddRange(draft.Queued);}
        queuePaused=draft!=null&&draft.Paused;
        input.Text=draft==null?"":draft.Text;input.CaretIndex=input.Text.Length;
        RenderAttachList();RenderQueue();
    }
    // 이전 버전에서 복원한 요청은 자동 실행하지 않는다.
    void ImportPausedQueues(){
        string file=System.IO.Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"작업로그","대기열-이관.json");
        if(!System.IO.File.Exists(file))return;
        try{
            var items=json.Deserialize<string[]>(System.IO.File.ReadAllText(file,System.Text.Encoding.UTF8));
            foreach(string text in items.Where(x=>!String.IsNullOrWhiteSpace(x))){
                drafts[Guid.NewGuid().ToString()]=new ComposerDraft{Text="",Attachment="",Files=new string[0],Queued=new[]{new QueuedMessage(text)},Paused=true};
            }
            System.IO.File.Move(file,file+"."+Guid.NewGuid().ToString("N")+".bak");
        }catch(Exception x){CrashLog("대기 요청 복원",x);}
    }
    void BindComposer(){
        TextCompositionManager.AddPreviewTextInputStartHandler(input,(s,e)=>composingText=true);
        TextCompositionManager.AddPreviewTextInputHandler(input,(s,e)=>composingText=false);
        input.LostKeyboardFocus+=(s,e)=>composingText=false;
        BindVoice();
        Find<Button>("QueueSend").Click+=(s,e)=>Enqueue();
        var toolbar=Find<Grid>("ComposerTools");
        toolbar.SizeChanged+=(s,e)=>{
            var access=Find<Button>("Access");
            access.Tag=e.NewSize.Width<460 ? Visibility.Collapsed : Visibility.Visible;
            Find<Button>("Model").MaxWidth=Math.Max(70,Math.Min(190,e.NewSize.Width-170));
        };
    }
    static string ComposerEnterRoute(bool working,bool controlSend,bool composing,ModifierKeys modifiers,bool repeat){
        if(composing || (modifiers!=ModifierKeys.None && modifiers!=ModifierKeys.Control))return "newline";
        if(!working && modifiers==ModifierKeys.None && controlSend)return "newline";
        if(repeat)return "ignore";
        return !working?"send":modifiers==ModifierKeys.Control?"steer":"queue";
    }
    void SendQueued(int index){
        if(index<0||index>=queue.Count||loading||parallelChat==id)return;
        var chosen=queue[index];
        if(busy&&!CanSendAlongside)return;
        queue.RemoveAt(index);queue.Insert(0,chosen);
        queuePaused=false;RenderQueue();RunQueue();
    }
    // 우편함은 작업 중인 채팅 것입니다(작업 중에 다른 채팅을 보고 있어도 권한 변경 등은 그 작업으로 갑니다, 2026-12-11).
    string InboxPath(){return System.IO.Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"대화기록","inbox",(busy&&runChat!=null?runChat:id)+".jsonl");}
    // 지금 보내기: 진행 중인 작업에 바로 추가 지시를 넣습니다(에이전트가 다음 단계에서 읽고 반영).
    void SendNow(string text){
        text=(text??"").Trim();if(text.Length==0)return;
        if(Elsewhere){if(queue.Count>=10){input.Text=text;status.Text="대기열은 10개까지 넣을 수 있습니다.";return;}queue.Add(new QueuedMessage(text));queuePaused=false;RenderQueue();status.Text="이 채팅에서 순서대로 보냅니다.";RunQueue();return;}
        // 비밀번호 카드가 떠 있을 때 입력창에 쓴 말은 그 카드의 비밀번호로만 보냅니다. 채팅·대화 기록에는 남기지 않습니다.
        if(busy && pendingAsk.Length>0 && pendingAskSecret){AnswerAsk(pendingAsk,text,"비밀번호 입력함");return;}
        // 에이전트가 질문 카드를 띄우고 기다리는 중이면, 입력창에 쓴 말은 그 질문의 답입니다.
        // (예전에는 카드가 자기 버튼 답만 기다려서, "2번"이라고 써도 카드가 닫힐 때까지 반영되지 않았습니다.)
        if(busy && pendingAsk.Length>0 && pendingAskAcceptsText && localApproval==null){AnswerAsk(pendingAsk,text,text);return;}
        // 다른 채팅이 작업 중일 때 이 채팅에서 보낸 말은 그 작업에 섞지 않고, 이 채팅의 대기열에 넣어 그 작업이 끝나면 보냅니다(2026-12-11).
        if(!busy||worker==null||stopping){queue.Insert(0,new QueuedMessage(text));queuePaused=false;RenderQueue();RunQueue();return;}
        try{
            string f=InboxPath();System.IO.Directory.CreateDirectory(System.IO.Path.GetDirectoryName(f));
            System.IO.File.AppendAllText(f,json.Serialize(new{text,at=DateTime.Now.ToString("s")})+"\n",new System.Text.UTF8Encoding(false));
            Add("user",text);MoveLiveBelow();status.Text="현재 작업에 반영했습니다 · 다음 단계에서 확인합니다.";
        }catch(Exception x){status.Text="지금 보내기 실패: "+x.Message;queue.Insert(0,new QueuedMessage(text));RenderQueue();}
    }
    // 작업 중에도 첨부(사진·파일)와 함께 보낼 수 있습니다(2026-12-08). 우편함에 {text, files}로 적으면 에이전트가 다음 단계에서 사진까지 보고 반영합니다.
    // 작업 중에 보낸 메시지 아래에서 진행 기록·생각·답이 이어지도록, 진행 중인 작업 칸을 그 메시지 밑으로 옮깁니다(2026-12-08).
    void MoveLiveBelow(){
        foreach(UIElement part in new UIElement[]{activeLog,workBrowserButton,livePanel}){
            if(part!=null&&messages.Children.Contains(part)){messages.Children.Remove(part);messages.Children.Add(part);}
        }
        FollowMessage(false);
    }
    bool KeepAttachedDraft(){
        if(attachedFiles.Count==0 && attachment.Length==0)return false;
        if(Elsewhere){status.Text="첨부한 메시지는 다른 채팅의 작업이 끝난 후 보낼 수 있어요.";return true;}
        if(!busy||worker==null||stopping){status.Text="첨부한 메시지는 답변이 끝난 후 보낼 수 있어요.";return true;}
        if(pendingAsk.Length>0){status.Text="질문 카드에 먼저 답해 주세요. 첨부는 그다음에 보낼 수 있어요.";return true;}
        string text=input.Text.Trim();
        var files=attachedFiles.ToList();
        if(attachment.StartsWith(imagePrefix))files.Add(attachment.Substring(imagePrefix.Length));
        else if(attachment.Length>0)text=(text+attachment).Trim();
        try{
            string f=InboxPath();System.IO.Directory.CreateDirectory(System.IO.Path.GetDirectoryName(f));
            System.IO.File.AppendAllText(f,json.Serialize(new{text=text.Length>0?text:"(첨부만 보냄)",files=files.ToArray(),at=DateTime.Now.ToString("s")})+"\n",new System.Text.UTF8Encoding(false));
            var pictures=files.Where(x=>System.Text.RegularExpressions.Regex.IsMatch(x,@"\.(png|jpe?g|webp|gif)$",System.Text.RegularExpressions.RegexOptions.IgnoreCase)).ToList();
            var others=files.Where(x=>FileIcon(x)!="🖼").ToList();
            Add("user",text+(others.Count>0?(text.Length>0?"\n":"")+"📎 "+String.Join(", ",others.Select(x=>System.IO.Path.GetFileName(x))):""),false,pictures);MoveLiveBelow();
            input.Clear();attachment="";attachedFiles.Clear();RenderAttachList();SyncControls();
            status.Text="첨부까지 현재 작업에 보냈습니다 · 다음 단계에서 반영합니다.";
        }catch(Exception x){status.Text="지금 보내기 실패: "+x.Message;}
        return true;
    } void SendNowFromInput(){if(KeepAttachedDraft())return;string t=input.Text.Trim();if(t.Length==0)return;input.Clear();SendNow(t);}
    void SendParallelNow(){
        if(parallelWorker==null||parallelWorker.HasExited){Enqueue();return;}
        if(parallelQuestionId!=null){status.Text="질문 카드에 먼저 답해 주세요.";return;}
        var text=input.Text.Trim();
        var files=attachedFiles.ToList();
        if(attachment.StartsWith(imagePrefix))files.Add(attachment.Substring(imagePrefix.Length));
        else text=(text+attachment).Trim();
        if(text.Length==0&&files.Count==0)return;
        try{
            var file=System.IO.Path.Combine(BaseDir,"대화기록","inbox",id+".jsonl");
            System.IO.Directory.CreateDirectory(System.IO.Path.GetDirectoryName(file));
            System.IO.File.AppendAllText(file,json.Serialize(new{text=text.Length>0?text:"(첨부만 보냄)",files=files.ToArray(),at=DateTime.Now.ToString("s")})+"\n",new System.Text.UTF8Encoding(false));
        }catch(Exception ex){status.Text="지금 보내기 실패: "+ex.Message;return;}
        input.Clear();attachment="";attachedFiles.Clear();RenderAttachList();
        Add("user",text+(files.Count>0?"\n📎 "+String.Join(", ",files.Select(x=>System.IO.Path.GetFileName(x))):""),false);
        status.Text="이 채팅의 현재 작업에 보냈습니다.";
    }
    void Enqueue(){
        string text=input.Text.Trim();
        bool files=attachedFiles.Count>0||attachment.Length>0;
        if(text.Length==0&&!files)return;
        if(!Elsewhere&&busy&&pendingAsk.Length>0&&pendingAskSecret){
            if(files){status.Text="질문 카드에 먼저 답해 주세요. 첨부는 입력창에 남아 있습니다.";return;}
            status.Text="비밀번호는 대기열에 저장하지 않습니다. 질문 카드 또는 Ctrl+Enter로 답해 주세요.";return;
        }
        if(queue.Count>=10){status.Text="대기열은 10개까지 넣을 수 있습니다.";return;}
        queue.Add(new QueuedMessage(text,attachment,attachedFiles.ToArray()));
        input.Clear();attachment="";attachedFiles.Clear();if(files)RenderAttachList();
        queuePaused=false;RenderQueue();
        status.Text=busy?"지금 작업이 끝나면 순서대로 보냅니다.":"";RunQueue();
    }
    void RenderQueue(){
        TrackQueue();
        if(!closed&&!loading&&!updating)Filter();
        var panel=Find<StackPanel>("QueuePanel");if(panel==null)return;panel.Children.Clear();
        if(queue.Count==0){panel.Visibility=Visibility.Collapsed;SyncSendButton();return;}
        panel.Visibility=Visibility.Visible;
        var line=new SolidColorBrush(Color.FromRgb(0xE2,0xE5,0xE8));
        var box=new Border{CornerRadius=new CornerRadius(18,18,0,0),BorderBrush=line,BorderThickness=new Thickness(1,1,1,0),Background=new SolidColorBrush(Color.FromRgb(0xFC,0xFC,0xFC)),Padding=new Thickness(10,4,6,9),Margin=new Thickness(12,0,12,-9)};
        var list=new StackPanel();box.Child=new ScrollViewer{Content=list,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,MaxHeight=145};
        for(int i=0;i<queue.Count;i++){
            int index=i;
            var row=new DockPanel{Margin=new Thickness(0,2,0,0),MinHeight=26};
            var remove=new Button{Content="\uE74D",FontFamily=new FontFamily("Segoe MDL2 Assets"),ToolTip="대기열에서 빼기",Padding=new Thickness(8,2,8,2),Foreground=Brushes.Gray};
            remove.Click+=(s,e)=>{var snapshot=queue.ToArray();if(index<snapshot.Length && ConfirmRemoval(window,"대기 중인 요청을 제거할까요?","이 요청을 대기열에서 제거합니다.","요청 제거") && queue.SequenceEqual(snapshot)){queue.RemoveAt(index);RenderQueue();}};
            var edit=new Button{Content="수정",ToolTip="입력창으로 가져와서 고치기",Padding=new Thickness(8,2,8,2),Foreground=Brushes.DimGray,FontSize=12};
            edit.Click+=(s,e)=>{
                if(index>=queue.Count)return;
                var entry=queue[index];
                if(entry.HasFiles&&(attachment.Length>0||attachedFiles.Count>0)){status.Text="입력창의 첨부를 먼저 정리해 주세요.";return;}
                queue.RemoveAt(index);
                if(entry.HasFiles){attachment=entry.Attachment;attachedFiles.AddRange(entry.Files);RenderAttachList();}
                input.Text=input.Text.Length>0?input.Text+"\n"+entry.Text:entry.Text;
                input.CaretIndex=input.Text.Length;input.Focus();RenderQueue();
            };
            var up=new Button{Content="↑",ToolTip="먼저 보내기",Padding=new Thickness(8,2,8,2),Foreground=Brushes.DimGray,IsEnabled=index>0};
            up.Click+=(s,e)=>{if(index>0&&index<queue.Count){var t=queue[index];queue.RemoveAt(index);queue.Insert(index-1,t);RenderQueue();}};
            bool waitOnly=busy&&!Elsewhere;
            var now=new Button{Content=waitOnly?"대기 중":CanSendAlongside?"보내기":Elsewhere?"대기 중":"보내기",IsEnabled=!waitOnly&&parallelChat!=id&&(!Elsewhere||CanSendAlongside),ToolTip=waitOnly?"작업이 끝나면 자동 전송":"이 요청 보내기",Padding=new Thickness(8,2,8,2),Foreground=new SolidColorBrush(Color.FromRgb(0x83,0x89,0x8D)),FontSize=12};
            now.Click+=(s,e)=>SendQueued(index);
            DockPanel.SetDock(remove,Dock.Right);DockPanel.SetDock(edit,Dock.Right);DockPanel.SetDock(up,Dock.Right);DockPanel.SetDock(now,Dock.Right);
            var more=new Button{Content="⋯",ToolTip="메시지 옵션"};
            var options=new ContextMenu();var revise=new MenuItem{Header="메시지 수정"};var earlier=new MenuItem{Header="먼저 보내기",IsEnabled=index>0};
            revise.Click+=(s,e)=>edit.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));earlier.Click+=(s,e)=>up.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            options.Items.Add(revise);options.Items.Add(earlier);
            var clear=new MenuItem{Header="대기 중인 요청 모두 지우기"};
            clear.Click+=(s,e)=>{if(!ConfirmRemoval(window,"대기 중인 요청을 모두 지울까요?","아직 보내지 않은 요청을 대기열에서 모두 제거합니다.","모두 지우기"))return;queue.Clear();RenderQueue();};
            options.Items.Add(new Separator());options.Items.Add(clear);more.ContextMenu=options;more.Click+=(s,e)=>{options.PlacementTarget=more;options.IsOpen=true;};
            DockPanel.SetDock(more,Dock.Right);row.Children.Add(more);row.Children.Add(remove);row.Children.Add(now);
            row.Children.Add(new TextBlock{Text="↳   "+queue[index].Preview.Replace("\r"," ").Replace("\n"," "),TextTrimming=TextTrimming.CharacterEllipsis,VerticalAlignment=VerticalAlignment.Center,ToolTip=queue[index].Preview});
            list.Children.Add(row);
        }
        panel.Children.Add(box);SyncSendButton();
    }
    // 작업 중일 때: 입력이나 첨부가 있으면 ↑(대기열에 추가), 중지 버튼은 ■
    // 2026-12-13 사용자 지적("화살표랑 정지버튼 가운데 정렬해"): 예전 도형은 좌표가 (2,1)·(3,3)에서 시작해 그만큼 오른쪽 아래로 밀려 그려졌고,
    // 작업 시작 순간에는 글꼴 문자 "■"를 넣어 또 다르게 어긋났습니다. 크기를 고정하고 도형을 그 칸에 꽉 맞춰(Stretch) 버튼 정가운데에 둡니다.
    static FrameworkElement SendGlyph(bool stop,Brush ink=null){
        if(ink==null)ink=Brushes.White;
        if(stop)return new System.Windows.Shapes.Rectangle{Width=9,Height=9,RadiusX=1.5,RadiusY=1.5,Fill=ink,
            HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center,SnapsToDevicePixels=true};
        return new System.Windows.Shapes.Path{Data=Geometry.Parse("M6,0 V13 M0,6 L6,0 L12,6"),Stretch=Stretch.Uniform,Width=12,Height=13,
            Stroke=ink,StrokeThickness=1.6,StrokeLineJoin=PenLineJoin.Round,StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round,
            HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center,SnapsToDevicePixels=true};
    }
    void SyncSendButton(){
        var ph=Find<TextBlock>("Placeholder");
        if(CanSendAlongside||parallelChat==id){
            bool running=parallelChat==id;
            if(ph!=null)ph.Text=running?"Enter 대기 · Ctrl+Enter 바로 보내기":"무엇이든 요청하세요";
            var pendingButton=Find<Button>("QueueSend");
            pendingButton.Visibility=running&&(!String.IsNullOrWhiteSpace(input.Text)||attachment.Length>0||attachedFiles.Count>0)?Visibility.Visible:Visibility.Collapsed;
            pendingButton.ToolTip="Enter · 대기열에 추가 / Ctrl+Enter · 현재 작업에 바로 반영";System.Windows.Automation.AutomationProperties.SetName(pendingButton,"대기열에 추가");
            send.Content=SendGlyph(running);send.ToolTip=running?"이 채팅 중지":"보내기";
            System.Windows.Automation.AutomationProperties.SetName(send,(string)send.ToolTip);
            send.IsEnabled=running?parallelWorker!=null:!loading&&(!String.IsNullOrWhiteSpace(input.Text)||attachment.Length>0||attachedFiles.Count>0);
            return;
        }
        if(ph!=null)ph.Text=busy?(Elsewhere?"다른 작업이 끝나면 전송됩니다":"Enter 대기 · Ctrl+Enter 바로 보내기"):"무엇이든 요청하세요";
        Find<Button>("Mic").IsEnabled=!loading;
        bool typed=!String.IsNullOrWhiteSpace(input.Text);
        bool hasDraft=typed||attachedFiles.Count>0||attachment.Length>0;
        var later=Find<Button>("QueueSend");
        later.Visibility=busy&&!Elsewhere&&hasDraft?Visibility.Visible:Visibility.Collapsed;
        send.Content=SendGlyph(busy&&!Elsewhere);
        later.Content=SendGlyph(false,new SolidColorBrush(Color.FromRgb(40,42,46)));
        string label=busy?(Elsewhere?"대기열에 추가":stopping?"중지 중":"응답 중지"):"보내기";
        send.ToolTip=busy?label:prefs.ctrlEnterSend?"보내기 (Ctrl+Enter) · 줄바꿈 (Enter)":"보내기 (Enter 또는 Ctrl+Enter) · 줄바꿈 (Shift+Enter)";
        bool answering=busy&&!Elsewhere&&pendingAsk.Length>0&&pendingAskSecret;
        if(answering&&ph!=null)ph.Text="질문에 답하기";
        later.ToolTip=answering?"비밀번호는 Ctrl+Enter로 답하기":"Enter · 대기열에 추가 / Ctrl+Enter · 현재 작업에 바로 반영";
        System.Windows.Automation.AutomationProperties.SetName(later,answering?"질문에 답하기":"대기열에 추가");
        System.Windows.Automation.AutomationProperties.SetName(send,label);
        send.IsEnabled=busy?(Elsewhere?hasDraft&&!loading:worker!=null&&!stopping&&!worker.HasExited):!loading&&(hasDraft||queue.Count>0);
    }
    async void RunQueue(){
        if(queueDispatching||NextQueueOwner()==null)return;
        queueDispatching=true;bool ownsDispatch=true;
        try{
            await Task.Delay(400);
            while(loading&&!closed&&NextQueueOwner()!=null)await Task.Delay(100);
            string owner;while((owner=NextQueueOwner())!=null){

                if(owner!=id){
                    ComposerDraft d;
                    if(!drafts.TryGetValue(owner,out d)||d.Paused||d.Queued.Length==0){readyChats.RemoveAt(0);continue;}
                    if(!await Open(owner)){
                        if(owner==id){queuePaused=true;RenderQueue();}
                        else readyChats.Remove(owner);
                        continue;
                    }
                }
                if(closed||loading||id!=owner||NextQueueOwner()!=owner)return;
                if(queuePaused||queue.Count==0){readyChats.Remove(owner);continue;}
                var next=queue[0];
                // Send validates synchronously before setting busy. Leave rejected items visible.
                var before=sendGeneration;var other=parallelGeneration;var task=SendCore(false,next.Text,null,next);
                if(before==sendGeneration&&other==parallelGeneration){queuePaused=true;RenderQueue();await task;continue;}
                queue.RemoveAt(0);RenderQueue();
                // A queued course can itself yield while its response is pending.
                if(before!=sendGeneration){queueDispatching=false;ownsDispatch=false;RunQueue();}
                await task;
                return;
            }
        }catch(Exception x){CrashLog("채팅 대기열",x);status.Text=x.Message;}
        finally{if(ownsDispatch){queueDispatching=false;if(NextQueueOwner()!=null)RunQueue();}}
    }
}
