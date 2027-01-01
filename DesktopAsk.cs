using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

// 질문·승인 카드 (ChatGPT·Codex식): 작업을 끝내지 않고 입력창 위에 카드를 띄워 답을 받습니다.
// 에이전트가 stderr로 "@ask {...}"를 보내면 카드를 띄우고, 고른 답을 우편함(inbox)에 {askId, answer}로 적어 돌려줍니다.
partial class DesktopChat {
    string pendingAsk="";
    Process mainFolderApproval,parallelFolderApproval;
    void SyncAskLayout(){
        bool main=(pendingAsk!=""||mainFolderApproval!=null)&&(localApproval!=null||runChat==null||runChat==id);
        bool other=(parallelQuestionId!=null||parallelFolderApproval!=null)&&parallelChat==id;
        var host=Find<StackPanel>("AskPanel");
        if(host!=null)host.Visibility=main?Visibility.Visible:Visibility.Collapsed;
        var frame=Find<Border>("ComposerFrame");
        var group=frame==null?null:frame.Parent as Grid;
        if(group!=null)group.Visibility=main||other?Visibility.Collapsed:Visibility.Visible;
        if(livePanel!=null&&liveAction!=null)livePanel.Visibility=main?Visibility.Collapsed:Visibility.Visible;
    }
    void ShowLocalFolderApproval(Process proc,string line,bool alongside){
        var panel=alongside?parallelQuestion:Find<StackPanel>("AskPanel");
        if(panel==null)return;
        RoomQuestion(proc,null,line,panel);
        var pending=pendingRoomQuestions.ContainsKey(proc)?proc:null;
        if(alongside){
            parallelFolderApproval=pending;
            panel.Visibility=pending!=null?Visibility.Visible:Visibility.Collapsed;
        }else mainFolderApproval=pending;
        SyncAskLayout();
        if(pending!=null&&((alongside?parallelChat:runChat)==id))FollowMessage(false);
    }
    void ClearLocalFolderApproval(Process proc){
        if(mainFolderApproval==proc)mainFolderApproval=null;
        else if(parallelFolderApproval==proc){
            parallelFolderApproval=null;
            if(parallelQuestion!=null&&parallelQuestionId==null)parallelQuestion.Visibility=Visibility.Collapsed;
        }else return;
        SyncAskLayout();
    }
    // 지금 떠 있는 카드가 글로 답할 수 있는 질문 카드인지(승인·비밀번호·버튼 전용 카드는 아님).
    // 이런 카드가 떠 있을 때 아래 입력창에 쓴 메시지는 그 질문의 답으로 보냅니다.
    bool pendingAskAcceptsText,pendingAskSecret;
    Window askNotice;

