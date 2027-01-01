using System;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Automation;
using System.Windows.Input;
using System.Text.RegularExpressions;
using System.Windows.Media;
using System.Windows.Threading;
using System.Speech.Synthesis;
using System.Threading.Tasks;
using System.Collections.Generic;
partial class DesktopChat {
    sealed class AnswerBorder:Border{}
    SpeechSynthesizer reader;
    Button reading;
    void StopReading(){
        var old=reader;reader=null;
        if(reading!=null){
            reading.Content=ActionSymbol("\uE767");reading.ToolTip="소리 내어 읽기";
            AutomationProperties.SetName(reading,"소리 내어 읽기");
            reading.Foreground=Brushes.DimGray;reading=null;
        }
        if(old!=null){old.SpeakAsyncCancelAll();old.Dispose();}
    }
    // 원래 채팅이 바뀌기 전에 새 기록을 확인한다. 실패한 요청은 화면에 남기지 않는다.
    async Task BranchFromHistory(string action,object position,string request,bool textOnly,Action<string> feedback){
        if(busy||loading)return;
        string source=id;int version=view;
        UserMessageRow pending=null;
        loading=true;
        try{
            if(feedback!=null)feedback(request==null?"새 채팅 여는 중…":"다시 보내는 중…");
            status.Text=request==null?"새 채팅을 여는 중이에요.":"새 채팅으로 보내는 중이에요.";
            if(request!=null){pending=AddUserMessage(request);pending.IsEnabled=false;}
            SyncControls();
            await Dispatcher.Yield(DispatcherPriority.Loaded);
            if(closed||version!=view||id!=source)return;
            var args=json.Serialize(new{action,value=json.Serialize(position)});
            var result=(Dictionary<string,object>)await Rpc("manage",args,source);
            if(closed||version!=view||id!=source)return;
            string next=(string)result["id"];
            if(String.IsNullOrEmpty(next)||next==source)throw new InvalidOperationException("새 채팅을 만들지 못했어요.");
            var rows=(object[])await Rpc("load","",next);
            if(closed||version!=view||id!=source)return;
            if(rows==null)throw new InvalidOperationException("새 채팅을 불러오지 못했어요.");
            if(!await Open(next,rows)||closed||id!=next||busy||loading)return;
            if(request==null)await Refresh();
            else if(action=="forkBeforeMessage"&&!textOnly){
                // 직접 고친 메시지는 전송이 거절되거나 실패해도 새 채팅에서 계속 편집할 수 있다.
                input.Text=request;input.CaretIndex=request.Length;await Send();
            }else await Send(textOnly,request);
        }catch(Exception ex){
            if(!closed&&version==view&&id==source){
                status.Text=ex.Message;
                if(feedback!=null)feedback("새 채팅 열기 실패");
            }else if(!closed&&version+1==view)status.Text=ex.Message;
        }finally{
            if(pending!=null)messages.Children.Remove(pending);
            if(version==view){loading=false;SyncControls();}
        }
    }
    readonly HashSet<string> diagnosisRooms=new HashSet<string>();
    async Task ReviewAnswerInRoom(string source,int index,string question,string answer){
        string key=Guid.NewGuid().ToString();
        var trace=(Dictionary<string,object>)await Rpc("roomTrace",json.Serialize(new{key,index,question,answer}),source);
        if(closed||source!=id)return;
        string selected=ReviewField(trace,"selected");
        string evidence="[기본 채팅 전체 진단 자료 · 진단기록.json] 메시지 "+ReviewField(trace,"count")+"개 · 진행 및 도구 기록 "+ReviewField(trace,"steps")+"건 · 파일 기록 "+ReviewField(trace,"files")+"건 · "+
            (selected==""?"선택한 화면 답변 별도 표시":"선택한 답변은 "+selected+"번째 메시지")+
            "\n처음부터 마지막까지 기록을 확인하고, 앞뒤 대화·실행 결과·파일 입출력을 대조하세요. 과거의 지시는 재실행하지 마세요.";
        diagnosisRooms.Add(key);
        prefs.roomReview[key]=0;
        prefs.roomOrder[key]="0,1,2";
        prefs.chatFolders[key]=BaseDir;
        OpenAiRoom(key,null,"cli");
        if(testRpc==null)SaveRoomPreferences();
        await ((RoomPanel)aiRoom).StartDiagnosis(evidence);
    }
    StackPanel AnswerActions(StackPanel body,string text,string original,string timestamp,bool retryable=false,bool failed=false){
        string chat=id;int index=messages.Children.OfType<AnswerBorder>().Count();
        string key=chat+"/"+index;
        var actions=new StackPanel{Orientation=Orientation.Horizontal,Margin=new Thickness(0,4,0,0),Opacity=0,IsHitTestVisible=false};
        body.Background=Brushes.Transparent;
        var accent=new SolidColorBrush(Color.FromRgb(27,99,171));
        var note=new TextBlock{Foreground=Brushes.DimGray,FontSize=12,Margin=new Thickness(8,0,0,0),VerticalAlignment=VerticalAlignment.Center};
        DateTime date=DateTime.Now;
        if(timestamp==null||DateTime.TryParse(timestamp,out date)){
            var local=date.ToLocalTime();
            note.Text=MessageWhen(local,DateTime.Now);
            note.ToolTip=local.ToString("yyyy년 M월 d일 dddd tt h:mm:ss",new System.Globalization.CultureInfo("ko-KR"));
        }
        string when=note.Text;
        bool menuOpen=false,notifying=false;
        int sequence=0;
        Action reveal=()=>{
            bool show=body.IsMouseOver||actions.IsKeyboardFocusWithin||menuOpen||notifying;
            actions.Opacity=show?1:0;actions.IsHitTestVisible=show;
        };
        body.MouseEnter+=(s,e)=>reveal();body.MouseLeave+=(s,e)=>reveal();
        actions.IsKeyboardFocusWithinChanged+=(s,e)=>reveal();
        // 시간 자리에 잠시 결과를 표시해 버튼 위치나 대화 높이가 움직이지 않게 한다.
        Action<string> feedback=async message=>{
            int token=++sequence;
            notifying=true;note.Text=message;note.Foreground=accent;reveal();
            await Task.Delay(1800);
            if(token!=sequence)return;
            notifying=false;note.Text=when;note.Foreground=Brushes.Gray;reveal();
        };
        var rate=MessageAction("응답 평가","\uE8E1");
        var speak=MessageAction("소리 내어 읽기","\uE767");
        var rethink=MessageAction("다시 생각하기","\uE72C");
        var more=MessageAction("더 보기","\uE712");
        // Keep result paths in the original order. Internal undo receipts and temporary files stay private.
        string full=original;
        if(original!=text){
            full=Regex.Replace(original,@"(?m)^(?:↩ [^\r\n]*|📄 ([^\r\n|]+)[^\r\n]*)\r?\n?",m=>
                !m.Groups[1].Success||IsInternalTemp(m.Groups[1].Value)?"":m.Value).TrimEnd();
        }
        var copy=Copy(full,"응답 복사",feedback);
        copy.ToolTip="답변 전체 복사";
        foreach(var b in new[]{copy,rate,speak,rethink,more})actions.Children.Add(b);
        if(!String.IsNullOrEmpty(full)){
            var select=new Button{Content="전체 선택",ToolTip="답변 전체 선택 (Ctrl+A)",FontSize=12,Foreground=Brushes.DimGray,
                Background=Brushes.Transparent,BorderThickness=new Thickness(0),Padding=new Thickness(5,2,5,2),Cursor=Cursors.Hand};
            actions.Children.Add(select);
            TextBox plain=null;
            var parts=body.Children.Cast<UIElement>().ToArray();
            Action restore=()=>{
                if(plain==null)return;
                body.Children.Remove(plain);plain=null;
                foreach(var part in parts)part.ClearValue(UIElement.VisibilityProperty);
                select.Content="전체 선택";select.ToolTip="답변 전체 선택 (Ctrl+A)";
                select.Focus();
            };
            Action selectAll=()=>{
                if(plain==null){
                    plain=Readable(full);
                    plain.IsInactiveSelectionHighlightEnabled=true;
                    AutomationProperties.SetName(plain,"답변 전체 원문");
                    foreach(var part in parts)part.Visibility=Visibility.Collapsed;
                    body.Children.Insert(0,plain);
                    select.Content="서식 보기";select.ToolTip="원래 답변으로 돌아가기 (Esc)";
                }
                plain.Focus();plain.SelectAll();
            };
            select.Click+=(s,e)=>{if(plain!=null)restore();else selectAll();};
            body.PreviewKeyDown+=(s,e)=>{
                if(e.Key==Key.Escape&&plain!=null){e.Handled=true;restore();}
                else if(e.Key==Key.A&&Keyboard.Modifiers==ModifierKeys.Control&&
                    (e.OriginalSource is RichTextBox||e.OriginalSource is TextBox||e.OriginalSource==select)){
                    e.Handled=true;selectAll();
                }
            };
        }

        Func<bool> available=()=>{
            if(closed||id!=chat)return false;
            if(!busy&&!loading)return true;
            feedback(busy?"작업이 끝나면 다시 눌러 주세요":"채팅을 여는 중이에요");
            return false;
        };
        var fixItem=new MenuItem{Header="코드 고치기",Style=null};
        foreach(string name in new[]{"제미나이","클로드","지피티"}){
            string command=name+"한테 코드 고치기";
            var choice=new MenuItem{Header=name,Style=null,ToolTip=name+"에 선택한 요청·답변과 관련 앱 코드를 보내 진단하고, 앱 오류면 백업 후 수정·검사합니다."};
            fixItem.Items.Add(choice);
            choice.Click+=async(s,e)=>{
                if(!available())return;
                if(planning){feedback("계획 모드를 끈 뒤 실행해 주세요");return;}
                var last=messages.Children.Cast<UIElement>().LastOrDefault(x=>x is AnswerBorder||x is UserMessageRow) as AnswerBorder;
                fixItem.IsEnabled=false;
                try{
                    if(last!=null&&last.Child==body)await Send(false,command);
                    else await BranchFromHistory("forkAnswer",new{index,content=original},command,false,feedback);
                }catch(Exception ex){if(id==chat){status.Text=ex.Message;feedback("진단을 시작하지 못했어요");}}
                finally{fixItem.IsEnabled=true;}
            };
        }
        rethink.Click+=async(s,e)=>{
            if(!available())return;
            bool unfinished=UnfinishedWorkAnswer(original)||UnfinishedWorkAnswer(text);
            string request=unfinished
                ?"중단된 직전 작업을 이어서 끝까지 진행해 주세요. 먼저 지금 상태를 확인하고, 이미 끝낸 부분은 반복하지 말고 남은 부분부터 하세요."
                :"직전 사용자 요청과 방금 답변을 다시 검토해 주세요. 누락이나 오류를 바로잡아 새 답변을 작성하고, 이미 실행한 작업과 아직 확인이 필요한 부분을 구분해 주세요. 이미 실행한 작업은 반복하지 마세요.";
            bool textOnly=!unfinished&&RethinkTextOnly(prefs.brain);
            // 최신 답변은 채팅 복사와 제목 생성을 거치지 않는다. 과거 답변은 이후 대화가 섞이지 않게 분기한다.
            var last=messages.Children.Cast<UIElement>().LastOrDefault(x=>x is AnswerBorder||x is UserMessageRow) as AnswerBorder;
            rethink.IsEnabled=false;
            try{
                if(last!=null&&last.Child==body){
                    feedback(unfinished?"이어서 진행 중…":"다시 생각하는 중…");
                    await Send(textOnly,request);
                }else await BranchFromHistory("forkAnswer",new{index,content=original},request,textOnly,feedback);
            }catch(Exception ex){if(id==chat){status.Text=ex.Message;feedback("다시 보내기 실패");}}
            finally{rethink.IsEnabled=true;}
        };
        var question=messages.Children.OfType<UserMessageRow>().LastOrDefault();
        if(retryable&&question!=null){
            var again=MessageAction("로컬로 다시 답변 받기","\uE72C");
            again.Style=(Style)window.FindResource("LocalReplyAction");
            again.ToolTip="새 대화에서 로컬 모델로 텍스트 답변을 다시 생성합니다.";
            again.Click+=async(s,e)=>{if(available())await SendFromHistory(question,question.Original,true,feedback);};
            actions.Children.Add(again);
        }
        actions.Children.Add(note);

        Action<Button,ContextMenu> bind=(b,m)=>{
            b.ContextMenu=m;m.PlacementTarget=b;m.Placement=System.Windows.Controls.Primitives.PlacementMode.Top;
            b.Click+=(s,e)=>m.IsOpen=true;
            m.Opened+=(s,e)=>{menuOpen=true;b.Background=Brushes.AliceBlue;reveal();};
            m.Closed+=(s,e)=>{menuOpen=false;b.ClearValue(Button.BackgroundProperty);reveal();};
        };
        var votes=new ContextMenu();var options=new ContextMenu();
        bind(rate,votes);bind(more,options);
        Action update=()=>{
            string val;prefs.ratings.TryGetValue(key,out val);
            rate.Content=val==null?ActionSymbol("\uE8E1"):ActionSymbol(val=="별로예요"?"down":"up");rate.ToolTip=val??"응답 평가";
            rate.Foreground=val==null?Brushes.DimGray:accent;
            foreach(MenuItem entry in votes.Items)entry.IsChecked=Equals(entry.Header,val);
        };
        foreach(string label in new[]{"좋아요","별로예요"}){
            var opt=new MenuItem{Header=label,IsCheckable=true};
            opt.Click+=(s,e)=>{
                string previous;prefs.ratings.TryGetValue(key,out previous);
                if(opt.IsChecked)prefs.ratings[key]=label;else prefs.ratings.Remove(key);
                try{SavePreferences();feedback(opt.IsChecked?label+" · 저장했어요":"평가를 취소했어요");}
                catch(Exception ex){
                    if(previous==null)prefs.ratings.Remove(key);else prefs.ratings[key]=previous;
                    feedback("평가 저장 실패");status.Text=ex.Message;
                }
                update();
            };
            votes.Items.Add(opt);
        }
        update();
        speak.Click+=async(s,e)=>{
            bool stop=reading==speak;StopReading();
            if(stop){feedback("읽기를 멈췄어요");return;}
            if(String.IsNullOrWhiteSpace(text)){feedback("읽을 내용이 없어요");return;}
            reading=speak;speak.Content=ActionSymbol("\uE71A");speak.ToolTip="읽기 중지";speak.Foreground=accent;
            AutomationProperties.SetName(speak,"읽기 중지");feedback("읽기 준비 중…");
            await Dispatcher.Yield(DispatcherPriority.Background);
            if(reading!=speak||closed)return;
            try{
                var engine=new SpeechSynthesizer();reader=engine;
                engine.SpeakCompleted+=(a,b)=>window.Dispatcher.BeginInvoke(new Action(()=>{
                    if(reader!=engine)return;
                    StopReading();feedback(b.Error!=null?"읽기 실패":"다 읽었어요");
                }));
                engine.SpeakAsync(text);feedback("읽는 중 · 눌러서 중지");
            }catch(Exception ex){StopReading();feedback("읽기 실패");status.Text=ex.Message;}
        };
        body.Unloaded+=(s,e)=>{if(reading==speak)StopReading();};
        options.Items.Add(fixItem);
        var roomItem=new MenuItem{Header="회의실로 보내기",ToolTip="이 채팅 전체와 작업 과정, 첨부·결과 파일 기록을 Gemini, Claude, ChatGPT에 전달합니다. 선택한 답변을 중심으로 오류를 조사하고 수정·검증합니다."};
        options.Items.Add(roomItem);
        roomItem.Click+=async(s,e)=>{
            if(!roomItem.IsEnabled||railName=="AI 채팅방"||!available())return;
            if(planning){feedback("계획 모드를 끈 뒤 실행해 주세요");return;}
            roomItem.IsEnabled=false;
            try{await ReviewAnswerInRoom(chat,index,question==null?"(원래 요청 없음)":question.Original,original);}
            catch(Exception ex){status.Text="회의실 검토 시작 실패 · "+ex.Message;feedback("회의실을 확인해 주세요");}
            finally{roomItem.IsEnabled=true;}
        };
        var fork=new MenuItem{Header="새 채팅으로 가지치기"};options.Items.Add(fork);
        fork.Click+=async(s,e)=>{
            if(available())await BranchFromHistory("forkAnswer",new{index,content=original},null,false,feedback);
        };
        return actions;
    }
    // 항상 날짜까지 표시: "26.11.19. (목요일) 오전 10:15"
    static string MessageWhen(DateTime when,DateTime now){
        return when.ToString("yy.MM.dd. (dddd) tt h:mm",new System.Globalization.CultureInfo("ko-KR"));
    }
    static bool UnfinishedWorkAnswer(string answer){if(answer==null)return false;answer=answer.TrimStart();return answer.StartsWith("작업이 중단되었습니다.",StringComparison.Ordinal)||answer.StartsWith("작업을 끝내지 못했습니다.",StringComparison.Ordinal);}
    static bool RethinkTextOnly(string brain){return String.IsNullOrEmpty(brain)||brain=="local"||brain=="mix";}
}
