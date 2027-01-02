# 실제 포인터를 움직이는 실행기에서 표시한다. 창을 읽거나 백그라운드 도구를 쓸 때는 호출하지 않는다.
if(!('AgentPointer' -as [type])){
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Windows.Forms;
using System.Runtime.InteropServices;
public sealed class AgentPointer : Form {
    [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint size, tick; }
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput value);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
    [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr handle,uint mode);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    public static uint Stamp(){
        LastInput info=new LastInput{size=(uint)Marshal.SizeOf(typeof(LastInput))};
        if(!GetLastInputInfo(ref info))throw new InvalidOperationException("입력 상태를 확인할 수 없습니다.");
        return info.tick;
    }
    public static bool Busy(){
        foreach(int key in new[]{1,2,4,5,6,16,17,18,91,92})if(GetAsyncKeyState(key)<0)return true;
        return false;
    }
    public static uint Idle(){return unchecked((uint)Environment.TickCount-Stamp());}
    public static bool MoveTo(Point p){return SetCursorPos(p.X,p.Y);}
    public static Point Position(){return System.Windows.Forms.Cursor.Position;}
    protected override bool ShowWithoutActivation { get{return true;} }
    protected override CreateParams CreateParams {
        get {var cp=base.CreateParams;cp.ExStyle|=0x08000000|0x80|0x20|0x80000;return cp;}
    }
    public AgentPointer(Point point){
        FormBorderStyle=FormBorderStyle.None;StartPosition=FormStartPosition.Manual;
        ShowInTaskbar=false;TopMost=true;Opacity=0.98;BackColor=Color.FromArgb(23,49,85);
        var label=new Label{Text="●   PPADA  ·  마우스 사용 중",AutoSize=true,ForeColor=Color.White,
            Font=new Font("Malgun Gothic",11,FontStyle.Bold),Location=new Point(16,9)};
        Controls.Add(label);
        ClientSize=new Size(label.PreferredWidth+32,label.PreferredHeight+18);
        var screen=Screen.FromPoint(point).WorkingArea;
        Location=new Point(screen.Right-Width-16,point.Y<screen.Top+Height+40?screen.Bottom-Height-16:screen.Top+16);
        Show();SetWindowDisplayAffinity(Handle,0x11);Refresh();
    }
}
'@
}

# 마지막 입력의 시각만 사용한다. 키 내용이나 이동 경로는 기록하지 않는다.
function Wait-PointerQuiet([switch]$AfterMiss,[switch]$Chess){
    # 이미 판을 두 차례 확인한 연속 대국만 짧게 기다린다. 새 입력이 있으면 원래 양보 시간을 적용한다.
    $quiet=5000
    $initial=[AgentPointer]::Stamp()
    if($Chess -and !$AfterMiss -and ![AgentPointer]::Busy() -and $script:lastChessStamp -eq $initial -and
        $script:lastChessPoint -eq [AgentPointer]::Position() -and $script:lastChessWindow -eq [AgentPointer]::GetForegroundWindow()){$quiet=950}
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $until=if($AfterMiss){5000}else{0}
    while($true){
        $ms=$clock.ElapsedMilliseconds
        if($ms -ge 12000){throw '사용자 입력이 계속되어 마우스를 양보했습니다. 화면을 다시 확인하세요.'}
        if($quiet -lt 5000 -and [AgentPointer]::Stamp() -ne $initial){$quiet=5000}
        if([AgentPointer]::Busy()){$until=$ms+5000}
        elseif($ms -ge $until -and [AgentPointer]::Idle() -ge $quiet){return}
        Start-Sleep -Milliseconds 75
    }
}

function Invoke-AgentPointer {
    param([Drawing.Point]$Point,[scriptblock]$Check,[scriptblock]$Send,[switch]$RetryClick,[switch]$Stationary,[switch]$Chess)
    $owner=[AgentPointer]::GetForegroundWindow()
    for($attempt=0;$attempt -lt 2;$attempt++){
        Wait-PointerQuiet -AfterMiss:($attempt -gt 0) -Chess:$Chess
        if(!$owner -or [AgentPointer]::GetForegroundWindow() -ne $owner){throw '대기 중 대상 창이 바뀌었습니다. 화면을 다시 확인하세요.'}
        $stamp=[AgentPointer]::Stamp()
        $origin=[AgentPointer]::Position()
        $badge=[AgentPointer]::new($Point)
        try{
            if($Chess){Start-Sleep -Milliseconds 100}else{Start-Sleep -Milliseconds 400}
            if([AgentPointer]::GetForegroundWindow() -ne $owner){throw '조작할 창이 바뀌었습니다.'}
            $lost=[AgentPointer]::Busy() -or [AgentPointer]::Stamp() -ne $stamp -or [AgentPointer]::Position() -ne $origin
            if(!$lost -and !$Stationary){
                $lost=![AgentPointer]::MoveTo($Point)
                $stamp=[AgentPointer]::Stamp()
                Start-Sleep -Milliseconds 80
            }
            if(!$lost -and [AgentPointer]::Position() -eq $Point -and [AgentPointer]::Stamp() -eq $stamp -and ![AgentPointer]::Busy()){
                if([AgentPointer]::GetForegroundWindow() -ne $owner){throw '클릭 전 대상 창이 바뀌었습니다.'}
                if($Check){& $Check}
                if([AgentPointer]::GetForegroundWindow() -ne $owner){throw '검사 중 대상 창이 바뀌었습니다.'}
                if([AgentPointer]::Position() -eq $Point -and [AgentPointer]::Stamp() -eq $stamp -and ![AgentPointer]::Busy()){
                    # 전송에 들어간 뒤에는 오류가 나도 재전송하지 않는다. 첫 클릭만 전달됐을 수 있다.
                    if($Send){& $Send}
                    if($Chess){
                        Start-Sleep -Milliseconds 30
                        $script:lastChessStamp=[AgentPointer]::Stamp()
                        $script:lastChessPoint=[AgentPointer]::Position()
                        $script:lastChessWindow=$owner
                    }else{Start-Sleep -Milliseconds 250}
                    return
                }
            }
            if(!$RetryClick -or $attempt -gt 0){throw '포인터가 이동했거나 사용자 입력이 감지되어 조작을 멈췄습니다. 화면을 다시 확인하세요.'}
        }finally{$badge.Dispose()}
    }
}