    static void TextElementFont(DependencyObject element){System.Windows.Documents.TextElement.SetFontFamily(element,new FontFamily("Malgun Gothic"));}
    static void CardButton(Button button,bool outline=false,bool primary=false){
        var border=new FrameworkElementFactory(typeof(Border));
        border.SetValue(Border.CornerRadiusProperty,new CornerRadius(7));
        border.SetValue(Border.BorderThicknessProperty,new Thickness(outline?1:0));
        border.SetValue(Border.BorderBrushProperty,new SolidColorBrush(Color.FromRgb(223,225,229)));
        border.SetValue(Border.BackgroundProperty,new TemplateBindingExtension(Control.BackgroundProperty));
        var presenter=new FrameworkElementFactory(typeof(ContentPresenter));
        presenter.SetValue(FrameworkElement.MarginProperty,new TemplateBindingExtension(Control.PaddingProperty));
        presenter.SetValue(FrameworkElement.HorizontalAlignmentProperty,new TemplateBindingExtension(Control.HorizontalContentAlignmentProperty));
        presenter.SetValue(FrameworkElement.VerticalAlignmentProperty,VerticalAlignment.Center);
        border.AppendChild(presenter);
        var template=new ControlTemplate(typeof(Button)){VisualTree=border};
        var hover=new Trigger{Property=UIElement.IsMouseOverProperty,Value=true};
        hover.Setters.Add(new Setter(Control.BackgroundProperty,new SolidColorBrush(primary?Color.FromRgb(47,67,94):Color.FromRgb(244,245,247))));
        template.Triggers.Add(hover);button.Template=template;button.Background=primary?ReviewInk("#18283D"):Brushes.White;button.Cursor=Cursors.Hand;
        if(primary)button.Foreground=Brushes.White;
    }
    static Button DecisionButton(string label,Action action,bool primary=false){
        var button=ReviewChoice(label,action);
        CardButton(button,!primary,primary);
        button.FontWeight=FontWeights.SemiBold;
        button.Margin=new Thickness(0,3,8,3);
        System.Windows.Automation.AutomationProperties.SetName(button,label);
        return button;
    }
    System.Threading.Tasks.TaskCompletionSource<bool> localApproval;
    string localApprovalId;
    System.Threading.Tasks.Task<bool> AskLocal(string title,string message){
        if(!String.IsNullOrEmpty(pendingAsk))return System.Threading.Tasks.Task.FromResult(false);
        var result=new System.Threading.Tasks.TaskCompletionSource<bool>();
        localApprovalId=Guid.NewGuid().ToString();localApproval=result;
        ShowAsk(new Dictionary<string,object>{{"askId",localApprovalId},{"kind","approve"},{"title",title},{"question",message},{"options",new[]{"승인","거부"}},{"choicesOnly",true}});
        return result.Task;
    }
    void ShowAsk(Dictionary<string,object> q,StackPanel inline=null,Action<string,string,string> respond=null){
        Action<string,string,string> answerCard=respond??new Action<string,string,string>(AnswerAsk);
        string askId=Convert.ToString(q["askId"]);
        if(inline==null && localApproval!=null && askId!=localApprovalId)HideAsk(localApprovalId);
        string kind=q.ContainsKey("kind")?Convert.ToString(q["kind"]):"question";
        bool approve=kind=="approve";
        bool secret=q.ContainsKey("secret")&&String.Equals(Convert.ToString(q["secret"]),"true",StringComparison.OrdinalIgnoreCase);
        bool choiceOnly=q.ContainsKey("choicesOnly")&&Equals(q["choicesOnly"],true);
        bool questionMode=!approve&&kind!="login"&&!secret;
        string title=q.ContainsKey("title")?Convert.ToString(q["title"]):(approve?"승인이 필요해요":"질문");
        string question=q.ContainsKey("question")?Convert.ToString(q["question"]):"";
        var options=new List<string>();
        if(q.ContainsKey("options")&&q["options"] is System.Collections.IEnumerable)foreach(var o in (System.Collections.IEnumerable)q["options"])options.Add(Convert.ToString(o));
        bool courseLogin=kind=="login"&&!secret&&choiceOnly&&options.Contains("완료했어요")
            &&System.Text.RegularExpressions.Regex.IsMatch(question,@"K[\s-]?MOOC|케이무크",System.Text.RegularExpressions.RegexOptions.IgnoreCase)
            &&System.Text.RegularExpressions.Regex.IsMatch(question,@"로그\s*인|비밀\s*번호|아이디")
            &&!System.Text.RegularExpressions.Regex.IsMatch(question,@"인증\s*(코드|번호)|CAPTCHA|2단계|로그아웃|로그인 차단",System.Text.RegularExpressions.RegexOptions.IgnoreCase);
        if(courseLogin){
            title="K-MOOC 로그인";
            question="Chrome에서 아이디와 비밀번호를 입력해 로그인한 뒤 아래에서 로그인 완료를 눌러 주세요.";
        }
        bool required=q.ContainsKey("requiredInput")&&Equals(q["requiredInput"],true);
        if(inline==null)pendingAsk=askId;

        var panel=inline??Find<StackPanel>("AskPanel");panel.Children.Clear();
        var line=new SolidColorBrush(Color.FromRgb(0xE2,0xE5,0xE8));
        var ink=new SolidColorBrush(Color.FromRgb(32,32,32));
        var muted=new SolidColorBrush(Color.FromRgb(100,100,100));
        var card=new Border{CornerRadius=new CornerRadius(20),BorderBrush=line,BorderThickness=new Thickness(1),Background=Brushes.White,Padding=new Thickness(10,12,10,10),Margin=new Thickness(0,0,0,8)};
        var root=new StackPanel();TextElementFont(root);card.Child=root;
        var head=new DockPanel{Margin=new Thickness(8,0,2,6)};
        var close=new Button{Content="×",FontFamily=new FontFamily("Segoe UI"),FontSize=18,Width=26,Height=26,ToolTip=approve?"거부하고 닫기":required?"작업 중지":"질문 닫기",Foreground=muted};
        CardButton(close);close.Click+=(s,e)=>answerCard(askId,approve?"거부":required?"작업 중지":"",approve?"거부":required?"작업 중지":"질문 닫음");
        DockPanel.SetDock(close,Dock.Right);head.Children.Add(close);
        string heading=approve&&(title=="작업 승인"||title=="승인"||title=="승인이 필요해요")?"이 작업을 허용할까요?":title;
        var headline=new TextBlock{Text=heading,Foreground=ink,FontWeight=FontWeights.SemiBold,FontSize=15,LineHeight=23,TextWrapping=TextWrapping.Wrap,VerticalAlignment=VerticalAlignment.Center};
        head.Children.Add(headline);root.Children.Add(head);

        // 질문 본문(선택지 줄은 아래 버튼으로 따로 보여 주므로 뺌)
        var body=String.Join("\n",question.Replace("\r\n","\n").Split('\n').Where(l=>!options.Any(o=>l.Trim().EndsWith(o)&&System.Text.RegularExpressions.Regex.IsMatch(l.Trim(),@"^(\d+[.)]|[-•])\s*")))).Trim();
        // Put the decision before the explanation. Keep the original prompt available verbatim.
        bool free=questionMode&&!choiceOnly&&options.Count==0&&!body.Contains("```");
        string context="";
        var numbered=System.Text.RegularExpressions.Regex.Match(body,@"(?im)^\s*Q\s*1[.:)．]\s*");
        bool calendar=free&&System.Text.RegularExpressions.Regex.IsMatch(body,@"캘린더|달력")&&
            System.Text.RegularExpressions.Regex.IsMatch(body,@"일정|계획")&&
            System.Text.RegularExpressions.Regex.IsMatch(body,@"없(?:습니다|어요)|등록.{0,12}않|찾지 못|확인되지 않")&&
            System.Text.RegularExpressions.Regex.IsMatch(body,@"(?:어디(?:에|서)|어느\s*(?:곳|파일|폴더|문서|캘린더)|어떤\s*(?:파일|자료|문서|출처)|파일|자료|출처|기록된\s*곳|폴더|문서|위치)[^.!?\n]{0,80}(?:[?？]|알려\s*주세요)")&&
            !System.Text.RegularExpressions.Regex.IsMatch(body,@"승인|허용|로그인|인증|삭제|취소|수정할까요|결제|비밀번호|보내도|발송할까요");
        if(calendar){
            context=body;
            headline.Text="일정에 없는 정보는 어떻게 할까요?";
            body="추가 자료가 없다면 확인된 일정만 사용하세요. 빠진 내용은 추측하지 않고 미확인으로 표시합니다.";
        }else if(free&&numbered.Success){
            context=body.Substring(0,numbered.Index).Trim();
            body=System.Text.RegularExpressions.Regex.Replace(body.Substring(numbered.Index),@"(?im)^[ \t]*Q\s*(\d+)[.:)．][ \t]*","$1. ").Trim();
            headline.Text="아래 질문에 한 번에 답해 주세요";
        }else if(!approve&&body.Length>0){
            string first=body.Split('\n')[0].Trim();
            bool generic=new[]{"","질문","선택해 주세요","답이 필요해요","진행 여부를 선택해 주세요","확인 필요","사용자 확인"}.Contains(heading.Trim());
            if(first.Length>0&&first.Length<=100&&!first.Contains("```")&&(generic||first==heading)){
                headline.Text=first;body=body.Substring(body.IndexOf(first,StringComparison.Ordinal)+first.Length).Trim();
            }
        }
        System.Windows.Automation.AutomationProperties.SetName(card,headline.Text);
        // ```코드``` 부분(직접 실행할 PowerShell 등)은 고정폭 글꼴의 선택 가능한 칸과 [코드 복사] 버튼으로 보여 줍니다.
        var bodyPanel=new StackPanel{Margin=new Thickness(8,0,8,4)};
        int at=0;
        foreach(System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(body,"```[\\w-]*\\n([\\s\\S]*?)```")){
            string before=body.Substring(at,m.Index-at).Trim();
            if(before.Length>0)bodyPanel.Children.Add(new TextBlock{Text=before,TextWrapping=TextWrapping.Wrap,FontWeight=FontWeights.Medium,FontSize=14,Margin=new Thickness(2,0,0,6)});
            string code=m.Groups[1].Value.TrimEnd();
            var codeBox=new TextBox{Text=code,IsReadOnly=true,FontFamily=new FontFamily("Consolas, D2Coding, Malgun Gothic"),FontSize=12.5,MaxHeight=220,
                VerticalScrollBarVisibility=ScrollBarVisibility.Auto,HorizontalScrollBarVisibility=ScrollBarVisibility.Auto,TextWrapping=TextWrapping.NoWrap,
                Background=new SolidColorBrush(Color.FromRgb(0xF6,0xF8,0xFA)),BorderBrush=line,Padding=new Thickness(6),Margin=new Thickness(2,0,0,4)};
            var copy=new Button{Content="코드 복사",HorizontalAlignment=HorizontalAlignment.Left,Padding=new Thickness(10,3,10,3),Margin=new Thickness(2,0,0,8)};
            CardButton(copy);
            copy.Click+=(s,e)=>{try{Clipboard.SetText(code);copy.Content="복사했어요 ✓";}catch{copy.Content="복사 실패 — 칸을 눌러 Ctrl+A, Ctrl+C";}};
            bodyPanel.Children.Add(codeBox);bodyPanel.Children.Add(copy);
            at=m.Index+m.Length;
        }
        string rest=body.Substring(at).Trim();
        var parts=rest.Split('\n');
        if(approve&&at==0&&parts.Length==3&&parts[0].StartsWith("할 작업: ")&&parts[1].StartsWith("대상: ")&&parts[2].StartsWith("승인하면: ")){
            var work=parts[0].Substring("할 작업: ".Length);
            if(title=="작업 승인"||title=="승인"){
                headline.Text=work.EndsWith("합니다.")?work.Substring(0,work.Length-4)+"할까요?":work;
            }else bodyPanel.Children.Add(new TextBlock{Text=work,FontSize=14,LineHeight=22,TextWrapping=TextWrapping.Wrap,Foreground=ink});
            bodyPanel.Children.Add(new TextBlock{Text=parts[2].Substring("승인하면: ".Length).Replace("선택한 메일들에서 휴지통 표시가 제거되고 받은편지함에 다시 나타납니다.","선택한 메일이 휴지통에서 받은편지함으로 이동합니다."),FontSize=13,LineHeight=21,TextWrapping=TextWrapping.Wrap,Foreground=muted});
            var mail=System.Text.RegularExpressions.Regex.Match(work,@"^Gmail 휴지통에 있는 메일 ([0-9,]+)통을 받은편지함으로 복구합니다\.$");
            if(mail.Success&&parts[1]=="대상: Gmail 휴지통의 메일 "+mail.Groups[1].Value+"통"&&headline.Text.StartsWith("Gmail 휴지통")){
                headline.Text="Gmail 휴지통에서 메일 "+mail.Groups[1].Value+"통을 복구할까요?";
            }else bodyPanel.Children.Add(new TextBlock{Text=parts[1],FontSize=12,LineHeight=19,TextWrapping=TextWrapping.Wrap,Foreground=muted,Margin=new Thickness(0,3,0,0)});
        }else if(rest.Length>0)bodyPanel.Children.Add(new TextBlock{Text=rest,TextWrapping=TextWrapping.Wrap,Foreground=ink,FontSize=14,LineHeight=22,Margin=new Thickness(0,0,0,4)});
        // 긴 안내도 카드가 화면을 덮지 않게 스크롤합니다.
        if(bodyPanel.Children.Count>0)root.Children.Add(new ScrollViewer{Content=bodyPanel,MaxHeight=options.Count>0?150:230,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled});

        if(context.Length>0){
            var detail=new Expander{Template=(ControlTemplate)window.FindResource("ActivityTemplate"),Header=calendar?"원래 질문 보기":"배경 설명 보기",FontSize=12,Foreground=muted,Margin=new Thickness(8,1,8,5)};
            detail.Content=new TextBox{Text=context,IsReadOnly=true,TextWrapping=TextWrapping.Wrap,FontSize=13,Padding=new Thickness(8),Background=ReviewInk("#F5F7FA"),BorderThickness=new Thickness(0),MaxHeight=116,VerticalScrollBarVisibility = ScrollBarVisibility.Auto};
            root.Children.Add(detail);
        }
        if(courseLogin){
            var login=new Button{Content="아이디·비밀번호 입력하기",ToolTip="https://www.kmooc.kr/login",HorizontalAlignment=HorizontalAlignment.Left,Padding=new Thickness(14,8,14,8),Margin=new Thickness(8,3,0,8),Background=Brushes.Black,Foreground=Brushes.White,Cursor=Cursors.Hand};
            CardButton(login);
            bool opened=false;
            Action launch=()=>{
                opened=OpenPersonalChrome(new Uri("https://www.kmooc.kr/login"));
                if(opened)login.Content="로그인 창 다시 열기";
            };
            login.Click+=(s,e)=>launch();
            // Never send credentials through the chat inbox. Only open the official form for the visible request.
            if(inline==null)login.Loaded+=(s,e)=>{
                if(!opened&&login.IsVisible&&pendingAsk==askId&&window.IsActive&&panel.Children.Contains(card))launch();
            };
            root.Children.Add(login);
        }
        else if(inline==null&&q.ContainsKey("showBrowser") && Equals(q["showBrowser"],true) && showBrowser!=null){
            var open=new Button{Content="로그인 창 열기",HorizontalAlignment=HorizontalAlignment.Left,Padding=new Thickness(12,5,12,5),Margin=new Thickness(0,0,0,5)};
            CardButton(open,true);open.Click+=(s,e)=>showBrowser();root.Children.Add(open);
        }
        if(options.Count>0)root.Children.Add(new Border{Height=1,Background=new SolidColorBrush(Color.FromRgb(237,237,237)),Margin=new Thickness(8,6,8,5)});
        int selected=-1;
        var choices=new StackPanel();
        var buttons=new List<Button>();
        var highlights=new List<Action>();
        Action updateField=()=>{};
        var box=CreateAnswerField(secret);
        Func<string> answerText=()=>secret?((PasswordBox)box).Password:((TextBox)box).Text.Trim();
        Action<int> choose=index=>{
            if(!questionMode){string picked=options[index];answerCard(askId,picked,approve&&picked.StartsWith("거부")?"거부":picked);return;}
            if(!choiceOnly&&answerText().Length>0)((TextBox)box).Clear();
            selected=index;foreach(var paint in highlights)paint();updateField();
        };
        for(int i=0;i<options.Count;i++){
            string option=options[i];int n=i+1;
            var row=new DockPanel();
            var number=new TextBlock{Text=n+".",Foreground=muted,VerticalAlignment=VerticalAlignment.Center,FontSize=13,Width=23};
            DockPanel.SetDock(number,Dock.Left);row.Children.Add(number);
            var arrow=new TextBlock{Text=questionMode?"○":"↵",FontFamily=new FontFamily("Segoe UI Symbol"),FontSize=15,Foreground=muted,VerticalAlignment=VerticalAlignment.Center,Visibility=Visibility.Hidden};
            DockPanel.SetDock(arrow,Dock.Right);row.Children.Add(arrow);
            string label=courseLogin&&option=="완료했어요"?"로그인 완료":option;
            if(approve){
                if(option=="승인")label="이번만 허용";
                if(option=="거부")label="허용하지 않기";
                if(option=="이번 작업 동안 gmail.batch_modify_email 모두 승인")label="이번 작업 동안 Gmail 메일 일괄 변경 모두 허용";
            }
            var caption=new TextBlock{Text=label,Foreground=ink,FontSize=14,LineHeight=21,VerticalAlignment=VerticalAlignment.Center,TextWrapping=TextWrapping.Wrap};
            row.Children.Add(caption);
            var b=new Button{Content=row,HorizontalContentAlignment=HorizontalAlignment.Stretch,Padding=new Thickness(9,7,10,7),MinHeight=36,ToolTip=option};
            CardButton(b);
            System.Windows.Automation.AutomationProperties.SetName(b,n+". "+label);
            Action highlight=delegate{
                bool hot=b.IsMouseOver||b.IsKeyboardFocusWithin;
                bool active=selected==n-1;
                if(questionMode){
                    arrow.Text=active?"✓":"○";
                    arrow.Foreground=active?ink:Brushes.DarkGray;
                    caption.FontWeight=active?FontWeights.SemiBold:FontWeights.Normal;
                    System.Windows.Automation.AutomationProperties.SetItemStatus(b,active?"선택됨":"선택 안 됨");
                }
                arrow.Visibility=questionMode||hot?Visibility.Visible:Visibility.Hidden;
                b.Background=hot||active?new SolidColorBrush(Color.FromRgb(243,243,243)):Brushes.White;
            };
            b.MouseEnter+=(s,e)=>highlight();b.MouseLeave+=(s,e)=>highlight();
            b.IsKeyboardFocusWithinChanged+=(s,e)=>highlight();
            b.Click+=(s,e)=>choose(n-1);
            buttons.Add(b);highlights.Add(highlight);highlight();
            choices.Children.Add(b);
        }
        if(options.Count>0)root.Children.Add(new ScrollViewer{Content=choices,MaxHeight=210,Focusable=false,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled});
        var bottom=new DockPanel{Margin=new Thickness(6,8,6,2),LastChildFill=!choiceOnly};
        var send=new Button{Content=SendGlyph(false,Brushes.White),Style=(Style)window.FindResource("RoundSend"),Width=30,Height=30,IsEnabled=false,Cursor=Cursors.Hand,ToolTip="답변 보내기",Margin=new Thickness(8,0,0,0)};
        System.Windows.Automation.AutomationProperties.SetName(send,"답변 보내기");
        DockPanel.SetDock(send,Dock.Right);bottom.Children.Add(send);
        if(inline==null){pendingAskAcceptsText=!approve&&!secret&&!choiceOnly;pendingAskSecret=secret;}
        string placeholder=calendar?"다른 자료가 있다면 파일명이나 위치를 입력하세요":secret?"비밀번호 입력":approve?"대신 진행할 내용을 입력하세요":options.Count>0?"또는 직접 답변하기":"답변을 입력하세요";
        var hint=new TextBlock{Text=placeholder,FontSize=13,Foreground=muted,IsHitTestVisible=false,Margin=new Thickness(3,0,0,0),VerticalAlignment=VerticalAlignment.Center,TextTrimming=TextTrimming.CharacterEllipsis};
        box.FontSize=14;box.Background=Brushes.Transparent;box.BorderThickness=new Thickness(0);
        System.Windows.Automation.AutomationProperties.SetName(box,placeholder);
        var field=new Grid();field.Children.Add(box);field.Children.Add(hint);
        var entry=new Border{Child=field,CornerRadius=new CornerRadius(16),Padding=new Thickness(9,1,9,1),BorderThickness=new Thickness(1),BorderBrush=line,MinHeight=34,Background=Brushes.White};
        entry.IsKeyboardFocusWithinChanged+=(s,e)=>entry.BorderBrush=entry.IsKeyboardFocusWithin?Brushes.DarkGray:line;
        if(!choiceOnly)bottom.Children.Add(entry);
        else{
            var summary=new TextBlock{FontSize=13,Foreground=muted,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(4,0,0,0)};
            DockPanel.SetDock(summary,Dock.Left);bottom.Children.Add(summary);
            summary.Text="답변을 선택하세요";
            send.IsEnabledChanged+=(s,e)=>summary.Text=send.IsEnabled?"선택한 답변 보내기":"답변을 선택하세요";
        }
        updateField=()=>{
            bool typed=answerText().Length>0;
            if(typed&&selected>=0){selected=-1;foreach(var paint in highlights)paint();}
            hint.Visibility=typed?Visibility.Collapsed:Visibility.Visible;
            send.IsEnabled=typed||selected>=0;
        };
        if(secret)((PasswordBox)box).PasswordChanged+=(s,e)=>updateField();else ((TextBox)box).TextChanged+=(s,e)=>updateField();
        // 비밀번호를 묻는 카드(secret=true)의 답은 작업 기록에 글자 그대로 남기지 않습니다.
        Action submit=()=>{
            if(selected>=0){string picked=options[selected];answerCard(askId,picked,picked);return;}
            string t=answerText();if(t.Length==0||choiceOnly)return;
            answerCard(askId,approve?"거부: "+t:t,secret?"비밀번호 입력함":approve?"거부 · "+t:t);
            if(secret)((PasswordBox)box).Clear();
        };
        send.Click+=(s,e)=>submit();
        box.KeyDown+=(s,e)=>{if(e.Key==Key.Enter){e.Handled=true;if(!e.IsRepeat)submit();}};
        if(calendar){
            var choicesBar=new WrapPanel{Margin=new Thickness(8,2,0,0)};
            choicesBar.Children.Add(DecisionButton("확인된 일정만 사용",()=>{
                answerCard(askId,"현재 확인된 일정만 사용하고 빠진 정보는 추측하지 말고 미확인으로 표시해 주세요. 추가 검색이나 일정 변경, 발송을 새로 승인하는 것은 아닙니다.","확인된 일정만 사용");
            },true));
            var specify=DecisionButton("자료 위치 알려주기",()=>{bottom.Visibility=Visibility.Visible;box.Focus();});
            choicesBar.Children.Add(specify);
            bottom.Visibility=Visibility.Collapsed;
            root.Children.Add(choicesBar);
        }
        if(!choiceOnly||(questionMode&&options.Count>0)){
            if(approve){
                var revise=new Button{Content="거부하고 다른 방법 제안하기",Foreground=muted,FontSize=13,HorizontalAlignment=HorizontalAlignment.Left,Padding=new Thickness(9,6,9,6)};
                CardButton(revise);
                bottom.Visibility=Visibility.Collapsed;
                revise.Click+=(s,e)=>{
                    bool open=bottom.Visibility!=Visibility.Visible;
                    bottom.Visibility=open?Visibility.Visible:Visibility.Collapsed;
                    revise.Content=open?"다른 방법 제안 접기":"거부하고 다른 방법 제안하기";
                    if(open){Appear(bottom);box.Focus();}
                };
                root.Children.Add(revise);
            }
            root.Children.Add(bottom);
        }

        // 숫자키 1~4로 바로 고르기(입력칸이 비어 있을 때)
        card.PreviewKeyDown+=(s,e)=>{
            if(box.IsKeyboardFocusWithin||e.IsRepeat||Keyboard.Modifiers!=ModifierKeys.None)return;
            int k=e.Key>=Key.D1&&e.Key<=Key.D9?e.Key-Key.D1:e.Key>=Key.NumPad1&&e.Key<=Key.NumPad9?e.Key-Key.NumPad1:-1;
            if(k>=0&&k<options.Count){e.Handled=true;if(questionMode)buttons[k].Focus();choose(k);return;}
            if(!questionMode||buttons.Count==0)return;
            if(e.Key==Key.Down||e.Key==Key.Up){
                int start=buttons.FindIndex(x=>x.IsKeyboardFocusWithin);
                int next=start<0?0:(start+(e.Key==Key.Down?1:buttons.Count-1))%buttons.Count;
                buttons[next].Focus();buttons[next].BringIntoView();choose(next);e.Handled=true;
            }else if(e.Key==Key.Enter&&selected>=0&&buttons[selected].IsKeyboardFocusWithin){e.Handled=true;submit();}
        };

        panel.Children.Add(card);panel.Visibility=Visibility.Visible;SyncAskLayout();Appear(card);
        if(!approve&&kind!="login"&&!calendar){
            Control focus=buttons.Count>0?(Control)buttons[0]:box;
            focus.Dispatcher.BeginInvoke(new Action(()=>{
                if(window.IsActive&&focus.IsVisible&&panel.Children.Contains(card))focus.Focus();
            }),System.Windows.Threading.DispatcherPriority.Input);
        }
        if(inline!=null)return;
        if(localApproval==null){liveAction=title;RefreshLiveHeader();}
        if(askNotice!=null){askNotice.Close();askNotice=null;}
        if(kind=="login" && window.IsLoaded && !window.IsActive){
            var notice=new Window{Title=title,Width=320,SizeToContent=SizeToContent.Height,WindowStyle=WindowStyle.None,ResizeMode=ResizeMode.NoResize,ShowActivated=false,ShowInTaskbar=false,Topmost=true};
            var link=new Button{Content="PPADA 에이전트 · "+title+"  →",Padding=new Thickness(14,10,14,10)};
            link.Click+=(s,e)=>{if(window.WindowState==WindowState.Minimized)window.WindowState=WindowState.Normal;window.Activate();notice.Close();askNotice=null;};
            notice.Content=link;var area=SystemParameters.WorkArea;notice.Left=area.Right-332;notice.Top=area.Bottom-62;askNotice=notice;notice.Show();
        }
        if(localApproval==null)FollowMessage(false);
    }

