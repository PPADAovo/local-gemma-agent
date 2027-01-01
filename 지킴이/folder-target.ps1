# 옮기거나 복사할 폴더가 아직 없으면 실행 직전에 만듭니다 (2026-12-23, 초안: 제미나이, 검토·간추림: Claude).
# 없는 폴더 "사진들"로 사진 여러 장을 옮기면 PowerShell은 첫 사진을 "사진들"이라는 파일로 바꾸고 둘째부터 실패합니다.
# 그 파일을 지우고 다시 하다가 사진 한 장이 사라진 일이 있었습니다.

# $value: -Destination 값(그대로 돌려줌) · $source: 옮길 것(모르면 $null) · $piped: 파이프로 받았는지
function gemma-folder($value,$source,[bool]$piped){
  try{
    $text=[string]$value;$provider=$null;$drive=$null
    if($value -is [array] -or !$text.Trim() -or [Management.Automation.WildcardPattern]::ContainsWildcardCharacters($text)){return ,$value}
    $full=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($text,[ref]$provider,[ref]$drive)
    $bare=$full.TrimEnd('\','/')
    if($provider.Name -ne 'FileSystem' -or !$bare -or [IO.File]::Exists($bare) -or [IO.Directory]::Exists($full)){return ,$value}
    $folder=$text -match '[\\/]$'
    # "정리.txt"처럼 글자로 된 확장자가 있으면 새 파일 이름이고, "사진 2026.12"는 폴더 이름입니다.
    if(!$folder -and [IO.Path]::GetExtension($bare) -notmatch '^\.\w*[a-zA-Z]\w*$'){
      $files=0;$folders=0;$many=$piped;$typed=$false
      foreach($one in @($source)){
        if($null -eq $one){continue}
        $items=if($one -is [IO.FileSystemInfo]){$one}
          elseif(Microsoft.PowerShell.Management\Test-Path -LiteralPath "$one"){Microsoft.PowerShell.Management\Get-Item -LiteralPath "$one" -Force}
          else{$many=$true;Microsoft.PowerShell.Management\Get-Item -Path "$one" -Force -ErrorAction SilentlyContinue}
        foreach($item in @($items)){if($item -is [IO.DirectoryInfo]){$folders++}elseif($item -is [IO.FileInfo]){$files++;if($item.Extension){$typed=$true}}}
      }
      # 폴더 하나를 옮기면 폴더 이름 바꾸기이고, 확장자 없는 파일 하나도 이름 바꾸기입니다.
      $folder=$piped -or ($many -and ($files+$folders)) -or ($files+$folders) -gt 1 -or ($files -eq 1 -and $typed)
    }
    if($folder){$null=[IO.Directory]::CreateDirectory($full)}
  }catch{}
  ,$value
}

# 명령 글에서 Move-Item·Copy-Item의 대상 자리를 gemma-folder로 감쌉니다. 못 알아보는 모양이면 그대로 둡니다.
function gemma-folders([string]$body){
  $tokens=$null;$errors=$null;$lang='System.Management.Automation.Language.'
  $ast=[Management.Automation.Language.Parser]::ParseInput($body,[ref]$tokens,[ref]$errors)
  if($errors.Count){return $body}
  # 두 번 계산해도 괜찮은 식(읽기만 하는 식)인지 봅니다.
  $calm={param($node) !@($node.FindAll({param($x) $x -is ($lang+'InvokeMemberExpressionAst' -as [type]) -or $x -is ($lang+'AssignmentStatementAst' -as [type]) -or $x -is ($lang+'ScriptBlockExpressionAst' -as [type]) -or ($x -is ($lang+'VariableExpressionAst' -as [type]) -and ($x.Splatted -or $x.VariablePath.UserPath -eq 'input')) -or
    ($x -is ($lang+'CommandAst' -as [type]) -and "$($x.GetCommandName())" -notmatch '^(?i)(?:Get-ChildItem|gci|dir|ls|Get-Item|gi|Join-Path|Resolve-Path)$')},$true)).Count}
  $edits=foreach($node in $ast.FindAll({param($x) $x -is ($lang+'CommandAst' -as [type]) -and "$($x.GetCommandName())" -match '^(?i)(?:Move-Item|mv|move|mi|Copy-Item|cp|copy|cpi)$'},$true)){
    $info=(Microsoft.PowerShell.Core\Get-Command $(if($node.GetCommandName() -match '^(?i)m'){'Move-Item'}else{'Copy-Item'}) -CommandType Cmdlet).Parameters.Values
    $named=@{};$free=[Collections.Generic.List[object]]::new();$items=$node.CommandElements;$known=$true
    for($i=1;$i -lt $items.Count -and $known;$i++){
      $item=$items[$i]
      if($item -isnot ($lang+'CommandParameterAst' -as [type])){if($item.Splatted){$known=$false};$free.Add($item);continue}
      $asked=$item.ParameterName
      $fit=@($info|Microsoft.PowerShell.Core\Where-Object{$_.Name -eq $asked -or $_.Aliases -contains $asked})
      if(!$fit.Count){$fit=@($info|Microsoft.PowerShell.Core\Where-Object{$_.Name -like "$asked*"})}
      if($fit.Count -ne 1){$known=$false}
      elseif($item.Argument){$named[$fit[0].Name]=$item.Argument}
      elseif(!$fit[0].SwitchParameter){$i++;if($i -lt $items.Count){$named[$fit[0].Name]=$items[$i]}else{$known=$false}}
    }
    if(!$known){continue}
    $from=if($named.LiteralPath){$named.LiteralPath}else{$named.Path}
    if(!$from -and $free.Count){$from=$free[0];$free.RemoveAt(0)}
    $to=if($named.Destination){$named.Destination}elseif($free.Count){$free[0];$free.RemoveAt(0)}
    if(!$to -or $free.Count -or $to -is ($lang+'ArrayLiteralAst' -as [type])){continue}
    $piped=!$from -and $node.Parent.PipelineElements.Count -gt 1
    $source=if($from -and (& $calm $from)){$from.Extent.Text}else{'$null'}
    @{At=$to.Extent.EndOffset;Text=" $source `$$piped)"};@{At=$to.Extent.StartOffset;Text='(gemma-folder '}
  }
  foreach($edit in @($edits|Microsoft.PowerShell.Utility\Sort-Object {$_.At} -Descending)){if($edit){$body=$body.Insert($edit.At,$edit.Text)}}
  $body
}
