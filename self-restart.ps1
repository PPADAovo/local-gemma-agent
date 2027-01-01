# 자가 수정한 화면 코드(.cs)를 적용하려고 앱을 스스로 껐다 켭니다(2026-12-10, self-repair.mjs가 부름).
# 1) 이 요청을 처리한 node가 끝나 답이 저장되기를 기다림 2) 앱 창을 정상적으로 닫음(강제 종료 안 함) 3) 새 exe로 바꿈(.previous 백업) 4) 다시 켬
# 앱이 20초 안에 닫히지 않으면 바꾸지 않고 기록만 남깁니다. 새 exe는 build-check 폴더에서 이미 빌드 검사를 통과한 파일입니다.
param(
    [Parameter(Mandatory)][string]$Source,
    [Parameter(Mandatory)][string]$Destination,
    [int]$AgentPid=0,
    [Parameter(Mandatory)][string]$LogPath
)
$ErrorActionPreference='Stop'
function Record([string]$Message){[IO.File]::AppendAllText($LogPath,(Get-Date -Format s)+' '+$Message+[Environment]::NewLine,[Text.UTF8Encoding]::new($false))}
try{
    Record ('Helper started (agent pid '+$AgentPid+')')
    $Source=[IO.Path]::GetFullPath($Source);$Destination=[IO.Path]::GetFullPath($Destination)
    if(!(Test-Path -LiteralPath $Source)){throw 'new app file missing'}
    if($AgentPid -gt 0){Wait-Process -Id $AgentPid -Timeout 120 -ErrorAction SilentlyContinue}
    if($AgentPid -gt 0 -and (Get-Process -Id $AgentPid -ErrorAction SilentlyContinue)){throw 'agent still running'}
    Start-Sleep -Seconds 2
    $apps=@(Get-Process -ErrorAction SilentlyContinue | Where-Object {$_.Path -and [IO.Path]::GetFullPath($_.Path) -eq $Destination})
    $tray=$false
    foreach($p in $apps){
        if($p.MainWindowHandle -ne [IntPtr]::Zero){[void]$p.CloseMainWindow();continue}
        # 트레이로 숨긴 창에는 CloseMainWindow가 전달되지 않습니다. 예약한 앱 한 개의
        # 활성화 가능한 숨은 WPF 기본 창에만 같은 닫기 요청을 보냅니다. 앱의 중단 거부를 지킵니다.
        if($apps.Count -ne 1 -or [IO.Path]::GetFileName($Destination) -ne '로컬 Gemma.exe' -or
           !(Test-Path -LiteralPath (Join-Path (Split-Path $LogPath) '재시작후-이어하기.json'))){continue}
        try{
            Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class RoomTrayWindow {
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent,IntPtr after,string cls,string title);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window,StringBuilder name,int size);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window,out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window,uint cmd);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window,uint message,IntPtr w,IntPtr l);
    public static IntPtr Find(int process){
        IntPtr match=IntPtr.Zero,window=IntPtr.Zero;
        while((window=FindWindowEx(IntPtr.Zero,window,null,"PPADA 에이전트"))!=IntPtr.Zero){
            uint pid;GetWindowThreadProcessId(window,out pid);
            if(pid!=process||GetWindow(window,4)!=IntPtr.Zero)continue;
            var name=new StringBuilder(256);
            if(GetClassName(window,name,name.Capacity)==0||!name.ToString().StartsWith("HwndWrapper[")||
                IsWindowVisible(window)||!IsWindowEnabled(window)||match!=IntPtr.Zero)return IntPtr.Zero;
            match=window;
        }
        return match;
    }
    public static bool RequestClose(int process){
        var handle=Find(process);
        return handle!=IntPtr.Zero&&PostMessage(handle,0x0010,IntPtr.Zero,IntPtr.Zero);
    }
}
'@
            if(!$p.HasExited -and [RoomTrayWindow]::RequestClose($p.Id)){
                $tray=$true
                Record 'Requested normal close of the hidden desktop window.'
            }
        }catch{Record 'Hidden window not available. Waiting for normal close.'}
    }
    foreach($p in $apps){if(!$p.WaitForExit(20000)){
        Record 'App did not close within 20s; update not applied (nothing was killed).'
        # 작은 창이 떠 있어 닫지 못한 것이면 다음 점검에서 다시 시도합니다. 예전에는 새로 빌드한 화면이 다음에 코드를 고칠 때까지 묻혀 있었습니다(2026-12-23).
        $wait=Join-Path (Split-Path $LogPath) '재시작-대기.json'
        if($Source -ne $Destination -and !(Test-Path -LiteralPath $wait)){[IO.File]::WriteAllText($wait,(@{stagedExe=$Source;created=(Get-Date).ToUniversalTime().ToString('o');reason='retry after close failure'}|ConvertTo-Json -Compress),[Text.UTF8Encoding]::new($false));Record 'Will try again at the next idle check.'}
        throw 'close failed'}}
    $copied=($Source -eq $Destination)
    for($i=0;$i -lt 30 -and !$copied;$i++){
        try{
            if(Test-Path -LiteralPath $Destination){Copy-Item -LiteralPath $Destination -Destination ($Destination+'.previous') -Force}
            Copy-Item -LiteralPath $Source -Destination $Destination -Force;$copied=$true
        }catch{Start-Sleep -Seconds 1}
    }
    if(!$copied){Remove-Item -LiteralPath (Join-Path (Split-Path $LogPath) '재시작후-이어하기.json') -ErrorAction SilentlyContinue;Record 'Could not replace the app file; starting the previous version.'}
    $launch=@{FilePath=$Destination;WorkingDirectory=[IO.Path]::GetDirectoryName($Destination)}
    if($tray){$launch.WindowStyle='Minimized'}
    Start-Process @launch
    Record ('Restarted '+($(if($copied){'with the repaired build'}else{'without changes'})))
}catch{Remove-Item -LiteralPath (Join-Path (Split-Path $LogPath) '재시작후-이어하기.json') -ErrorAction SilentlyContinue;Record ('FAILED: '+$_.Exception.Message);exit 1}