    static Control CreateAnswerField(bool secret){
        if(secret)return new PasswordBox{VerticalContentAlignment=VerticalAlignment.Center,Padding=new Thickness(2,4,2,4)};
        return new TextBox{VerticalContentAlignment=VerticalAlignment.Center,Padding=new Thickness(2,4,2,4),AcceptsReturn=false};
    }

    void AnswerAsk(string askId,string answer,string shown){
        if(pendingAsk!=askId)return;
        if(answer=="Google 로그인 열기"&&!OpenPersonalChrome(new Uri("https://accounts.google.com/")))return;
        if(localApproval!=null && askId==localApprovalId){
            var result=localApproval;localApproval=null;HideAsk(askId);result.TrySetResult(answer=="승인");return;
        }
        try{
            string f=InboxPath();System.IO.Directory.CreateDirectory(System.IO.Path.GetDirectoryName(f));
            System.IO.File.AppendAllText(f,json.Serialize(new{askId,answer,at=DateTime.Now.ToString("s")})+"\n",new System.Text.UTF8Encoding(false));
            if(activeLines!=null)LogLine(activeLines,shown);
            HideAsk(askId);status.Text="";
        }catch(Exception x){status.Text="답을 보내지 못했습니다: "+x.Message;}
    }

    void HideAsk(string askId){
        if(askId!=null&&askId!=pendingAsk)return;
        if(askNotice!=null){askNotice.Close();askNotice=null;}
        var previous=localApproval;localApproval=null;pendingAsk="";pendingAskAcceptsText=false;pendingAskSecret=false;RefreshLiveHeader();
        var panel=Find<StackPanel>("AskPanel");if(panel==null)return;
        panel.Children.Clear();panel.Visibility=Visibility.Collapsed;SyncAskLayout();if(previous!=null)previous.TrySetResult(false);
    }
}
