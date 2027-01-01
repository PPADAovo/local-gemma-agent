using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows;

// 4단계: Esc로 중지 — 작업 중에 앱 창이 앞에 있을 때(또는 AI가 화면을 조작 중일 때) 진짜 키보드의 Esc를 두 번(3초 안) 누르면 멈춥니다.
// AI가 보내는 Esc(가짜 입력, LLKHF_INJECTED)는 무시해서, AI가 Esc를 눌러도 작업이 끊기지 않습니다.
partial class DesktopChat {
    delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", SetLastError=true)] static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);
    [DllImport("user32.dll", SetLastError=true)] static extern bool UnhookWindowsHookEx(IntPtr hhk);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string lpModuleName);
    [StructLayout(LayoutKind.Sequential)] struct KBDLLHOOKSTRUCT { public uint vkCode; public uint scanCode; public uint flags; public uint time; public IntPtr dwExtraInfo; }
    const int WH_KEYBOARD_LL=13, WM_KEYDOWN=0x0100, VK_ESCAPE=0x1B; const uint LLKHF_INJECTED=0x10;
    IntPtr escHook=IntPtr.Zero;
    LowLevelKeyboardProc escProc; // 가비지 컬렉션 방지용으로 붙잡아 둠
    bool voiceInputConfirmed;
    void BeginVoiceInput(Func<bool> confirm,Func<bool> focusComposer,Action start){
        if(!voiceInputConfirmed && !confirm())return;
        voiceInputConfirmed=true;
        if(!focusComposer())return;
        try{start();}catch(Exception e){status.Text="Windows 음성 입력을 열지 못했어요. "+e.Message;}
    }
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll",SetLastError=true)] static extern uint SendInput(uint count,InputEvent[] events,int size);
    [StructLayout(LayoutKind.Sequential)] struct KeyboardPacket {public ushort Key,Scan;public uint Flags,Time;public IntPtr Extra;}
    [StructLayout(LayoutKind.Sequential)] struct MousePacket {public int X,Y;public uint Data,Flags,Time;public IntPtr Extra;}
    [StructLayout(LayoutKind.Explicit)] struct InputPayload {
        [FieldOffset(0)] public MousePacket Mouse;
        [FieldOffset(0)] public KeyboardPacket Keyboard;
    }
    [StructLayout(LayoutKind.Sequential)] struct InputEvent {public uint Type;public InputPayload Payload;}
    static InputEvent VoiceKey(ushort key,bool up){
        return new InputEvent{Type=1,Payload=new InputPayload{Keyboard=new KeyboardPacket{Key=key,Flags=(up?2u:0u)|(key==0x5B?1u:0u)}}};
    }
    void OpenWindowsVoiceInput(){
        var events=new[]{VoiceKey(0x5B,false),VoiceKey(0x48,false),VoiceKey(0x48,true),VoiceKey(0x5B,true)};
        IntPtr owner=new System.Windows.Interop.WindowInteropHelper(window).Handle;
        if(owner==IntPtr.Zero || GetForegroundWindow()!=owner || !input.IsKeyboardFocused)return;
        if(System.Windows.Input.Keyboard.Modifiers!=System.Windows.Input.ModifierKeys.None){status.Text="보조 키를 놓고 음성 입력을 다시 눌러 주세요.";return;}
        if(SendInput((uint)events.Length,events,Marshal.SizeOf(typeof(InputEvent)))!=events.Length)
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    }
    Window controlNotice;          // 지금 화면에 떠 있는 '조작 중' 표시(없으면 null). Esc 비상 정지 판단에도 씁니다.
    Window controlNoticeWindow;    // 한 번 만들어 두고 다시 쓰는 표시 창(매번 새로 만들고 닫으면 미세하게 깜빡임)
    System.Windows.Controls.TextBlock controlNoticeLabel;
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd,int index);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr hwnd,int index,int value);
    // 2026-12-09: AI가 동작 하나하나마다 '조작 중' 표시를 켰다 껐다 해서 깜빡이던 문제 수정.
    //  - 한 번 뜨면 최소 ControlNoticeMinMs 동안은 보이게 합니다(사람이 읽을 수 있는 시간).
    //  - 동작이 끝나도 바로 끄지 않고 ControlNoticeGraceMs 동안 기다렸다가, 그 사이 다음 동작이 오면 그대로 이어서 보여 줍니다.
    //  - 조작하는 동안 마우스 커서를 검은색으로 바꾸고, 표시가 꺼질 때 원래 커서로 되돌립니다.
    const int ControlNoticeMinMs=2000, ControlNoticeGraceMs=1500;
    DateTime controlNoticeShownAt=DateTime.MinValue;
    System.Windows.Threading.DispatcherTimer controlNoticeHideTimer;
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr LoadCursorFromFile(string path);
    [DllImport("user32.dll")] static extern bool SetSystemCursor(IntPtr hcur,uint id);
    [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint action,uint param,IntPtr vparam,uint winini);
    [DllImport("user32.dll")] static extern IntPtr CreateIconIndirect(ref CursorIconInfo info);
    [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr handle);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr handle);
    [StructLayout(LayoutKind.Sequential)] struct CursorIconInfo {public bool fIcon;public int xHotspot,yHotspot;public IntPtr hbmMask,hbmColor;}
    static bool blackCursorOn, cursorExitHooked;
    // 바꿀 커서 종류: 기본 화살표, 손가락(링크), 작업 중(화살표+모래시계), I자(글자 입력)
    static readonly uint[] BlackCursorIds={32512,32649,32650,32513};
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    [DllImport("gdi32.dll")] static extern IntPtr CreateBitmap(int width,int height,uint planes,uint bitsPerPixel,byte[] bits);
    // 2026-12-13 사용자 요청("마우스 검정색으로 바꾸는거 좀더 세련된 마우스 디자인으로 바꿔"): Windows 기본 검정 커서 파일(arrow_rm.cur) 대신
    // 앱이 직접 그린 커서를 씁니다. 화면 배율에 맞는 크기(SM_CXCURSOR)로 그려 흐리지 않고, 부드러운 그림자·얇은 흰 테두리·짙은 회색 그라데이션 화살표에
    // 'AI가 조작 중'을 알리는 작은 파란 점을 붙였습니다. 설계는 32칸 기준이고 크기에 맞춰 늘립니다.
    static IntPtr DrawBlackArrow(){
        int size=Math.Max(32,GetSystemMetrics(13));
        using(var bmp=new System.Drawing.Bitmap(size,size,System.Drawing.Imaging.PixelFormat.Format32bppArgb))
        using(var g=System.Drawing.Graphics.FromImage(bmp)){
            g.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;g.PixelOffsetMode=System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;g.Clear(System.Drawing.Color.Transparent);
            float k=size/32f;g.ScaleTransform(k,k);
            var pts=new[]{new System.Drawing.PointF(3,2.5f),new System.Drawing.PointF(3,22.5f),new System.Drawing.PointF(8.3f,17.9f),new System.Drawing.PointF(11.8f,25.6f),new System.Drawing.PointF(15.2f,24.1f),new System.Drawing.PointF(11.8f,16.6f),new System.Drawing.PointF(18.8f,16.6f)};
            using(var path=new System.Drawing.Drawing2D.GraphicsPath()){
                path.AddPolygon(pts);
                using(var shadow=(System.Drawing.Drawing2D.GraphicsPath)path.Clone()){
                    using(var m=new System.Drawing.Drawing2D.Matrix()){m.Translate(0.6f,1.4f);shadow.Transform(m);}
                    for(int i=4;i>=1;i--)using(var p=new System.Drawing.Pen(System.Drawing.Color.FromArgb(14,0,0,0),i*1.3f){LineJoin=System.Drawing.Drawing2D.LineJoin.Round})g.DrawPath(p,shadow);
                    using(var b=new System.Drawing.SolidBrush(System.Drawing.Color.FromArgb(40,0,0,0)))g.FillPath(b,shadow);
                }
                using(var white=new System.Drawing.Pen(System.Drawing.Color.White,2.4f){LineJoin=System.Drawing.Drawing2D.LineJoin.Round})g.DrawPath(white,path);
                using(var fill=new System.Drawing.Drawing2D.LinearGradientBrush(new System.Drawing.PointF(3,2),new System.Drawing.PointF(15,26),System.Drawing.Color.FromArgb(255,46,49,56),System.Drawing.Color.FromArgb(255,12,13,16)))g.FillPath(fill,path);
            }
            using(var ring=new System.Drawing.SolidBrush(System.Drawing.Color.White))g.FillEllipse(ring,17.2f,20.2f,8.6f,8.6f);
            using(var dot=new System.Drawing.Drawing2D.LinearGradientBrush(new System.Drawing.PointF(18,21),new System.Drawing.PointF(25,28),System.Drawing.Color.FromArgb(255,96,150,255),System.Drawing.Color.FromArgb(255,37,99,235)))g.FillEllipse(dot,18.6f,21.6f,5.8f,5.8f);
            IntPtr color=bmp.GetHbitmap(System.Drawing.Color.FromArgb(0,0,0,0));
            // 비어 있는 흑백 마스크: 색 비트맵의 투명도(알파)대로 그려집니다.
            IntPtr mask=CreateBitmap(size,size,1,1,new byte[((size+15)/16)*2*size]);
            int hot=(int)Math.Round(3*k);
            var info=new CursorIconInfo{fIcon=false,xHotspot=hot,yHotspot=(int)Math.Round(2.5f*k),hbmMask=mask,hbmColor=color};
            IntPtr cur=CreateIconIndirect(ref info);DeleteObject(color);DeleteObject(mask);return cur;
        }
    }
    static void BlackCursor(){
        if(blackCursorOn)return;
        try{
            if(!cursorExitHooked){
                cursorExitHooked=true;
                AppDomain.CurrentDomain.ProcessExit+=(s,e)=>RestoreCursor();
                AppDomain.CurrentDomain.UnhandledException+=(s,e)=>RestoreCursor();
            }
            foreach(uint id in BlackCursorIds){
                // SetSystemCursor는 넘겨받은 커서를 써 버리므로 종류마다 새로 만듭니다.
                IntPtr h=DrawBlackArrow();
                // 하나라도 바뀌면 바로 '켜짐'으로 표시 — 중간에 실패해도 RestoreCursor가 꼭 되돌리게(제미나이 검토 반영)
                if(h!=IntPtr.Zero){if(SetSystemCursor(h,id))blackCursorOn=true;else DestroyIcon(h);}
            }
        }catch{}
    }
    // 사용자 원래 커서 설정을 다시 불러옵니다(SPI_SETCURSORS).
    // 앱 시작 때 한 번: 이전 실행이 강제 종료돼 검은 커서가 남아 있으면 원래대로 되돌립니다.
    static void RestoreCursorAtStart(){try{SystemParametersInfo(0x57,0,IntPtr.Zero,0);}catch{}}
    static void RestoreCursor(){
        if(!blackCursorOn)return;
        blackCursorOn=false;
        try{SystemParametersInfo(0x57,0,IntPtr.Zero,0);}catch{}
    }
    // ── 조작 표시(2026-12-09 개편) ─────────────────────────────────────────────
    // 에이전트가 보내는 신호: "@control computer"(진짜 마우스·키보드) / "@control window <창핸들>"(창 하나만 다룸) / "@control idle".
    //  - 컴퓨터 조작: 화면 전체 파란 테두리 + "컴퓨터를 조작 중" + 검은 커서
    //  - 창 조작: 그 창 둘레에만 테두리 + "이 창을 조작 중" (커서는 그대로) — 창이 움직이면 따라갑니다
    //  - 끌 때와 "컴퓨터→창"으로 내려갈 때는 유예 시간을 둬서 깜빡이지 않게 합니다(최소 2초 표시, 1.5초 유예).
    //  - 예약 작업(1분 점검으로 실행)도 똑같이 표시합니다(scheduledWorker).
    const int NoticeNone=0, NoticeWindow=1, NoticeComputer=2;
    int noticeMode, noticeWanted;          // 지금 보이는 표시 / 에이전트가 원하는 표시
    IntPtr noticeHandle, noticeWantedHandle;
    Process scheduledWorker;               // 지금 돌고 있는 예약 작업 프로세스(없으면 null)
    System.Windows.Threading.DispatcherTimer noticeFollowTimer;
    [StructLayout(LayoutKind.Sequential)] struct NoticeRect {public int Left,Top,Right,Bottom;}
    [DllImport("user32.dll",EntryPoint="GetWindowRect")] static extern bool NoticeGetWindowRect(IntPtr hwnd,out NoticeRect rect);
    [DllImport("dwmapi.dll",EntryPoint="DwmGetWindowAttribute")] static extern int NoticeDwmRect(IntPtr hwnd,int attribute,out NoticeRect rect,int size);
    [DllImport("user32.dll",EntryPoint="IsWindow")] static extern bool NoticeIsWindow(IntPtr hwnd);
    [DllImport("user32.dll",EntryPoint="IsIconic")] static extern bool NoticeIsIconic(IntPtr hwnd);
    [DllImport("user32.dll",EntryPoint="SetWindowPos")] static extern bool NoticeSetWindowPos(IntPtr hwnd,IntPtr after,int x,int y,int width,int height,uint flags);
    [DllImport("user32.dll",EntryPoint="SetWindowDisplayAffinity")] static extern bool NoticeDisplayAffinity(IntPtr hwnd,uint affinity);
    bool ControlAllowed(){return !stopping && (busy || scheduledWorker!=null);}
    // 에이전트 신호 한 줄을 처리합니다(DesktopMotion.ReadDiagnostics에서 부름). 처리했으면 true.
    bool HandleControlLine(string line){
        if(line=="@control idle"){HideControlNotice(false);return true;}
        if(line=="@control active"||line=="@control computer"){ShowControlNotice(NoticeComputer,IntPtr.Zero);return true;}
        if(line.StartsWith("@control window",StringComparison.Ordinal)){
            long h;long.TryParse(line.Substring(15).Trim(),out h);
            ShowControlNotice(NoticeWindow,new IntPtr(h));return true;
        }
        return false;
    }
    void ShowControlNotice(){ShowControlNotice(NoticeComputer,IntPtr.Zero);}
    void ShowControlNotice(int mode,IntPtr handle){
        // 중지 직후 늦게 도착한 신호가 다시 켜지 않게 먼저 검사합니다.
        if(!ControlAllowed())return;
        noticeWanted=mode;noticeWantedHandle=handle;
        // 컴퓨터 조작 중에 잠깐 창 조작으로 바뀌면 바로 내리지 않고 유예 뒤에 내립니다(검은 커서가 깜빡이지 않게).
        if(noticeMode==NoticeComputer && mode==NoticeWindow){ScheduleNoticeChange();return;}
        if(controlNoticeHideTimer!=null)controlNoticeHideTimer.Stop();
        ApplyNotice(mode,handle);
    }
    // now=true: 작업이 끝났거나 멈췄을 때 바로 끕니다. now=false: 동작 사이 잠깐 쉬는 것일 수 있어 조금 기다렸다 끕니다.
    void HideControlNotice(bool now){
        noticeWanted=NoticeNone;
        if(now || controlNotice==null){
            if(controlNoticeHideTimer!=null)controlNoticeHideTimer.Stop();
            ApplyNotice(NoticeNone,IntPtr.Zero);return;
        }
        ScheduleNoticeChange();
    }
    void ScheduleNoticeChange(){
        double shown=(DateTime.Now-controlNoticeShownAt).TotalMilliseconds;
        int wait=(int)Math.Max(ControlNoticeGraceMs,ControlNoticeMinMs-shown);
        if(controlNoticeHideTimer==null){
            controlNoticeHideTimer=new System.Windows.Threading.DispatcherTimer();
            controlNoticeHideTimer.Tick+=(s,e)=>{controlNoticeHideTimer.Stop();ApplyNotice(ControlAllowed()?noticeWanted:NoticeNone,noticeWantedHandle);};
        }
        controlNoticeHideTimer.Stop();
        controlNoticeHideTimer.Interval=TimeSpan.FromMilliseconds(wait);
        controlNoticeHideTimer.Start();
    }
    // 실제로 화면 표시와 커서를 바꾸는 유일한 곳
    void ApplyNotice(int mode,IntPtr handle){
        if(mode==NoticeWindow && (handle==IntPtr.Zero || !NoticeIsWindow(handle)))handle=IntPtr.Zero;
        if(mode==NoticeComputer)BlackCursor();else RestoreCursor();
        if(mode==NoticeNone){
            if(noticeFollowTimer!=null)noticeFollowTimer.Stop();
            if(controlNotice!=null){controlNotice.BeginAnimation(Window.OpacityProperty,null);controlNotice.Hide();controlNotice=null;}
            noticeMode=NoticeNone;noticeHandle=IntPtr.Zero;return;
        }
        var notice=ControlNoticeWindow();
        string who=busy?"PPADA가":"PPADA가 예약 작업으로";
        string stop=escHook!=IntPtr.Zero?"Esc로 취소":"앱에서 작업 중지";
        controlNoticeLabel.Text=mode==NoticeComputer?who+" 컴퓨터를 조작 중입니다   ·   "+stop
            :who+(handle!=IntPtr.Zero?" 이 창을 조작 중입니다   ·   ":" 앱 창을 여는 중입니다   ·   ")+stop;
        bool fresh=controlNotice==null;
        if(noticeDimmed && !fresh){noticeDimmed=false;notice.BeginAnimation(Window.OpacityProperty,null);notice.Opacity=1;}
        noticeDimmed=false;
        noticeMode=mode;noticeHandle=handle;
        if(fresh){
            controlNotice=notice;controlNoticeShownAt=DateTime.Now;
            // 살짝 나타나게(0.2초) — 갑자기 번쩍이지 않게
            notice.BeginAnimation(Window.OpacityProperty,null);notice.Opacity=0;notice.Show();
            notice.BeginAnimation(Window.OpacityProperty,new System.Windows.Media.Animation.DoubleAnimation(0,1,TimeSpan.FromMilliseconds(200)));
        }
        PlaceNotice();
        if(mode==NoticeWindow && handle!=IntPtr.Zero){
            if(noticeFollowTimer==null){
                noticeFollowTimer=new System.Windows.Threading.DispatcherTimer{Interval=TimeSpan.FromMilliseconds(300)};
                noticeFollowTimer.Tick+=(s,e)=>PlaceNotice();
            }
            noticeFollowTimer.Start();
        }else if(noticeFollowTimer!=null)noticeFollowTimer.Stop();
    }
    // 표시 창 위치: 컴퓨터 조작이면 주 모니터 전체, 창 조작이면 그 창 둘레(창이 움직이면 따라감). 좌표는 실제 픽셀.
    NoticeRect lastNoticeRect;
    bool noticeDimmed;
    void PlaceNotice(){
        if(controlNotice==null)return;
        NoticeRect r;
        if(noticeMode==NoticeWindow && noticeHandle!=IntPtr.Zero){
            // 대상 창이 닫혔거나 최소화되면 빈 자리에 테두리가 남지 않게 잠시 투명하게 둡니다(다시 보이면 되살림).
            bool gone=!NoticeIsWindow(noticeHandle)||NoticeIsIconic(noticeHandle);
            if(gone!=noticeDimmed){noticeDimmed=gone;controlNotice.BeginAnimation(Window.OpacityProperty,null);controlNotice.Opacity=gone?0:1;}
            if(gone)return;
            // DWM 범위(그림자 제외한 실제 창 테두리)를 먼저 쓰고, 안 되면 GetWindowRect
            if(NoticeDwmRect(noticeHandle,9,out r,Marshal.SizeOf(typeof(NoticeRect)))!=0 && !NoticeGetWindowRect(noticeHandle,out r))return;
            if(r.Right-r.Left<40||r.Bottom-r.Top<40)return;
        }else{
            var b=System.Windows.Forms.Screen.PrimaryScreen.Bounds;
            r=new NoticeRect{Left=b.Left,Top=b.Top,Right=b.Right,Bottom=b.Bottom};
        }
        if(r.Left==lastNoticeRect.Left&&r.Top==lastNoticeRect.Top&&r.Right==lastNoticeRect.Right&&r.Bottom==lastNoticeRect.Bottom)return;
        lastNoticeRect=r;
        IntPtr hwnd=new System.Windows.Interop.WindowInteropHelper(controlNotice).Handle;
        // HWND_TOPMOST, SWP_NOACTIVATE(0x10)
        if(hwnd!=IntPtr.Zero)NoticeSetWindowPos(hwnd,new IntPtr(-1),r.Left,r.Top,r.Right-r.Left,r.Bottom-r.Top,0x0010);
    }
    // 표시 창은 처음 한 번만 만들고, 이후엔 Show/Hide로만 켜고 끕니다. 앱 창이 닫히면 함께 닫아 프로세스가 남지 않게 합니다.
    Window ControlNoticeWindow(){
        if(controlNoticeWindow!=null)return controlNoticeWindow;
        var blue=System.Windows.Media.Brushes.DodgerBlue;
        var panel=new System.Windows.Controls.Grid();
        panel.Children.Add(new System.Windows.Controls.Border{BorderBrush=blue,BorderThickness=new Thickness(3)});
        controlNoticeLabel=new System.Windows.Controls.TextBlock{
            Foreground=System.Windows.Media.Brushes.White,FontSize=14,FontWeight=FontWeights.SemiBold,TextTrimming=TextTrimming.CharacterEllipsis};
        panel.Children.Add(new System.Windows.Controls.Border{Child=controlNoticeLabel,Background=System.Windows.Media.Brushes.MidnightBlue,
            Padding=new Thickness(14,6,14,6),Margin=new Thickness(8,10,8,0),CornerRadius=new CornerRadius(6),
            HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Top});
        var notice=new Window{WindowStyle=WindowStyle.None,ResizeMode=ResizeMode.NoResize,AllowsTransparency=true,
            Background=System.Windows.Media.Brushes.Transparent,Topmost=true,ShowInTaskbar=false,ShowActivated=false,
            // 크기는 지정하지 않습니다: PlaceNotice가 실제 픽셀로 SetWindowPos하면 WPF 내용이 그 크기에 맞춰 다시 그려집니다(제미나이 2차 검토 반영).
            Focusable=false,IsHitTestVisible=false,Left=0,Top=0,Content=panel};
        notice.SourceInitialized+=(s,e)=>{
            IntPtr hwnd=new System.Windows.Interop.WindowInteropHelper(notice).Handle;
            const int extendedStyle=-20, transparent=0x20, noActivate=0x08000000, toolWindow=0x80;
            SetWindowLong(hwnd,extendedStyle,GetWindowLong(hwnd,extendedStyle)|transparent|noActivate|toolWindow);
            // 화면 캡처에서 빼기(WDA_EXCLUDEFROMCAPTURE): AI가 보는 스크린샷을 이 표시가 가리지 않게 합니다.
            try{NoticeDisplayAffinity(hwnd,0x11);}catch{}
        };
        // 숨겼다 다시 보일 때 위치를 꼭 다시 맞추게 합니다.
        notice.IsVisibleChanged+=(s,e)=>{if(!notice.IsVisible)lastNoticeRect=new NoticeRect();};
        window.Closed+=(s,e)=>{
            if(controlNoticeHideTimer!=null)controlNoticeHideTimer.Stop();
            if(noticeFollowTimer!=null)noticeFollowTimer.Stop();
            controlNotice=null;RestoreCursor();
            try{notice.Close();}catch{}
        };
        controlNoticeWindow=notice;
        return notice;
    }
    // 예약 작업 시작·끝(Desktop.cs Rpc에서 부름): 예약 작업 중에도 표시와 Esc 비상 정지가 동작하게 합니다.
    void BeginScheduledControl(Process proc){scheduledWorker=proc;StartEscWatch();}
    void EndScheduledControl(Process proc){
        if(scheduledWorker!=proc)return;
        scheduledWorker=null;
        if(!busy)StopEscWatch();
    }
    async void StopScheduled(){
        var p=scheduledWorker;if(p==null)return;
        HideControlNotice(true);
        try{await DesktopIntegrity.KillTree(p);}catch{}
        // 멈춘 예약이 "실행 중"으로 굳어 "지금 실행"이 막히지 않게 풀어 둡니다.
        await ScheduleCall(new{op="stopped"});
        OnUi(()=>{status.Text="예약 작업을 멈췄어요.";});
    }
    void StartEscWatch(){
        if(escHook!=IntPtr.Zero)return;
        escProc=EscHookCallback;
        try{ using(var cur=Process.GetCurrentProcess()) using(var mod=cur.MainModule) escHook=SetWindowsHookEx(WH_KEYBOARD_LL,escProc,GetModuleHandle(mod.ModuleName),0); }catch{ escHook=IntPtr.Zero; }
    }
    void StopEscWatch(){
        HideEscNotice();
        HideControlNotice(true);
        // 일반 작업이 끝났어도 예약 작업이 아직 돌고 있으면 Esc 훅은 남겨 둡니다(예약 작업을 Esc로 멈출 수 있게, 제미나이 2차 검토 반영).
        if(scheduledWorker!=null && !closed){bool alive=false;try{alive=!scheduledWorker.HasExited;}catch{}if(alive)return;}
        if(escHook==IntPtr.Zero)return;
        try{UnhookWindowsHookEx(escHook);}catch{}
        escHook=IntPtr.Zero;
    }
    // Esc 두 번으로 중지(2026-12-08): 첫 Esc는 입력창 위에 "한 번 더 누르세요" 경고만 띄우고, 3초 안에 다시 누르면 멈춥니다.
    // 다른 앱에서 무심코 누른 Esc로 작업이 끊기지 않게 하려는 것입니다. AI가 마우스·키보드를 잡고 있을 때(controlNotice)는 비상 정지라 한 번에 멈춥니다.
    DateTime escArmed=DateTime.MinValue;
    System.Windows.Controls.Primitives.Popup escPopup;
    System.Windows.Threading.DispatcherTimer escTimer;
    void EscPressed(IntPtr foregroundAtKey){
        if(stopping)return;
        // 예약 작업이 컴퓨터·창을 조작하는 중이면 Esc 한 번으로 예약 작업을 멈춥니다.
        if(!busy){if(scheduledWorker!=null && controlNotice!=null){HideEscNotice();StopScheduled();}return;}
        // 2026-12-08: 앱 창이 앞에 떠 있을 때 누른 Esc만 받습니다. 다른 앱(게임·영상·브라우저)에서 누른 Esc로
        // 경고창이 뜨거나 작업이 멈추지 않게 합니다. 단, AI가 마우스·키보드를 잡고 있을 때(controlNotice)는 비상 정지라 그대로 받습니다.
        // 2026-12-11: 화면 캡처처럼 화면을 덮는 다른 프로그램을 쓰다 누른 Esc로 작업이 끊기지 않게, 실제 맨 앞 창이 이 채팅 창일 때만 받습니다.
        // 맨 앞 창은 Esc를 누른 그 순간의 것(foregroundAtKey)으로 봅니다. Win+Shift+S 캡처 화면을 Esc로 닫으면 곧바로 이 창이 다시 맨 앞이 되어,
        // 나중에 확인하면 '앱에서 누른 Esc'로 잘못 셌습니다(캡처를 두 번 취소하면 작업이 멈춤).
        bool appInFront=window.WindowState!=WindowState.Minimized && foregroundAtKey!=IntPtr.Zero && foregroundAtKey==new System.Windows.Interop.WindowInteropHelper(window).Handle;
        if(controlNotice==null && !appInFront)return;
        if(controlNotice==null && imageEditorOpen)return; // 사진 편집 화면의 Esc는 편집기를 닫는 데만 씁니다.
        if(controlNotice==null && composingText)return;
        // Esc를 꾹 누르거나 연달아 친 것(0.4초 안)은 두 번으로 세지 않습니다. 경고를 볼 틈이 있은 뒤 다시 누른 것만 중지로 받습니다.
        double sinceArmed=(DateTime.Now-escArmed).TotalSeconds;
        if(controlNotice==null && sinceArmed<0.4)return;
        if(controlNotice!=null || sinceArmed<=3){stopWhy=controlNotice!=null?"Esc(화면 조작 중 비상 정지)":"Esc 두 번";HideEscNotice();Stop();status.Text="Esc를 눌러 작업을 멈췄어요.";return;}
        escArmed=DateTime.Now;ShowEscNotice();
    }
    void HideEscNotice(){escArmed=DateTime.MinValue;if(escTimer!=null)escTimer.Stop();if(escPopup!=null)escPopup.IsOpen=false;}
    void ShowEscNotice(){
        FrameworkElement card=input;
        for(int i=0;i<8;i++){var up=System.Windows.Media.VisualTreeHelper.GetParent(card) as FrameworkElement;if(up==null)break;card=up;var frame=up as System.Windows.Controls.Border;if(frame!=null&&frame.BorderThickness.Top>0&&frame.ActualWidth>200)break;}
        if(escPopup==null){
            var gray=new System.Windows.Media.SolidColorBrush(System.Windows.Media.Color.FromRgb(60,63,67));
            var line=new System.Windows.Controls.TextBlock{FontSize=14,Foreground=gray,VerticalAlignment=VerticalAlignment.Center,TextWrapping=TextWrapping.Wrap};
            line.Inlines.Add(new System.Windows.Documents.Run("에이전트가 아직 작업 중입니다. 중지하려면 "));
            var key=new System.Windows.Controls.Border{BorderBrush=System.Windows.Media.Brushes.Gainsboro,BorderThickness=new Thickness(1),CornerRadius=new CornerRadius(4),Padding=new Thickness(4,0,4,1),Margin=new Thickness(1,0,1,-3),
                Background=new System.Windows.Media.SolidColorBrush(System.Windows.Media.Color.FromRgb(0xF6,0xF7,0xF8)),Child=new System.Windows.Controls.TextBlock{Text="Esc",FontSize=12,Foreground=gray}};
            line.Inlines.Add(new System.Windows.Documents.InlineUIContainer(key){BaselineAlignment=BaselineAlignment.Center});
            line.Inlines.Add(new System.Windows.Documents.Run(" 키를 다시 누르세요."));
            var icon=new System.Windows.Controls.TextBlock{Text="\uE946",FontFamily=new System.Windows.Media.FontFamily("Segoe Fluent Icons, Segoe MDL2 Assets"),FontSize=15,Foreground=gray,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(0,0,10,0)};
            var row=new System.Windows.Controls.StackPanel{Orientation=System.Windows.Controls.Orientation.Horizontal};row.Children.Add(icon);row.Children.Add(line);
            var box=new System.Windows.Controls.Border{Child=row,Background=System.Windows.Media.Brushes.White,CornerRadius=new CornerRadius(14),BorderThickness=new Thickness(1),
                BorderBrush=new System.Windows.Media.SolidColorBrush(System.Windows.Media.Color.FromRgb(0xE3,0xE6,0xE9)),Padding=new Thickness(16,12,16,12),Margin=new Thickness(0,0,0,8)};
            System.Windows.Automation.AutomationProperties.SetName(box,"에이전트가 아직 작업 중입니다. 중지하려면 Esc 키를 다시 누르세요.");
            escPopup=new System.Windows.Controls.Primitives.Popup{Child=box,AllowsTransparency=true,StaysOpen=true,Placement=System.Windows.Controls.Primitives.PlacementMode.Top,PopupAnimation=System.Windows.Controls.Primitives.PopupAnimation.Fade};
            escTimer=new System.Windows.Threading.DispatcherTimer{Interval=TimeSpan.FromSeconds(3)};
            escTimer.Tick+=(s,e)=>HideEscNotice();
            window.Deactivated+=(s,e)=>{if(escPopup!=null&&escPopup.IsOpen&&!busy)HideEscNotice();};
        }
        escPopup.PlacementTarget=card;((FrameworkElement)escPopup.Child).Width=Math.Max(260,card.ActualWidth);
        escPopup.IsOpen=false;escPopup.IsOpen=true;escTimer.Stop();escTimer.Start();
    }
    IntPtr EscHookCallback(int nCode,IntPtr wParam,IntPtr lParam){
        try{
            if(nCode>=0 && wParam==(IntPtr)WM_KEYDOWN){
                var k=(KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam,typeof(KBDLLHOOKSTRUCT));
                if(k.vkCode==VK_ESCAPE && (k.flags&LLKHF_INJECTED)==0 && (busy||scheduledWorker!=null) && !stopping){
                    IntPtr foregroundAtKey=GetForegroundWindow();
                    window.Dispatcher.BeginInvoke(new Action(()=>EscPressed(foregroundAtKey)));
                }
            }
        }catch{}
        return CallNextHookEx(escHook,nCode,wParam,lParam);
    }
}
