# Only inspect the question form inside the current native conversation.
function Find-RoomQuestion {
 $skipButtons=@(Find-Controls Button | Where-Object {$_.Current.IsEnabled -and $_.Current.Name.Trim() -match '^(건너뛰기|Skip)$'})
 if($skipButtons.Count -ne 1){return}
 $skip=$skipButtons[0]
 $node=$skip
 for($depth=0;$depth -lt 9;$depth++){
  $node=[Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($node)
  if(!$node -or $node.Current.ControlType -in @([Windows.Automation.ControlType]::Document,[Windows.Automation.ControlType]::Window)){return}
  $parts=@($node.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
  if($parts.Count -gt 140){return}
  $send=@($parts | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.Name.Trim() -match '^(보내기|제출|Send|Submit)$'})
  if($send.Count -ne 1){continue}
  $texts=@($parts | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Text} | ForEach-Object {$_.Current.Name.Trim()} | Where-Object {$_})
  if(!($texts -match '^(질문|Question)(\s+\d+\s*/\s*\d+)?$')){continue}
  $choices=@();$labels=@()
  foreach($el in $parts){
   if(!$el.Current.IsEnabled -or $el.Current.ControlType -notin @([Windows.Automation.ControlType]::Button,[Windows.Automation.ControlType]::RadioButton,[Windows.Automation.ControlType]::ListItem)){continue}
   $label=$el.Current.Name.Trim()
   if(!$label -or $label -match '^(보내기|제출|Send|Submit|건너뛰기|Skip|닫기|Close|취소|Cancel|음성.*|마이크.*|받아쓰기.*|Dictate.*|Voice.*|다음|이전|Next|Previous|×)$'){continue}
   $choices+=$el;$labels+=($label -replace '^\d{1,2}[.)]?\s+','')
  }
  $edit=@($parts | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Edit -and $_.Current.IsEnabled -and !$_.Current.IsPassword})
  if($edit.Count -gt 1 -or $choices.Count -gt 12){return}
  $question=@($texts | Where-Object {$_ -notmatch '^(질문|Question|건너뛰기|Skip|보내기|제출|Send|Submit|닫기|Close|\d+|또는 직접.*|Or type.*)$' -and $_ -notin $labels -and $_ -notmatch '^\d+\s*[./)]\s*\d*$'}) -join "`n"
  if(!$question -or (!$choices.Count -and !$edit.Count)){continue}
  $data=[ordered]@{question=$question;options=@($labels);input=($edit.Count -eq 1)}
  $json=ConvertTo-Json -InputObject $data -Compress
  if($json.Length -gt 24000){return}
  return @{json=$json;choices=$choices;edit=$edit;skip=$skip;send=$send[0]}
 }
}
function Wait-RoomQuestion($card,$marker){
 $token=[guid]::NewGuid().ToString('N')
 $pipe=[IO.Pipes.NamedPipeServerStream]::new("GemmaRoom-$token",[IO.Pipes.PipeDirection]::In,1,[IO.Pipes.PipeTransmissionMode]::Byte,[IO.Pipes.PipeOptions]::Asynchronous)
 try{
  $wait=$pipe.BeginWaitForConnection($null,$null)
  [Console]::Error.WriteLine("@roomQuestion $token "+$card.json)
  while(!$wait.AsyncWaitHandle.WaitOne(900)){
   if(!((Read-Page) -join "`n").Contains($marker)){return}
   $live=Find-RoomQuestion
   if(!$live -or $live.json -cne $card.json){return}
  }
  $pipe.EndWaitForConnection($wait)
  $reader=[IO.StreamReader]::new($pipe,[Text.Encoding]::UTF8)
  $line=$reader.ReadLineAsync()
  if(!$line.Wait(5000)){return}
  $reply=$line.Result|ConvertFrom-Json
  $live=Find-RoomQuestion
  if(!$live -or $live.json -cne $card.json -or !((Read-Page) -join "`n").Contains($marker)){return}
  if($reply.action -eq 'skip'){Invoke-Button $live.skip;Start-Sleep -Milliseconds 400;return}
  if($reply.action -eq 'choice'){
   $index=[int]$reply.index
   if($index -lt 0 -or $index -ge $live.choices.Count){return}
   $button=$live.choices[$index]
   $pattern=$null
   if($button.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)){$pattern.Invoke()}
   else{$button.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select()}
  }elseif($reply.action -eq 'text' -and $live.edit.Count -eq 1 -and $reply.text.Trim()){
   $field=$live.edit[0].GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
   if($field.Current.Value.Trim()){throw '앱에 작성 중인 답변이 있습니다. 원래 질문에서 확인하세요.'}
   $field.SetValue($reply.text)
   if($field.Current.Value -cne $reply.text){return}
  }else{return}
  Start-Sleep -Milliseconds 250
  $live=Find-RoomQuestion
  if($live -and $live.json -ceq $card.json -and $live.send.Current.IsEnabled -and ((Read-Page) -join "`n").Contains($marker)){
   Invoke-Button $live.send
   Start-Sleep -Milliseconds 450
  }
 }finally{
  $pipe.Dispose()
  [Console]::Error.WriteLine("@roomQuestion $token done")
 }
}

