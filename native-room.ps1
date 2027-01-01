param([switch]$Probe)
$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms
function Find-Controls($kind){
 $type=[Windows.Automation.ControlType]::$kind
 $cond=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,$type)
 $root.FindAll([Windows.Automation.TreeScope]::Descendants,$cond)
}
function Editor {
 $ed=@(Find-Controls Edit | Where-Object {$_.Current.ClassName -match 'ProseMirror|ql-editor' -and $_.Current.Name -notmatch 'Codex' -and $_.Current.IsEnabled})
 if($ed.Count -eq 1){return $ed[0]}
}
function Read-Editor($ed){
 $text=$ed.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value.Trim()
 if($name -eq 'Gemini' -and $ed.Current.ClassName -match '\bql-blank\b' -and $text -in @('Gemini에게 물어보기','Ask Gemini')){return ''}
 return $text
}
function Read-Page {
 foreach($doc in Find-Controls Document){
  try{$doc.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(-1)}catch{}
 }
}
function Check-ClaudeLimit {
 if($name -eq 'Claude' -and ((Read-Page) -join "`n") -match '(?m)^사용량 제한 도달\s*·\s*((?:오전|오후)?\s*\d{1,2}:\d\d)에 초기화'){
  throw ("사용량 소진 · 초기화 "+$Matches[1])
 }
}
function Invoke-Button($el){$el.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()}
. (Join-Path $PSScriptRoot 'native-room-question.ps1')
function Result($obj){[Console]::WriteLine(($obj|ConvertTo-Json -Compress))}
function Get-App {
 Get-Process -Name $name -ErrorAction SilentlyContinue | Where-Object {
  $_.MainWindowHandle -ne 0 -and ($_.Path -like $pattern)
 } | Select-Object -First 1
}
try{
 $data=[Console]::In.ReadToEnd()|ConvertFrom-Json
 $name=$data.name
 $pattern=@{Claude='*\WindowsApps\Claude_*__pzs8sxrjxfjjc\app\Claude.exe';ChatGPT='*\WindowsApps\OpenAI.Codex_*__2p2nqsd0c76g0\app\ChatGPT.exe';Gemini="$env:LOCALAPPDATA\Google\Gemini\*Gemini.exe"}[$name]
 if(!$pattern){throw '선택한 앱을 확인하세요.'}
 $mutex=[Threading.Mutex]::new($false,"Local\GemmaRoom-$name")
 try{$locked=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$locked=$true}
 if(!$locked){throw '다른 채팅방에서 앱을 사용 중입니다.'}
 $app=Get-App
 if(!$app -and !$Probe){
  $target=@{Claude='shell:AppsFolder\Claude_pzs8sxrjxfjjc!Claude';ChatGPT='shell:AppsFolder\OpenAI.Codex_2p2nqsd0c76g0!App';Gemini='shell:AppsFolder\com.google.gemini.windows'}[$name]
  Start-Process -FilePath $target
  for($i=0;!$app -and $i -lt 40;$i++){Start-Sleep -Milliseconds 500;$app=Get-App}
 }
 if(!$app){throw '앱 창을 확인할 수 없습니다.'}
 if(!$Probe){
  Add-Type 'using System;using System.Runtime.InteropServices; public class RoomWindow{[DllImport("user32.dll")]public static extern bool IsIconic(IntPtr h);[DllImport("user32.dll")]public static extern bool ShowWindowAsync(IntPtr h,int n);}'
  $hwnd=$app.MainWindowHandle
  $restore=[RoomWindow]::IsIconic($hwnd)
  if($restore){[void][RoomWindow]::ShowWindowAsync($hwnd,4);Start-Sleep -Milliseconds 650}
 }
 $root=[Windows.Automation.AutomationElement]::FromHandle($app.MainWindowHandle)
 for($attempt=0;$attempt -lt 16;$attempt++){
  $new=@(Find-Controls Button;Find-Controls Hyperlink) | Where-Object {$_.Current.IsEnabled -and $_.Current.Name.Trim() -match '^(새 채팅|New chat|Gemini - 새 채팅)(?:\s+(?:Ctrl|Control)\+.*)?$'} | Select-Object -First 1
  if($new -or $Probe){break}
  Start-Sleep -Milliseconds 500
  $app=Get-App
  if(!$app){throw '앱 창을 확인할 수 없습니다.'}
  $root=[Windows.Automation.AutomationElement]::FromHandle($app.MainWindowHandle)
 }
 if($Probe){Result @{newChat=[bool]$new;editor=[bool](Editor);document=[bool](Read-Page)};return}
 if(!$new){throw '새 채팅을 찾지 못했습니다.'}
 $ed=Editor
 if($ed -and (Read-Editor $ed)){throw '작성 중인 초안을 보호하기 위해 멈췄습니다.'}
 Check-ClaudeLimit
 Invoke-Button $new
 Start-Sleep -Milliseconds 1300
 $ed=Editor
 for($i=0;!$ed -and $i -lt 12;$i++){Start-Sleep -Milliseconds 500;$ed=Editor}
 Check-ClaudeLimit
 if(!$ed -and $name -eq 'Claude' -and ((Read-Page) -join "`n") -match '사용량 한도 보기\s*·\s*100% 사용됨'){throw '사용량 소진 · Claude 100% 사용됨'}
 if(!$ed -or (Read-Editor $ed)){throw '비어 있는 일반 채팅 입력창을 확인하지 못했습니다.'}
 if($data.roomModel){
  $wanted=[regex]::Escape([string]$data.roomModel)
  $names='Hydrogen|Helium|Carbon|Neon|Haiku|Sonnet|Opus|Fable|Instant|Thinking|Pro'
  if($data.roomModel -notmatch "^($names)$"){throw '모델 이름을 확인하세요.'}
  function Get-RoomPicker {
   Find-Controls Button | Where-Object {$_.Current.IsEnabled -and $_.Current.Name -match "(?i)^(?:(?:ChatGPT|Claude|Gemini|GPT)[\s\d.-]+)?($names)\b|모델 선택|model (selector|picker)|switch model"} | Select-Object -First 1
  }
  $picker=Get-RoomPicker
 if(!$picker){throw '앱 모델 확인 실패 · 앱의 모델 메뉴를 확인하거나 서비스 기본값을 선택하세요.'}
  if($picker.Current.Name -notmatch "\b$wanted\b"){
   Invoke-Button $picker
   Start-Sleep -Milliseconds 550
   $option=@(Find-Controls MenuItem;Find-Controls ListItem;Find-Controls RadioButton) | Where-Object {$_.Current.IsEnabled -and $_.Current.Name -match "^(?:(?:ChatGPT|Claude|Gemini|GPT)[\s\d.-]+)?$wanted\b"} | Select-Object -First 1
   if(!$option){throw '앱 모델 확인 실패 · 선택한 모델을 찾지 못했습니다.'}
   Invoke-Button $option
   Start-Sleep -Milliseconds 700
   $picker=Get-RoomPicker
   if(!$picker -or $picker.Current.Name -notmatch "\b$wanted\b"){throw '앱 모델 확인 실패 · 모델 변경을 확인하지 못했습니다.'}
   $ed=Editor
   if(!$ed -or (Read-Editor $ed)){throw '비어 있는 입력창을 확인하지 못했습니다.'}
  }
 }
 if($data.photos.Count -gt 0){
  $guard=[Threading.Mutex]::new($false,'Local\GemmaRoomClipboard')
  try{
   try{$acquired=$guard.WaitOne(15000)}catch [Threading.AbandonedMutexException]{$acquired=$true}
   if(!$acquired){throw '다른 앱에서 파일 첨부 중입니다.'}
   $ed.SetFocus()
   Start-Sleep -Milliseconds 300
   if(![Windows.Automation.Automation]::Compare($ed,[Windows.Automation.AutomationElement]::FocusedElement)){throw '입력창 포커스가 달라 첨부를 중단했습니다.'}
   $old=[Windows.Forms.Clipboard]::GetDataObject()
   $list=[Collections.Specialized.StringCollection]::new()
   foreach($file in $data.photos){[void]$list.Add($file)}
   [Windows.Forms.Clipboard]::SetFileDropList($list)
   try{
    if(![Windows.Automation.Automation]::Compare($ed,[Windows.Automation.AutomationElement]::FocusedElement)){throw '입력창이 변경되었습니다.'}
    [Windows.Forms.SendKeys]::SendWait('^v')
    Start-Sleep -Milliseconds 950
   }finally{
    if(([Windows.Forms.Clipboard]::GetFileDropList() -join '|') -eq ($list -join '|')){
     if($old){[Windows.Forms.Clipboard]::SetDataObject($old,$true)}else{[Windows.Forms.Clipboard]::Clear()}
    }
   }
  }finally{if($acquired){$guard.ReleaseMutex()};$guard.Dispose()}
  for($a=0;$a -lt 25;$a++){
   $remove=@(Find-Controls Button | Where-Object {$_.Current.Name -match '첨부.*(제거|삭제)|파일.*(제거|삭제)|이미지.*(제거|삭제)|remove (file|attachment|image)'})
   if($remove.Count -eq $list.Count){break}
   Start-Sleep -Milliseconds 700
  }
  $ed=Editor
  if($remove.Count -ne $list.Count -or !$ed -or (Read-Editor $ed)){throw '앱의 첨부 상태를 확인하지 못해 전송하지 않았습니다.'}
 }
 $id=[guid]::NewGuid().ToString('N').Substring(0,10)
 $prompt=$data.prompt+"`n응답 맨 앞에는 BEGIN 다음에 $id 를 공백 없이 붙이고, 맨 끝에는 END 다음에 $id 를 공백 없이 붙이세요."
 $value=$ed.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
 if($value.Current.IsReadOnly){throw '앱이 메시지 입력을 허용하지 않았습니다.'}
 if((Read-Editor $ed)){throw '작성 중인 초안을 보호하기 위해 멈췄습니다.'}
 $value.SetValue($prompt)
 for($i=0;$i -lt 24;$i++){
  Start-Sleep -Milliseconds 250
  $ed=Editor
  if(!$ed -or ((Read-Editor $ed) -replace '\s+',' ') -cne ($prompt -replace '\s+',' ')){continue}
  $send=Find-Controls Button | Where-Object {$_.Current.IsEnabled -and $_.Current.Name -match '^(보내기|메시지 보내기|전송|메시지 전송|프롬프트 전송|Send|Send message|Send prompt)$'} | Select-Object -First 1
  if($send){break}
 }
 if(!$ed -or !$send -or ((Read-Editor $ed) -replace '\s+',' ') -cne ($prompt -replace '\s+',' ')){throw '앱에서 입력 내용 또는 전송 버튼을 확인하지 못해 전송하지 않았습니다.'}
 $sendAttempted=$true
 Invoke-Button $send
 $active=$false
 while(!$app.HasExited){
  Start-Sleep -Milliseconds 1100
  $page=(Read-Page) -join "`n"
  if($data.relayQuestions -and $page.Contains($id)){
   $card=Find-RoomQuestion
   if($card){Wait-RoomQuestion $card $id;continue}
  }
  if($page -match "(?s)BEGIN$id(.*?)END$id"){Result @{answer=$Matches[1].Trim()};return}
  if($page -match '(?im)^(?:You.ve hit your .{0,30}limit|You.ve reached your .{0,30}limit|사용량 한도에 도달|메시지 한도에 도달)[^\r\n]{0,90}'){throw ("사용량 소진 · "+$Matches[0])}
  if(!$active -and $page.Contains("BEGIN$id")){[Console]::Error.WriteLine('@roomGenerating on');$active=$true}
 }
 throw '응답을 기다리는 동안 앱이 종료됐습니다. 재전송 전에 앱을 확인하세요.'
}catch{
 $msg=if($_.Exception -is [Management.Automation.RuntimeException] -and $_.Exception.Message.Length -lt 160){$_.Exception.Message}else{'앱의 입력 또는 응답 컨트롤을 확인하지 못했습니다.'}
 Result @{error=$msg;beforeSend=(-not $sendAttempted)}
}finally{
 if($restore -and !$app.HasExited){[void][RoomWindow]::ShowWindowAsync($hwnd,7)}
 if($locked){$mutex.ReleaseMutex()};if($mutex){$mutex.Dispose()}}

