# 예약 알람 창: 화면 오른쪽 아래에 맨 위로 뜨고, 확인을 누를 때까지 알람 소리를 냅니다(최대 5분).
# 인자: 제목·내용(UTF-8 Base64). Windows 11에서 숨은 프로세스의 풍선 알림이 안 보이던 문제(2026-12-08)를 대신합니다.
param([string]$TitleB64,[string]$MessageB64)
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$title=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($TitleB64))
$message=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($MessageB64))
# 2026-12-11: 알람 창이 실제로 떴는지·어떻게 닫혔는지 작업로그\alarm-log.txt 에 남깁니다(shown / closed-ok / closed-timeout / closed).
$alarmLog=Join-Path (Join-Path $PSScriptRoot ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('7J6R7JeF66Gc6re4')))) 'alarm-log.txt'
function AlarmNote([string]$what){try{Add-Content -LiteralPath $alarmLog -Value ((Get-Date).ToString('yyyy-MM-dd HH:mm:ss')+' '+$what+' | '+$title) -Encoding UTF8}catch{}}
$script:closedBy='closed'
[System.Windows.Forms.Application]::EnableVisualStyles()
$f=New-Object System.Windows.Forms.Form
$f.FormBorderStyle='None';$f.TopMost=$true;$f.ShowInTaskbar=$true;$f.StartPosition='Manual'
$f.BackColor=[System.Drawing.Color]::FromArgb(222,222,222);$f.Size=New-Object System.Drawing.Size(380,150);$f.Text=$title
$area=[System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$f.Location=New-Object System.Drawing.Point(($area.Right-$f.Width-20),($area.Bottom-$f.Height-20))
$card=New-Object System.Windows.Forms.Panel;$card.BackColor=[System.Drawing.Color]::White
$card.Location=New-Object System.Drawing.Point(1,1);$card.Size=New-Object System.Drawing.Size(378,148);$f.Controls.Add($card)
$icon=New-Object System.Windows.Forms.Label;$icon.Text=[char]0x23F0;$icon.Font=New-Object System.Drawing.Font('Segoe UI Emoji',22)
$icon.Location=New-Object System.Drawing.Point(18,22);$icon.Size=New-Object System.Drawing.Size(46,46);$card.Controls.Add($icon)
$t=New-Object System.Windows.Forms.Label;$t.Text=$title;$t.Font=New-Object System.Drawing.Font('Malgun Gothic',12,[System.Drawing.FontStyle]::Bold)
$t.Location=New-Object System.Drawing.Point(72,22);$t.Size=New-Object System.Drawing.Size(290,26);$t.AutoEllipsis=$true;$card.Controls.Add($t)
$m=New-Object System.Windows.Forms.Label;$m.Text=$message;$m.Font=New-Object System.Drawing.Font('Malgun Gothic',10)
$m.ForeColor=[System.Drawing.Color]::FromArgb(90,90,90);$m.Location=New-Object System.Drawing.Point(72,52);$m.Size=New-Object System.Drawing.Size(290,44);$m.AutoEllipsis=$true;$card.Controls.Add($m)
$ok=New-Object System.Windows.Forms.Button;$ok.Text=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('7ZmV7J24'))
$ok.Font=New-Object System.Drawing.Font('Malgun Gothic',10,[System.Drawing.FontStyle]::Bold);$ok.FlatStyle='Flat';$ok.FlatAppearance.BorderSize=0
$ok.BackColor=[System.Drawing.Color]::FromArgb(17,17,17);$ok.ForeColor=[System.Drawing.Color]::White
$ok.Location=New-Object System.Drawing.Point(272,102);$ok.Size=New-Object System.Drawing.Size(90,32);$card.Controls.Add($ok)
$f.AcceptButton=$ok;$ok.Add_Click({$script:closedBy='closed-ok';$f.Close()})
$sound=$null
foreach($wav in @("$env:WINDIR\Media\Alarm01.wav","$env:WINDIR\Media\Windows Notify System Generic.wav")){
  if(Test-Path -LiteralPath $wav){try{$sound=New-Object System.Media.SoundPlayer $wav;$sound.PlayLooping()}catch{$sound=$null};break}
}
if(-not $sound){[System.Media.SystemSounds]::Exclamation.Play()}
$timer=New-Object System.Windows.Forms.Timer;$timer.Interval=300000;$timer.Add_Tick({$script:closedBy='closed-timeout';$f.Close()});$timer.Start()
$f.Add_Shown({AlarmNote 'shown';$f.Activate();$ok.Focus()})
$f.Add_FormClosed({if($sound){$sound.Stop()};$timer.Stop();AlarmNote $script:closedBy})
[void]$f.ShowDialog()
