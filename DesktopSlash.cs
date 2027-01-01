using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using Map=System.Collections.Generic.Dictionary<string,object>;

// 슬래시 명령: 입력창의 첫 글자가 "/"이면 입력창 위에 명령과 로컬 스킬 목록을 띄웁니다.
// ↑↓ 이동, Enter·Tab 실행, Esc 닫기. "/" 뒤에 글자를 치면 이름과 설명으로 걸러 냅니다(띄어쓰기와 별칭 허용).
partial class DesktopChat {
    static readonly Dictionary<string,string> CommandNames=new Dictionary<string,string>{
        {"중지","멈춰|그만해|작업 중단|작업 취소|스톱|stop"},
        {"계획 모드","계획|플랜 모드|계획 모드 전환|계획 전환|plan"},
        {"메모리","기억|장기 기억|기억 설정|메모리 설정|메모리 관리|개인 맞춤 설정|개인화|memory"},
        {"모델","모델 선택|모델 변경|두뇌 선택|성능 단계|모델 바꿔|model"},
        {"목표","목표 설정|목표 지정|골 모드|goal"},
        {"보관","채팅 보관|대화 보관|아카이브|보관함에 넣어|archive"},
        {"사이드","사이드 채팅|대화 분기|채팅 복제|대화 복제|포크|fork"},
        {"상태","진행 상태|작업 현황|현재 상태|작업 상태|진행 상황|status"},
        {"새 채팅","새 대화|새로운 대화|새 채팅방|새 대화방|새 채팅 시작|새 대화 시작|new"},
        {"사용가이드","도움말|사용법|가이드|사용 안내|기능 소개|매뉴얼|help"},
        {"튜토리얼","초기 안내|처음 설정|시작 안내|첫 설정|tutorial"},
        {"예약","예약 작업|자동화|예약 관리|자동화 설정|예약 설정|schedule"},
        {"검색","채팅 검색|대화 검색|채팅 찾기|대화 내역 찾아|대화 찾아|채팅 내역 찾아|대화 기록 검색|채팅 찾아|search"},
        {"스킬 목록","기술 목록|스킬|스킬 관리|설치된 스킬|skills"},
        {"설정","환경 설정|설정 창|환경설정창|일반|일반 설정|옵션|세팅|셋팅|settings"},
        {"알림","알림 설정|통지 설정|푸시 설정|알림 관리"},
        {"가져오기","데이터 가져오기|불러오기 설정|임포트"},
        {"프로필","내 프로필|사용자 프로필|프로필 설정"},
        {"모양","테마|디자인 설정|화면 설정|글꼴 설정|외관"},
        {"계정","계정 관리|계정 설정|내 계정"},
        {"보관된 채팅","보관함|보관 목록|채팅 보관함|아카이브 목록|보관한 대화"},
        {"음성 입력","음성 스타일|음성 설정|목소리 설정|마이크 설정"},
        {"저장 공간","디스크 사용량|용량 관리|저장소 설정"},
        {"모델 및 연결","모델 설정|연결 설정|두뇌 설정|AI 연결"},
        {"플러그인","플러그인 설정|플러그인 관리|연결 서비스|확장 기능|연동 관리|plugins"},
        {"컴퓨터 사용","컴퓨터 제어|PC 제어|앱 권한|프로그램 권한"},
        {"브라우저","브라우저 설정|웹 설정|웹 권한|인터넷 설정"},
        {"데이터 관리","데이터 설정|데이터 제어|기록 관리"},
        {"작은 창","작은 창 설정|미니 창 설정|소형 창 설정"},
        {"키보드 단축키","단축키|바로 가기 키|핫키|키 설정"},
        {"에이전트","에이전트 관리|에이전트 설정|에이전트 목록"},
        {"로컬 작업 기록","자가 수정|오류 수정 현황|자동 복구|자가 복구|복구 현황"},
        {"작업공간","작업 폴더|작업 디렉터리|워크스페이스|workspace"},
        {"프로젝트","프로젝트 목록|프로젝트 관리|프로젝트 선택"},
        {"승인 방식","권한 설정|승인 설정|권한 메뉴|실행 권한"},
        {"작업 결과","변경 파일|수정된 파일|결과 파일|변경 내역"},
        {"파일 변경 기록","복구 기록|복구 폴더|변경 이력"},
        {"작업 도구","도구 창|작업 패널|도구 패널"},
        {"창 크기 전환","미니 모드 전환|작은 창 전환|창 모드 변경"},
        {"채팅 삭제","대화 삭제|채팅 지워|대화 지워|이 대화 지워|이 채팅 지워|이 채팅 삭제|현재 대화 삭제|채팅 제거|대화 제거|채팅 영구 삭제"},
        {"채팅 이름 변경","제목 변경|채팅 제목 변경|대화 제목 변경|채팅 이름 바꿔|대화 제목 바꿔|채팅 제목 바꿔"},
        {"채팅 고정","대화 고정|채팅 핀|상단 고정|핀 고정"},
        {"고정 해제","채팅 고정 해제|대화 고정 해제|핀 해제"},
        {"읽음으로 표시","읽음 처리|채팅 읽음|읽음 표시"},
        {"읽지 않음으로 표시","안 읽음|미확인 표시|읽지 않음"},
        {"보관 해제","채팅 보관 해제|대화 보관 해제|아카이브 해제"},
        {"이 대화에서 찾기","대화 내 검색|본문 검색|현재 채팅 검색|이 채팅에서 찾기"},
        {"대화 복사","채팅 복사|대화 전체 복사|채팅 내용 복사|대화 내용 복사"},
        {"이름 복사","대화 제목 복사|채팅 이름 복사|제목 복사"},
        {"대화 내보내기","채팅 내보내기|채팅 내보내|채팅 파일로 저장|대화 내보내|대화 저장"},
        {"새 창에서 열기","별도 창|분리 창|채팅 새 창으로 열어"},
        {"섹션 지정","섹션 설정|채팅 분류|섹션 변경"},
        {"섹션 해제","섹션에서 빼기|분류 해제"}
    };
    static string CompactKorean(string text){
        return System.Text.RegularExpressions.Regex.Replace((text??"").Normalize(System.Text.NormalizationForm.FormKC),@"\s+","").ToLowerInvariant();
    }
    static readonly Dictionary<string,string> ExactCommands=CreateCommandIndex();
    static Dictionary<string,string> CreateCommandIndex(){
        var result=new Dictionary<string,string>();
        foreach(var pair in CommandNames)foreach(var word in (pair.Key+"|"+pair.Value).Split('|')){
            var key=CompactKorean(word);
            if(result.ContainsKey(key)&&result[key]!=pair.Key)result[key]=null;
            else result[key]=pair.Key;
        }
        return result;
    }
    static string KoreanCommand(string text){
        if(String.IsNullOrWhiteSpace(text)||text.Length>80||text.IndexOfAny(new[]{'\n','\r'})>=0)return null;
        var key=CompactKorean(text).TrimEnd('.','!');
        string name;
        if(ExactCommands.TryGetValue(key,out name))return name;
        key=System.Text.RegularExpressions.Regex.Replace(key,@"^(?:현재|지금|이)(?=채팅|대화)","");
        key=System.Text.RegularExpressions.Regex.Replace(key,@"(채팅|대화|제목|이름|내용|기록|내역)(?:을|를|의)(?:좀)?(?=삭제|지워|제거|보관|복사|변경|찾아|검색|제목|이름|내용|바꿔|고정|내보내)","$1");
        key=key.Replace("좀시작해","시작해");
        var core=System.Text.RegularExpressions.Regex.Replace(key,@"(?:을|를|으로|로)?(?:좀)?(?:열어|띄워|보여|켜|시작해|해)?(?:주세요|줘요?|줄래요?|주실래요?|주시겠어요|하세요)?\??$","");
        if(core.Length==0)return null;
        if(!ExactCommands.TryGetValue(core,out name)){
            core=System.Text.RegularExpressions.Regex.Replace(key,@"(?:좀)?(?:주세요|줘요?|줄래요?|주실래요?)\??$","");
            if(!ExactCommands.TryGetValue(core,out name))return null;
        }
        return name;
    }
    static int CommandRank(string name,string hint,string filter,string exact){
        if(filter.Length==0)return 0;
        if(name==exact)return 0;
        if(CompactKorean(name)==filter)return 1;
        string other;
        if(!CommandNames.TryGetValue(name,out other))other="";
        int rank=99;
        foreach(var a in (name+"|"+other).Split('|')){
            string k=CompactKorean(a);
            if(k.StartsWith(filter,StringComparison.Ordinal))return 2;
            if(k.Contains(filter))rank=3;
        }
        return rank==99&&CompactKorean(hint).Contains(filter)?4:rank;
    }
    void InvokeChatCommand(string label){
        var data=history.FirstOrDefault(x=>(string)x["id"]==id);
        if(data==null||RunningChat(id)){status.Text="작업이 끝난 기존 채팅에서 사용하세요.";return;}
        var items=RowMenu(data).Items.OfType<MenuItem>();
        var option=items.Concat(items.SelectMany(x=>x.Items.OfType<MenuItem>())).FirstOrDefault(x=>Equals(x.Header,label));
        if(option==null||!option.IsEnabled){status.Text="현재 채팅에서는 사용할 수 없습니다.";return;}
        option.RaiseEvent(new RoutedEventArgs(MenuItem.ClickEvent));
    }
    bool TryLocalCommand(string text){
        if(text.StartsWith("/")||text.StartsWith("@")||planning||targetHandle!=0||!String.IsNullOrEmpty(pendingAsk))return false;
        var command=KoreanCommand(text);
        if(command==null)return false;
        string key=CompactKorean(text);
        // A bare noun may be a conversation topic. Never infer an operation from a fragment.
        if(!System.Text.RegularExpressions.Regex.IsMatch(key,@"(?:열어|띄워|보여|시작해|바꿔|찾아|지워|해)(?:줘요?|주세요|줄래요?|주실래요?|주시겠어요)?[?!.]*$"))return false;
        if(new[]{"목표","예약","알림","검색","보관","채팅 삭제","새 채팅","계획 모드","사이드","메모리"}.Contains(command)
           && !System.Text.RegularExpressions.Regex.IsMatch(key,@"채팅|대화|설정|계획모드|자동화|보관함|메모리관리|사이드채팅|예약관리|장기기억"))return false;
        if(command=="채팅 삭제"&&!System.Text.RegularExpressions.Regex.IsMatch(key,@"(?:삭제해|지워|제거해)(?:줘요?|주세요|줄래요?)?[!.]*$"))return false;
        var chosen=SlashCommands().FirstOrDefault(x=>x.Name==command);
        if(chosen==null)return false;
        slashShown.Clear();slashShown.Add(chosen);RunSlash(0);return true;
    }
    sealed class SlashItem {
        public string Name,Hint;
        public Func<Task> Run;
        public bool WhileBusy;
    }
    Border slashCard;
    StackPanel slashRows;
    List<SlashItem> slashAll;
    readonly List<SlashItem> slashShown=new List<SlashItem>();
    int slashIndex;
    bool slashDismissed;

    bool SlashOpen{get{return slashCard!=null && slashCard.Visibility==Visibility.Visible;}}

    List<SlashItem> SlashCommands(){
        var list=new List<SlashItem>();
        Action<string,string,Func<Task>,bool> add=(n,h,r,w)=>list.Add(new SlashItem{Name=n,Hint=h,Run=r,WhileBusy=w});
        if(busy)add("중지","진행 중인 작업을 멈춥니다",Do(Stop),true);
        add("계획 모드",planning?"계획 모드 끄기":"계획 모드 켜기 · 도구 실행 없이 답합니다",Do(()=>{
            planning=!planning;attach.ToolTip=planning?"계획 모드 켜짐":"추가";
            status.Text=planning?"계획 모드 · 도구 실행 없이 답합니다.":"계획 모드를 껐습니다.";
        }),false);
        add("메모리","기억 설정과 기억 폴더 열기",Do(()=>ShowPreferences("개인 맞춤 설정")),true);
        add("모델","사용할 모델과 성능 단계 선택",Do(EffortPopup),false);
        add("목표","끝까지 진행할 목표를 정합니다",Do(()=>{input.Text="목표: ";input.CaretIndex=input.Text.Length;}),true);
        add("보관","현재 채팅을 보관합니다",async()=>{
            string chat=id;
            if(!history.Any(x=>(string)x["id"]==chat)){status.Text="보관할 대화가 아직 없습니다.";return;}
            await Modify(chat,"archived","true");New();status.Text="채팅을 보관했습니다.";
        },false);
        add("사이드","이 대화를 복사해 새 창에서 따로 이어갑니다",async()=>{
            string chat=id;
            if(!history.Any(x=>(string)x["id"]==chat)){status.Text="복사할 대화가 아직 없습니다.";return;}
            var clone=await Modify(chat,"fork");Separate((string)clone["id"]);status.Text="사이드 채팅을 새 창으로 열었습니다.";
        },false);
        add("상태","채팅 ID, 모델, 승인 방식, 대기 메시지를 표시합니다",Do(()=>{
            string approval=AccessModes.Name(permission);
            status.Text="채팅 "+id.Substring(0,8)+" · 모델 "+(String.IsNullOrEmpty(prefs.model)?"자동":prefs.model)+" · "+approval+" · 계획 모드 "+(planning?"켜짐":"꺼짐")+" · 대기 메시지 "+queue.Count+"개"+(busy?" · 작업 중":"");
        }),true);
        add("새 채팅","빈 채팅을 시작합니다",Do(New),false);
        // 튜토리얼(2026-12-08): 처음 쓰는 사람이 보는 첫 설정 안내를 새 채팅에서 다시 띄웁니다(호칭 입력칸·용도·승인 방식·모델 확인).
        add("사용가이드","기능별 사용법을 눌러서 펼쳐 보기",async()=>{input.Text="/사용가이드";await Send();},false);
        add("튜토리얼","처음 사용자 안내를 새 채팅에서 다시 해 봅니다",async()=>{New();await Task.Delay(150);input.Text="/첫설정";await Send();},false);
        add("예약","예약 작업과 자동화 설정 열기",Do(()=>ShowPreferences("자동화")),true);
        add("검색","채팅 검색",Do(ShowSearch),true);
        add("스킬 목록","설치된 스킬 보기",Do(()=>ShowPreferences("스킬")),true);
        add("설정","설정 열기",Do(()=>ShowPreferences("일반")),true);
        foreach(var page in new[]{"알림","가져오기","프로필","모양","계정","음성 입력","저장 공간","모델 및 연결","플러그인","컴퓨터 사용","브라우저","데이터 관리","작은 창","키보드 단축키","에이전트"}){
            var dest=page;
            add(dest,"설정 · "+dest,Do(()=>ShowPreferences(dest)),false);
        }
        add("보관된 채팅","보관함 열기",Do(()=>SetArchive(true)),false);
        add("로컬 작업 기록","오류와 수정 기록 보기",Do(()=>RailPage("로컬 작업 기록")),false);
        add("작업공간","작업 폴더 열기",Do(()=>Folder("작업공간")),false);
        add("프로젝트","프로젝트 메뉴",Do(ProjectMenu),false);
        add("승인 방식","실행 권한 메뉴",Do(AccessMenu),false);
        add("작업 결과","변경 파일 보기",Do(ShowEditedFiles),false);
        add("파일 변경 기록","복구 기록 열기",Do(()=>Folder("복구기록")),false);
        add("작업 도구","작업 패널 전환",Do(ToggleToolsPane),false);
        add("창 크기 전환","작은 창과 기본 창 사이 전환",Do(ToggleCompact),false);
        foreach(var name in new[]{"채팅 이름 변경","채팅 고정","고정 해제","읽음으로 표시","읽지 않음으로 표시","보관 해제","이 대화에서 찾기","대화 복사","이름 복사","대화 내보내기","새 창에서 열기","섹션 지정","섹션 해제","채팅 삭제"}){
            var label=name=="채팅 이름 변경"?"이름 변경":name=="채팅 고정"?"고정":name=="채팅 삭제"?"영구 삭제":name=="대화 내보내기"?"공유 · 파일로 내보내기":name;
            add(name,"현재 채팅 · "+label,Do(()=>InvokeChatCommand(label)),false);
        }
        try{
            string dir=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"스킬");
            if(Directory.Exists(dir))foreach(string folder in Directory.GetDirectories(dir).OrderBy(x=>x,StringComparer.OrdinalIgnoreCase)){
                string file=Path.Combine(folder,"SKILL.md");
                if(!File.Exists(file))continue;
                string skill=Path.GetFileName(folder),hint="스킬";
                foreach(string line in File.ReadLines(file).Take(8)){
                    if(line.StartsWith("description:",StringComparison.Ordinal)){hint="스킬 · "+line.Substring(12).Trim();break;}
                }
                add(skill,hint,Do(()=>{input.Text=skill+" 스킬로 ";input.CaretIndex=input.Text.Length;}),true);
            }
        }catch(IOException){}catch(UnauthorizedAccessException){}
        return list;
    }

    void BindSlash(){
        var ask=Find<StackPanel>("AskPanel");
        var host=ask==null?null:ask.Parent as System.Windows.Controls.Panel;
        if(host==null)return;
        slashRows=new StackPanel();
        var scroll=new ScrollViewer{Content=slashRows,MaxHeight=318,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,Focusable=false};
        slashCard=new Border{CornerRadius=new CornerRadius(16),BorderBrush=new SolidColorBrush(Color.FromRgb(0xE2,0xE5,0xE8)),BorderThickness=new Thickness(1),Background=Brushes.White,Padding=new Thickness(6),Margin=new Thickness(4,0,4,8),Visibility=Visibility.Collapsed,Child=scroll};
        
        TextElementFont(slashCard);
        host.Children.Insert(host.Children.IndexOf(ask),slashCard);
        input.TextChanged+=(s,e)=>RefreshSlash();
        input.LostKeyboardFocus+=(s,e)=>HideSlash();
        input.PreviewKeyDown+=(s,e)=>{
            if(!SlashOpen)return;
            if(e.Key==Key.Down){MoveSlash(1);e.Handled=true;}
            else if(e.Key==Key.Up){MoveSlash(-1);e.Handled=true;}
            else if(e.Key==Key.Escape){slashDismissed=true;HideSlash();e.Handled=true;}
            else if((e.Key==Key.Enter||e.Key==Key.Tab) && Keyboard.Modifiers==ModifierKeys.None && !composingText){
                e.Handled=true;
                if(!e.IsRepeat)RunSlash(slashIndex);
            }
        };
    }

    void HideSlash(){if(slashCard!=null)slashCard.Visibility=Visibility.Collapsed;}

    void RefreshSlash(){
        if(slashCard==null)return;
        string text=input.Text;
        if(text.Length==0||text[0]!='/'){slashDismissed=false;slashAll=null;HideSlash();return;}
        if(slashDismissed||text.IndexOfAny(new[]{'\n','\r','\t'})>=0||!String.IsNullOrEmpty(pendingAsk)){HideSlash();return;}
        string filter=CompactKorean(text.Substring(1));
        var exact=KoreanCommand(text.Substring(1));
        if(slashAll==null||filter.Length==0)slashAll=SlashCommands();
        slashShown.Clear();
        var matches=slashAll.Select(x=>new{Item=x,Rank=CommandRank(x.Name,x.Hint,filter,exact)})
            .Where(x=>x.Rank<99&&(x.Item.Name!="채팅 삭제"||x.Rank==0)).OrderBy(x=>x.Rank);
        slashShown.AddRange(matches.Select(x=>x.Item));
        slashRows.Children.Clear();
        if(slashShown.Count==0){HideSlash();return;}
        var ink=new SolidColorBrush(Color.FromRgb(0x28,0x2B,0x30));
        var soft=new SolidColorBrush(Color.FromRgb(0x8A,0x8F,0x94));
        for(int i=0;i<slashShown.Count;i++){
            var item=slashShown[i];int at=i;
            var line=new DockPanel();
            line.Children.Add(new TextBlock{Text=item.Name,FontSize=13.5,FontWeight=FontWeights.Medium,Foreground=ink,VerticalAlignment=VerticalAlignment.Center});
            line.Children.Add(new TextBlock{Text=item.Hint,FontSize=12.5,Foreground=soft,Margin=new Thickness(10,0,0,0),TextTrimming=TextTrimming.CharacterEllipsis,VerticalAlignment=VerticalAlignment.Center});
            var row=new Button{Content=line,Focusable=false,HorizontalContentAlignment=HorizontalAlignment.Stretch,Padding=new Thickness(10,7,10,7)};
            CardButton(row);
            if((busy||loading)&&!item.WhileBusy)row.Opacity=.45;
            row.Click+=(s,e)=>RunSlash(at);
            row.MouseMove+=(s,e)=>{if(slashIndex!=at){slashIndex=at;PaintSlash(false);}};
            slashRows.Children.Add(row);
        }
        slashIndex=0;
        slashCard.Visibility=Visibility.Visible;
        PaintSlash(true);
    }

    void PaintSlash(bool reveal){
        var chosen=new SolidColorBrush(Color.FromRgb(0xEE,0xF1,0xF4));
        for(int i=0;i<slashRows.Children.Count;i++){
            var row=slashRows.Children[i] as Button;
            if(row!=null)row.Background=i==slashIndex?(Brush)chosen:Brushes.White;
        }
        if(reveal&&slashIndex>=0&&slashIndex<slashRows.Children.Count)((FrameworkElement)slashRows.Children[slashIndex]).BringIntoView();
    }

    void MoveSlash(int step){
        int count=slashShown.Count;
        if(count==0)return;
        slashIndex=(slashIndex+step+count)%count;
        PaintSlash(true);
    }

    async void RunSlash(int index){
        if(index<0||index>=slashShown.Count)return;
        var item=slashShown[index];
        if((busy||loading)&&!item.WhileBusy){status.Text="작업이 끝난 뒤에 쓸 수 있는 명령입니다 · "+item.Name;return;}
        HideSlash();input.Clear();status.Text="";
        try{await item.Run();}catch(Exception x){status.Text=x.Message;}
        if(!input.IsKeyboardFocused&&window.IsActive&&Keyboard.FocusedElement==null)input.Focus();
    }
}
