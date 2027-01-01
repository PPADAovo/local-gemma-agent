# 앱이 묻지 않고 실행하는 PowerShell 명령을 지켜보는 지킴이입니다(초안: 제미나이, 검토·수정: Claude, 2026-12-23).
# 앱(guarded-run.mjs)이 $ppadaPlan을 만든 뒤 이 글을 실행합니다. Windows PowerShell 5.1에서 돕니다.
#  1) 명령을 실행하지 않고 구문 나무(AST)로 먼저 훑습니다. 모르는 명령이 하나라도 있으면 아무것도 하지 않고 종료 코드 87로 끝냅니다. 앱은 그때만 승인을 묻습니다.
#  2) 파일을 쓰는 자리와 프로그램을 부르는 자리를 확인 함수로 감싸, 변수에 든 실제 값은 실행하는 순간에 봅니다.
#  3) 작업 폴더에 원래 있던 파일은 바꾸거나 지우기 전에 사본을 남깁니다(채팅의 "실행 취소"로 되돌림).
# 작업 폴더와 임시 폴더 밖을 바꾸거나 자료를 밖으로 보내려 하면 그 자리에서 멈춥니다.
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$OutputEncoding=[Text.UTF8Encoding]::new($false)
$PSDefaultParameterValues['*:Encoding']='utf8'
$ProgressPreference='SilentlyContinue'
$ErrorActionPreference='Stop'
$global:LASTEXITCODE=0

function pg-dirs($list){foreach($one in @($list)){if($one){[IO.Path]::GetFullPath([string]$one).TrimEnd('\')}}}
Set-Variable -Name pgState -Scope Global -Option Constant -Value @{
  Roots=@(pg-dirs $ppadaPlan.roots);Temps=@(pg-dirs $ppadaPlan.temps);Allow=@(pg-dirs $ppadaPlan.allow);Store=@(pg-dirs $ppadaPlan.store)[0]
  Tools=@(foreach($one in @($ppadaPlan.tools)){if($one){[IO.Path]::GetFullPath([IO.Path]::Combine([string]$ppadaPlan.skills,[string]$one))}})
  Kept=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  Programs=@('python','python3','pythonw','py','ffmpeg','ffprobe','tesseract','pdftotext','pdftoppm','pdfinfo','where.exe','findstr','whoami','hostname','chcp')
}

# ── 기록과 멈춤 ──
function pg-note([string]$file,$fields){
  [IO.File]::AppendAllText([IO.Path]::Combine($global:pgState.Store,$file),(Microsoft.PowerShell.Utility\ConvertTo-Json -InputObject $fields -Compress)+"`n",[Text.UTF8Encoding]::new($false))
}
# throw는 -ErrorAction SilentlyContinue에서 삼켜지고 exit은 "> 파일" 자리에서 오류로 바뀌므로, 프로세스를 바로 끝냅니다.
function pg-stop([string]$kind,[string]$target){
  $target="$target" -replace '\|','/' -replace '\]\]','] ]' -replace '[\r\n\t]+',' '
  if($target.Length -gt 300){$target=$target.Substring(0,300)}
  try{pg-note '막음.jsonl' @{kind=$kind;target=$target}}catch{}
  [Console]::Error.WriteLine("[[PPADA-확인필요|$kind|$target]]")
  [Console]::Out.Flush();[Environment]::Exit(87)
}

# ── 경로 ──
# $how: 'net'이면 .NET 호출이라 .NET의 현재 폴더를 기준으로 봅니다.
function pg-full([string]$text,[string]$how){
  $text=$text.Trim().Trim('"') -replace '^(?i)(?:Microsoft\.PowerShell\.Core\\)?FileSystem::',''
  if($text -match '(?i)^(?:\\\\[.?]\\)?NUL$'){return 'NUL'}
  if($text -match '^[A-Za-z][\w+.-]+:'){return $text}
  if($how -ne 'net' -and $text -match '^~(?=$|[\\/])'){$text=$HOME+$text.Substring(1)}
  $base=if($how -eq 'net'){[Environment]::CurrentDirectory}else{$ExecutionContext.SessionState.Path.CurrentFileSystemLocation.ProviderPath}
  [IO.Path]::GetFullPath([IO.Path]::Combine($base,$text)).TrimEnd('\')
}
function pg-under([string]$full,$bases){
  foreach($base in @($bases)){if($base -and ($full -eq $base -or $full.StartsWith($base+'\',[StringComparison]::OrdinalIgnoreCase))){return $true}}
  $false
}
function pg-zone([string]$full){
  $state=$global:pgState
  if(pg-under $full $state.Store){return 'store'}
  if($state.Roots -contains $full){return 'rootself'}
  if((pg-under $full $state.Roots) -or (pg-under $full $state.Allow)){return 'root'}
  if(pg-under $full $state.Temps){return 'temp'}
  'outside'
}
# 배열과 와일드카드를 실제 경로로 풉니다. 아직 없는 와일드카드면 그 폴더를 봅니다.
function pg-paths($value,[string]$how){
  foreach($one in @($value)){
    if($null -eq $one){continue}
    $text=if($one -is [IO.FileSystemInfo]){$one.FullName}elseif($one -is [Management.Automation.PathInfo]){$one.ProviderPath}else{[string]$one}
    if(!$text.Trim()){continue}
    if($how -ne 'net' -and [Management.Automation.WildcardPattern]::ContainsWildcardCharacters($text) -and !(Microsoft.PowerShell.Management\Test-Path -LiteralPath $text)){
      $found=@(Microsoft.PowerShell.Management\Get-Item -Path $text -Force -ErrorAction SilentlyContinue)
      if($found.Count){foreach($item in $found){if($item -is [IO.FileSystemInfo]){$item.FullName}else{[string]$item.PSPath}}}
      else{$parent=$text -replace '[^\\/]*$','';pg-full $(if($parent){$parent}else{'.'}) $how}
    }else{pg-full $text $how}
  }
}

# ── 사본 ──
function pg-copyname([string]$full){
  $name=[IO.Path]::GetFileName($full);if($name.Length -gt 80){$name=$name.Substring($name.Length-80)}
  [IO.Path]::Combine($global:pgState.Store,'ps-'+[Guid]::NewGuid().ToString('N').Substring(0,8)+'-'+$name)
}
function pg-keep([string]$full,[string]$act){
  if(!$global:pgState.Kept.Add($full)){return}
  if(![IO.File]::Exists($full)){
    if($act -ne 'delete' -and ![IO.Directory]::Exists($full)){pg-note '기록.jsonl' @{act='create';path=$full}}
    return
  }
  if([IO.FileInfo]::new($full).Length -gt 500MB){pg-stop $act "$full (너무 커서 되돌릴 사본을 만들 수 없음)"}
  $copy=pg-copyname $full
  [IO.File]::Copy($full,$copy,$true)
  pg-note '기록.jsonl' @{act=$act;path=$full;copy=$copy}
}
# 이미 있는 폴더 안에 복사하거나 푸는 일이면, 그 폴더의 파일 몇십 개까지는 미리 사본을 떠 둡니다(바뀌지 않은 사본은 앱이 버립니다).
function pg-keepfolder([string]$folder){
  $files=@([IO.DirectoryInfo]::new($folder).GetFiles())
  if($files.Count -gt 60 -or ($files|Microsoft.PowerShell.Utility\Measure-Object -Property Length -Sum).Sum -gt 200MB){return}
  foreach($file in $files){pg-keep $file.FullName 'write'}
}

# ── 실행하는 순간에 확인하는 함수 ──
# $source: 복사하거나 옮길 원본. 대상이 이미 있는 폴더면 그 안에 생길 파일을 알아내는 데 씁니다.
# $into: 'one'(원본을 앎)·'piped'(파이프로 받음)이면 옮기기·복사하기라서, 폴더로 쓸 이름이 아직 없으면 먼저 만듭니다(folder-target.ps1).
function pg-write($value,[string]$how,$source,[string]$into){
  foreach($full in @(pg-paths $value $how)){
    if($full -eq 'NUL'){continue}
    $zone=pg-zone $full
    if($zone -eq 'outside' -or $zone -eq 'store'){pg-stop 'write' $full}
    if($into){$null=gemma-folder $value $source ($into -eq 'piped')}
    if($zone -eq 'temp'){continue}
    if(![IO.Directory]::Exists($full)){pg-keep $full 'write'}
    elseif($null -ne $source){foreach($from in @(pg-paths $source '')){if([IO.File]::Exists($from)){pg-keep ([IO.Path]::Combine($full,[IO.Path]::GetFileName($from))) 'write'}}}
    elseif($how -ne 'new'){pg-keepfolder $full}
  }
  ,$value
}
function pg-gone($value,[string]$how){
  foreach($full in @(pg-paths $value $how)){
    $zone=pg-zone $full
    if($zone -ne 'root' -and $zone -ne 'temp'){pg-stop 'delete' $full}
    if($zone -eq 'temp'){continue}
    if([IO.Directory]::Exists($full)){pg-note '기록.jsonl' @{act='rename';path=$full}}else{pg-keep $full 'delete'}
  }
  ,$value
}
# 이름 바꾸기: 새 이름은 원래 파일이 있는 폴더 안의 이름입니다.
function pg-newname($value,$source){
  $from=@(pg-paths $source '')
  if($from.Count -eq 1 -and $value -isnot [scriptblock]){$null=pg-write ([IO.Path]::Combine([IO.Path]::GetDirectoryName($from[0]),[string]$value)) 'net'}
  ,$value
}
function pg-knows([string]$name){
  $name=$name.Trim().Trim('"')
  $leaf=($name -split '[\\/]')[-1]
  if($global:pgState.Programs -contains $leaf -or $global:pgState.Programs -contains ($leaf -replace '(?i)\.(?:exe|com)$','') -or $leaf -match '(?i)^python3?(?:\.\d+)?(?:\.exe)?$'){return $true}
  if($name -match '[\\/]'){try{return $global:pgState.Tools -contains (pg-full $name '')}catch{}}
  $false
}
function pg-program($value){
  if($value -is [scriptblock]){return $value}
  $name=if($value -is [Management.Automation.CommandInfo]){if($value.CommandType -in 'Application','ExternalScript'){$value.Path}else{$value.Name}}else{[string]$value}
  if(!(pg-knows $name)){pg-stop 'run' $name}
  $value
}

# 지우기: 임시 폴더는 그대로 지우고, 작업 폴더의 것은 지우는 대신 보관 폴더로 옮깁니다.
function Remove-Item{
  [CmdletBinding(DefaultParameterSetName='Path',SupportsShouldProcess=$true)]
  param(
    [Parameter(ParameterSetName='Path',Mandatory=$true,Position=0,ValueFromPipeline=$true,ValueFromPipelineByPropertyName=$true)][string[]]$Path,
    [Parameter(ParameterSetName='LiteralPath',Mandatory=$true,ValueFromPipelineByPropertyName=$true)][Alias('PSPath')][string[]]$LiteralPath,
    [string]$Filter,[string[]]$Include,[string[]]$Exclude,[switch]$Recurse,[switch]$Force)
  process{
    $literal=$PSCmdlet.ParameterSetName -eq 'LiteralPath'
    $rest=@{};$pick=@{}
    foreach($key in $PSBoundParameters.Keys){
      if($key -eq 'Filter' -or $key -eq 'Include' -or $key -eq 'Exclude'){$pick[$key]=$PSBoundParameters[$key]}
      elseif($key -ne 'Path' -and $key -ne 'LiteralPath'){$rest[$key]=$PSBoundParameters[$key]}
    }
    foreach($one in $(if($literal){$LiteralPath}else{$Path})){
      $at=if($literal){@{LiteralPath=$one}}else{@{Path=$one}}
      if($one -match '^(?i)(?:Env|Variable):'){Microsoft.PowerShell.Management\Remove-Item @at @pick @rest;continue}
      $items=@(if($Recurse -and $pick.Count){Microsoft.PowerShell.Management\Get-ChildItem @at @pick -Recurse -Force:$Force -ErrorAction SilentlyContinue}
        else{Microsoft.PowerShell.Management\Get-Item @at @pick -Force:$Force -ErrorAction SilentlyContinue})
      if(!$items.Count){
        # 대상이 정말 없을 때만 원래 명령에 넘겨 원래와 같은 오류가 나게 합니다.
        if(!$pick.Count -and !(Microsoft.PowerShell.Management\Test-Path @at)){Microsoft.PowerShell.Management\Remove-Item @at @rest}
        elseif(!$pick.Count){Write-Error -Message "지우지 못했습니다(숨김 파일이면 -Force가 필요합니다): $one" -Category PermissionDenied}
        continue
      }
      foreach($item in $items){
        if($item -isnot [IO.FileSystemInfo]){pg-stop 'delete' $one}
        $full=$item.FullName.TrimEnd('\');$zone=pg-zone $full;$folder=$item -is [IO.DirectoryInfo]
        if(![IO.File]::Exists($full) -and ![IO.Directory]::Exists($full)){continue} # 부모 폴더와 함께 이미 옮겨짐
        if($zone -ne 'root' -and $zone -ne 'temp'){pg-stop 'delete' $full}
        $link=[bool]($item.Attributes -band [IO.FileAttributes]::ReparsePoint)
        $locked=!$Force -and ($item.Attributes -band ([IO.FileAttributes]::ReadOnly -bor [IO.FileAttributes]::Hidden))
        if($zone -eq 'temp' -or $locked -or ($folder -and !$link -and !$Recurse -and $item.GetFileSystemInfos().Count)){
          Microsoft.PowerShell.Management\Remove-Item -LiteralPath $full @rest;continue
        }
        if(!$PSCmdlet.ShouldProcess($full)){continue}
        $made=$global:pgState.Kept.Contains($full)
        $copy=pg-copyname $full
        if([IO.Path]::GetPathRoot($full) -eq [IO.Path]::GetPathRoot($copy)){if($folder){[IO.Directory]::Move($full,$copy)}else{[IO.File]::Move($full,$copy)}}
        else{
          Microsoft.PowerShell.Management\Copy-Item -LiteralPath $full -Destination $copy -Recurse -Force
          Microsoft.PowerShell.Management\Remove-Item -LiteralPath $full -Recurse -Force
        }
        if(!$made){$null=$global:pgState.Kept.Add($full);pg-note '기록.jsonl' @{act=$(if($folder){'delete-folder'}else{'delete'});path=$full;copy=$copy}}
      }
    }
  }
}

# 웹: 공개 주소를 읽는 것(GET·HEAD)만 합니다.
function pg-web($bound){
  foreach($name in 'Body','InFile','Credential','UseDefaultCredentials','Certificate','CertificateThumbprint','Proxy','ProxyCredential','ProxyUseDefaultCredentials','WebSession','TransferEncoding'){
    if($bound.ContainsKey($name)){pg-stop 'network' "웹 요청의 -$name"}
  }
  if($bound.ContainsKey('Method') -and "$($bound.Method)" -notin 'Get','Head','Default'){pg-stop 'network' "자료 보내기($($bound.Method)) $($bound.Uri)"}
  if($bound.ContainsKey('Headers')){foreach($name in $bound.Headers.Keys){if("$name" -notin 'User-Agent','Accept','Accept-Language','Accept-Encoding','Referer','Cache-Control'){pg-stop 'network' "웹 요청 머리글 $name"}}}
  $address=$null
  if(![Uri]::TryCreate("$($bound.Uri)",[UriKind]::Absolute,[ref]$address) -or $address.Scheme -notin 'http','https' -or $address.UserInfo){pg-stop 'network' "$($bound.Uri)"}
  try{$found=@([Net.Dns]::GetHostAddresses($address.DnsSafeHost))}catch{$found=@()} # 이름을 못 찾으면 원래 명령이 오류를 냅니다.
  foreach($ip in $found){
    $b=$ip.GetAddressBytes()
    $inside=if($b.Length -eq 4){$b[0] -in 0,10,127 -or $b[0] -ge 224 -or ($b[0] -eq 172 -and $b[1] -ge 16 -and $b[1] -le 31) -or ($b[0] -eq 192 -and $b[1] -eq 168) -or ($b[0] -eq 169 -and $b[1] -eq 254) -or ($b[0] -eq 100 -and $b[1] -ge 64 -and $b[1] -le 127)}
      else{[Net.IPAddress]::IsLoopback($ip) -or $ip.IsIPv6LinkLocal -or $ip.IsIPv6SiteLocal -or $ip.IsIPv6Multicast -or ($b[0] -band 254) -eq 252 -or "$ip" -eq '::'}
    if($inside){pg-stop 'network' "$address (이 PC나 집 안 네트워크)"}
  }
  if($bound.ContainsKey('OutFile')){$null=pg-write $bound.OutFile ''}
  $bound['UseBasicParsing']=[switch]$true
}
function pg-webparameters([string]$name){
  $all=[Management.Automation.RuntimeDefinedParameterDictionary]::new()
  $common=@([Management.Automation.Cmdlet]::CommonParameters)+@([Management.Automation.Cmdlet]::OptionalCommonParameters)
  foreach($one in (Microsoft.PowerShell.Core\Get-Command -Name $name -CommandType Cmdlet).Parameters.Values){
    if($common -notcontains $one.Name){$all.Add($one.Name,[Management.Automation.RuntimeDefinedParameter]::new($one.Name,$one.ParameterType,$one.Attributes))}
  }
  $all
}
function Invoke-WebRequest{
  [CmdletBinding()]param()
  dynamicparam{pg-webparameters 'Microsoft.PowerShell.Utility\Invoke-WebRequest'}
  process{$bound=@{};foreach($key in $PSBoundParameters.Keys){$bound[$key]=$PSBoundParameters[$key]};pg-web $bound;Microsoft.PowerShell.Utility\Invoke-WebRequest @bound}
}
function Invoke-RestMethod{
  [CmdletBinding()]param()
  dynamicparam{pg-webparameters 'Microsoft.PowerShell.Utility\Invoke-RestMethod'}
  process{$bound=@{};foreach($key in $PSBoundParameters.Keys){$bound[$key]=$PSBoundParameters[$key]};pg-web $bound;Microsoft.PowerShell.Utility\Invoke-RestMethod @bound}
}

# ── 실행하기 전에 훑기 ──
$pgBody=[string]$ppadaPlan.command
$pgTokens=$null;$pgErrors=$null
$pgAst=[Management.Automation.Language.Parser]::ParseInput($pgBody,[ref]$pgTokens,[ref]$pgErrors)
if($pgErrors.Count){[Console]::Error.WriteLine("구문 오류($($pgErrors[0].Extent.StartLineNumber)번째 줄): $($pgErrors[0].Message)");exit 1}
$pgEdits=[Collections.Generic.List[object]]::new()
if($pgBody.Contains('2>&1')){foreach($edit in (Get-GemmaNativeEdits $pgAst)){$pgEdits.Add($edit)}}
$pgLang='System.Management.Automation.Language.'
function pg-find([string]$type){$kind=($pgLang+$type) -as [type];,@($pgAst.FindAll({param($node)$node -is $kind}.GetNewClosure(),$true))}
# 원래 글의 앞뒤에 글을 끼워 넣어 감쌉니다. 따옴표 없는 낱말은 따옴표를 붙입니다.
function pg-wrap($node,[string]$name,[string]$tail){
  $open="($name (";$close=")$tail)"
  if($node.PSObject.Properties['StringConstantType'] -and "$($node.StringConstantType)" -eq 'BareWord'){
    $text=$node.Extent.Text
    if($text -match '["`]'){pg-stop 'ask' "따옴표가 섞인 이름: $text"}
    if($node -is [Management.Automation.Language.ExpandableStringExpressionAst]){$open+='"';$close='"'+$close}
    else{if($text.Contains("'")){pg-stop 'ask' "따옴표가 섞인 이름: $text"};$open+="'";$close="'"+$close}
  }
  $pgEdits.Add(@{At=$node.Extent.StartOffset;Kind=2;Far=-$node.Extent.EndOffset;Text=$open})
  $pgEdits.Add(@{At=$node.Extent.EndOffset;Kind=0;Far=-$node.Extent.StartOffset;Text=$close})
}
# 인자를 파라미터 이름별로 나눕니다. 모르는 파라미터, @x처럼 묶어 넘긴 인자, 남는 인자가 있으면 $null을 돌려줍니다(그러면 승인을 묻습니다).
function pg-bind($node,[string]$name,[string[]]$order){
  $command=@(Microsoft.PowerShell.Core\Get-Command -Name $name -ErrorAction SilentlyContinue)[0]
  if(!$command){return $null}
  $switches=@{};$values=@{}
  foreach($one in $command.Parameters.Values){foreach($label in @($one.Name)+@($one.Aliases)){if($one.SwitchParameter){$switches[$label]=$one.Name}else{$values[$label]=$one.Name}}}
  # 폴더 종류에 따라 붙는 파라미터(정적 목록에 없을 수 있음)
  foreach($label in 'Encoding','Stream','Delimiter'){if(!$values.ContainsKey($label)){$values[$label]=$label}}
  foreach($label in 'NoNewline','Raw','Force'){if(!$switches.ContainsKey($label)){$switches[$label]=$label}}
  $out=@{};$free=[Collections.Generic.List[object]]::new();$items=$node.CommandElements
  for($i=1;$i -lt $items.Count;$i++){
    $item=$items[$i]
    if($item -is [Management.Automation.Language.CommandParameterAst]){
      $asked=$item.ParameterName
      $key=if($switches.ContainsKey($asked)){$switches[$asked]}elseif($values.ContainsKey($asked)){$values[$asked]}else{
        $near=@(@($switches.Values)+@($values.Values)|Microsoft.PowerShell.Core\Where-Object{$_ -like "$asked*"}|Microsoft.PowerShell.Utility\Select-Object -Unique)
        if($near.Count -eq 1){$near[0]}else{$null}}
      if(!$key){return $null}
      if($item.Argument){$out[$key]=$item.Argument}
      elseif($switches.ContainsKey($key)){$out[$key]=$true}
      elseif($i+1 -lt $items.Count){$i++;$out[$key]=$items[$i]}
      else{return $null}
    }elseif($item -is [Management.Automation.Language.VariableExpressionAst] -and $item.Splatted){return $null}
    else{$free.Add($item)}
  }
  foreach($one in $order){
    if(!$free.Count){break}
    if($out.ContainsKey($one) -or ($one -in 'Path','FilePath' -and $out.ContainsKey('LiteralPath'))){continue}
    $out[$one]=$free[0];$free.RemoveAt(0)
  }
  if($free.Count){return $null}
  $out
}
# 두 번 읽어도 값이 같은 단순한 인자(글자, 변수, 속성)면 그 글을, 아니면 $null을 돌려줍니다.
function pg-simple($node){
  if($node -is [Management.Automation.Language.ArrayLiteralAst]){
    $parts=@(foreach($one in $node.Elements){$text=pg-simple $one;if(!$text){return $null};$text});return ($parts -join ',')
  }
  if($node -is [Management.Automation.Language.VariableExpressionAst]){return $node.Extent.Text}
  if($node -is [Management.Automation.Language.MemberExpressionAst] -and $node -isnot [Management.Automation.Language.InvokeMemberExpressionAst]){return "($($node.Extent.Text))"}
  if($node -is [Management.Automation.Language.StringConstantExpressionAst]){return "'"+$node.Value.Replace("'","''")+"'"}
  if($node -is [Management.Automation.Language.ExpandableStringExpressionAst] -and "$($node.StringConstantType)" -eq 'DoubleQuoted'){return $node.Extent.Text}
  $null
}
$pgWrites=@{ # 이름 → 위치 인자의 순서, 확인할 인자
  'Set-Content'=@('Path','Value'),@('Path','LiteralPath');'Add-Content'=@('Path','Value'),@('Path','LiteralPath');'Clear-Content'=@('Path'),@('Path','LiteralPath')
  'Out-File'=@('FilePath','Encoding'),@('FilePath','LiteralPath');'Export-Csv'=@('Path','Delimiter'),@('Path','LiteralPath');'Export-Clixml'=@('Path'),@('Path','LiteralPath')
  'Tee-Object'=@('FilePath'),@('FilePath','LiteralPath');'Copy-Item'=@('Path','Destination'),@('Destination')
  'Compress-Archive'=@('Path','DestinationPath'),@('DestinationPath');'Expand-Archive'=@('Path','DestinationPath'),@('DestinationPath')
  'New-Item'=@('Path'),@('Path','Name');'mkdir'=@('Path'),@('Path','Name')
}
$pgReads='^(?i)(?:Get-(?!Credential$)\w+|Select-(?:Object|String|Xml)|Where-Object|ForEach-Object|Sort-Object|Group-Object|Measure-(?:Object|Command)|Format-(?:Table|List|Wide|Custom|Hex)|ConvertTo-\w+|ConvertFrom-\w+|Compare-Object|Test-Path|Resolve-Path|Split-Path|Join-Path|Convert-Path|Import-Csv|Import-Clixml|Write-(?:Output|Host|Error|Warning|Verbose|Debug|Information|Progress)|Out-(?:String|Null|Host|Default)|(?:Set|Push|Pop)-Location|(?:New|Set)-Variable|Clear-Host|New-TimeSpan|New-Guid|Start-Sleep|Set-StrictMode|Remove-Item|Invoke-WebRequest|Invoke-RestMethod)$'
$pgBadMethods='^(?i)(?:Delete|MoveTo|CopyTo|Kill|SaveAs|SaveAs2|SaveCopyAs|ExportAsFixedFormat|Download\w+|Upload\w+|OpenWrite|AppendText|CreateText|CreateSubdirectory|InvokeScript|NewScriptBlock|ShellExecute|Exec|Run|SetAccessControl|Encrypt|SetValue|DeleteValue|DeleteSubKey\w*)$'
$pgTypes='^(?i)(?:System\.)?(?:Math|String|Convert|DateTime|DateTimeOffset|TimeSpan|TimeZoneInfo|RegularExpressions\.Regex|Regex|Text\.[\w.]+|Guid|Array|Enum|Version|Uri|Random|Object|Collections\.[\w.]+|Linq\.Enumerable|Globalization\.[\w.]+|Drawing\.[\w.]+|Net\.WebUtility|Web\.HttpUtility|IO\.(?:Path|StringReader|StreamReader|StringWriter|MemoryStream|BinaryReader|FileInfo|DirectoryInfo|SearchOption)|Xml\.XmlDocument|Xml\.Linq\.\w+|Data\.\w+|Console|BitConverter|Buffer|Security\.Cryptography\.\w+|Diagnostics\.Stopwatch|psobject|pscustomobject|Management\.Automation\.PSObject|S?Byte|U?Int(?:16|32|64)?|u?long|u?short|Single|Double|Decimal|Float|Bool(?:ean)?|Char|bigint|Numerics\.\w+|hashtable|ordered)$'
$pgArrayType='^(?i)[\w.]+\[[\s,]*\]$'
$pgOwn=@('pg-dirs','pg-note','pg-stop','pg-full','pg-under','pg-zone','pg-paths','pg-copyname','pg-keep','pg-keepfolder','pg-write','pg-gone','pg-newname','pg-knows','pg-program','pg-web','pg-webparameters','pg-simple','pg-bind','pg-wrap','pg-find','pg-typeok','gemma-folder','gemma-folders','Remove-Item','Invoke-WebRequest','Invoke-RestMethod')
function pg-typeok([string]$name){$plain=$name -replace '`\d+','' -replace '\[.*\]$','';$name -match $pgArrayType -or $plain -match $pgTypes}

$pgFunctions=@(foreach($node in (pg-find 'FunctionDefinitionAst')){
  $name=$node.Name -replace '^(?i)(?:global|script|local|private):',''
  if($pgOwn -contains $name -or $name -match '^(?i)(?:rm|del|ri|rd|rmdir|erase|iwr|curl|wget|irm)$'){pg-stop 'ask' "앱이 지키는 명령을 다시 정의함: $name"}
  $name
})
foreach($node in (pg-find 'VariableExpressionAst')){if($node.VariablePath.UserPath -match '^(?i)(?:\w+:)?(?:pg(?:State|Ast|Body|Edits|Lang|Own|Reads|Types|Writes)|ppadaPlan)$'){pg-stop 'ask' '앱의 지킴이 변수'}}
foreach($node in (pg-find 'AssignmentStatementAst')){
  foreach($left in $node.Left.FindAll({param($one)$one -is [Management.Automation.Language.VariableExpressionAst]},$true)){
    $path=$left.VariablePath
    if($path.IsDriveQualified -and ($path.DriveName -ne 'env' -and $path.DriveName -ne 'variable' -or $path.UserPath -match '^(?i)env:(?:PYTHON(?:PATH|HOME|SAFEPATH)|PPADA_)')){pg-stop 'ask' "환경이나 함수 바꾸기: $($path.UserPath)"}
  }
}
foreach($node in (pg-find 'FileRedirectionAst')){
  if($node.Location -is [Management.Automation.Language.VariableExpressionAst] -and $node.Location.VariablePath.UserPath -eq 'null'){continue}
  pg-wrap $node.Location 'pg-write' " ''"
}
foreach($node in (pg-find 'UsingStatementAst')){pg-stop 'ask' '다른 모듈 불러오기(using)'}

foreach($node in (pg-find 'CommandAst')){
  $said=$node.GetCommandName();$items=$node.CommandElements
  $words=@(for($i=1;$i -lt $items.Count;$i++){$items[$i].Extent.Text.Trim('"',"'")})
  $isolated=@($words|Microsoft.PowerShell.Core\Where-Object{$_ -cmatch '^-[a-zA-Z]{0,3}[IES][a-zA-Z]{0,3}$'}).Count
  if(!$said){
    if($isolated){pg-stop 'ask' '파이썬 옵션(-I -E -S)'}
    pg-wrap $items[0] 'pg-program' ''
    continue
  }
  if($pgFunctions -contains $said){continue}
  $name=$said
  for($i=0;$i -lt 5;$i++){$alias=$ExecutionContext.InvokeCommand.GetCommand($name,[Management.Automation.CommandTypes]::Alias);if(!$alias){break};$name=$alias.Definition}
  $leaf=($name -split '[\\/]')[-1] -replace '(?i)\.(?:exe|com)$',''
  if($name -match $pgReads){
    if($name -in 'Set-Variable','New-Variable' -and $node.Extent.Text -match '(?i)\bpg|ppadaPlan'){pg-stop 'ask' '앱의 지킴이 변수'}
    if($name -eq 'ForEach-Object' -and $words.Count -and $words[0] -match $pgBadMethods){pg-stop 'ask' "한꺼번에 $($words[0]) 부르기"}
    continue
  }
  if($pgWrites.ContainsKey($name)){
    $bound=pg-bind $node $name $pgWrites[$name][0]
    if(!$bound){pg-stop 'ask' "저장할 곳을 알 수 없음: $($node.Extent.Text)"}
    $target=$null;foreach($one in $pgWrites[$name][1]){if($bound.ContainsKey($one)){$target=$bound[$one];break}}
    if($name -eq 'Tee-Object' -and !$target -and $bound.ContainsKey('Variable')){continue}
    if($name -in 'New-Item','mkdir'){
      if($bound.ContainsKey('ItemType') -and $bound.ItemType.Extent.Text.Trim('"',"'") -notmatch '^(?i)(?:File|Directory|f|d|dir)$' -or ($bound.ContainsKey('Path') -and $bound.ContainsKey('Name'))){pg-stop 'ask' "만들 것을 알 수 없음: $($node.Extent.Text)"}
      if($target){pg-wrap $target 'pg-write' " 'new'";continue}
    }
    if(!$target){pg-stop 'ask' "저장할 곳을 알 수 없음: $($node.Extent.Text)"}
    $source=if($name -eq 'Copy-Item'){pg-simple $(if($bound.ContainsKey('Path')){$bound.Path}else{$bound.LiteralPath})}
    $into=if($name -eq 'Copy-Item'){if($bound.ContainsKey('Path') -or $bound.ContainsKey('LiteralPath')){" 'one'"}else{" 'piped'"}}
    pg-wrap $target 'pg-write' $(if($source){" '' ($source)$into"}elseif($into){" '' `$null$into"}else{" ''"})
    continue
  }
  if($name -eq 'Move-Item' -or $name -eq 'Rename-Item'){
    $to=if($name -eq 'Move-Item'){'Destination'}else{'NewName'}
    $bound=pg-bind $node $name @('Path',$to)
    $from=if($bound){if($bound.ContainsKey('Path')){$bound.Path}else{$bound.LiteralPath}}
    if(!$from -or !$bound.ContainsKey($to)){pg-stop 'ask' "옮길 파일을 알 수 없음: $($node.Extent.Text)"}
    pg-wrap $from 'pg-gone' " ''"
    $source=pg-simple $from
    if($to -eq 'Destination'){pg-wrap $bound.Destination 'pg-write' $(if($source){" '' ($source) 'one'"}else{" '' `$null 'one'"})}
    elseif($source){pg-wrap $bound.NewName 'pg-newname' " ($source)"}
    continue
  }
  if($name -eq 'New-Object'){
    $bound=pg-bind $node $name @('TypeName','ArgumentList')
    $type=if($bound -and $bound.TypeName -is [Management.Automation.Language.StringConstantExpressionAst]){$bound.TypeName.Value}else{''}
    if($type -match '^(?i)(?:System\.)?IO\.(?:StreamWriter|FileStream)$' -and $bound.ArgumentList){
      $first=$bound.ArgumentList;if($first -is [Management.Automation.Language.ParenExpressionAst] -and $first.Pipeline.PipelineElements.Count -eq 1){$inner=$first.Pipeline.PipelineElements[0].Expression;if($inner -is [Management.Automation.Language.ArrayLiteralAst]){$first=$inner}}
      if($first -is [Management.Automation.Language.ArrayLiteralAst]){$first=$first.Elements[0]}
      pg-wrap $first 'pg-write' " 'net'";continue
    }
    if($type -and !$bound.ContainsKey('ComObject') -and (pg-typeok $type)){continue}
    pg-stop 'ask' "만들 것을 확인할 수 없음: $($node.Extent.Text)"
  }
  if($name -eq 'Add-Type'){
    $bound=pg-bind $node $name @('TypeDefinition')
    if($bound -and $bound.ContainsKey('AssemblyName') -and !@($bound.Keys|Microsoft.PowerShell.Core\Where-Object{$_ -notin 'AssemblyName','ErrorAction','PassThru'}).Count){continue}
    pg-stop 'ask' '새 코드를 불러옴(Add-Type)'
  }
  if($leaf -match '^(?i)python'){$leaf='python'}
  $first=if($words.Count){$words[0]}else{''}
  if($leaf -in 'python','py' -and $isolated){pg-stop 'ask' '파이썬 옵션(-I -E -S)'}
  if($leaf -eq 'python' -or $leaf -eq 'py' -or (pg-knows $said)){continue}
  if($leaf -eq 'uv' -and $first -eq 'run' -and !$isolated){continue}
  if($leaf -eq 'git'){
    $at=0;while($at -lt $words.Count -and $words[$at] -like '-*'){$at+=if($words[$at] -cin '-C','-c'){2}else{1}}
    if($at -lt $words.Count -and $words[$at] -in 'status','diff','log','show','branch','rev-parse','ls-files','blame','add','commit','init','config'){continue}
  }
  if($leaf -eq 'node' -and $first -and !@($words|Microsoft.PowerShell.Core\Where-Object{$_ -cmatch '^(?:-e|-p|-pe|-r|--eval|--print|--require|--import)(?:=|$)'}).Count){continue}
  if($leaf -in 'npm','npm.cmd' -and $first -in 'test','run','install','ci','init','ls'){continue}
  if($leaf -in 'npx','npx.cmd' -and $first -eq 'tsc' -or $leaf -in 'tsc','tsc.cmd'){continue}
  pg-stop 'ask' "앱이 모르는 명령: $said $first"
}

foreach($node in (pg-find 'InvokeMemberExpressionAst')){
  $arguments=@($node.Arguments|Microsoft.PowerShell.Core\Where-Object{$_})
  if($node.Member -isnot [Management.Automation.Language.StringConstantExpressionAst]){pg-stop 'ask' "이름을 알 수 없는 호출: $($node.Extent.Text)"}
  $method=$node.Member.Value
  if(!$node.Static){
    if($method -match $pgBadMethods){pg-stop 'ask' "파일이나 프로그램을 직접 다루는 호출: .$method()"}
    if($method -eq 'Save' -and $arguments.Count){pg-wrap $arguments[0] 'pg-write' " 'net'"}
    continue
  }
  if($node.Expression -isnot [Management.Automation.Language.TypeExpressionAst]){pg-stop 'ask' "이름을 알 수 없는 호출: $($node.Extent.Text)"}
  $type=$node.Expression.TypeName.FullName;$short=$type -replace '^(?i)System\.',''
  if($short -eq 'IO.File'){
    if($method -match '^(?i)(?:ReadAll\w+|ReadLines|Exists|OpenRead|OpenText|Get\w+)$'){continue}
    if($method -match '^(?i)(?:WriteAll\w+|AppendAll\w+|Create|CreateText|OpenWrite|AppendText|Open)$' -and $arguments.Count){pg-wrap $arguments[0] 'pg-write' " 'net'";continue}
    if($method -eq 'Copy' -and $arguments.Count -ge 2){pg-wrap $arguments[1] 'pg-write' " 'net'";continue}
    if($method -eq 'Move' -and $arguments.Count -ge 2){pg-wrap $arguments[0] 'pg-gone' " 'net'";pg-wrap $arguments[1] 'pg-write' " 'net'";continue}
    if($method -eq 'Delete' -and $arguments.Count){pg-wrap $arguments[0] 'pg-gone' " 'net'";continue}
  }
  elseif($short -eq 'IO.Directory'){
    if($method -match '^(?i)(?:Exists|Get\w+|Enumerate\w+)$'){continue}
    if($method -eq 'CreateDirectory' -and $arguments.Count){pg-wrap $arguments[0] 'pg-write' " 'new'";continue}
  }
  elseif($short -match '^(?i)IO\.(?:StreamWriter|FileStream)$' -and $method -eq 'new' -and $arguments.Count){pg-wrap $arguments[0] 'pg-write' " 'net'";continue}
  elseif($short -eq 'IO.Compression.ZipFile'){
    if($method -eq 'OpenRead'){continue}
    if($method -in 'ExtractToDirectory','CreateFromDirectory' -and $arguments.Count -ge 2){pg-wrap $arguments[1] 'pg-write' " 'net'";continue}
  }
  elseif($short -eq 'Environment'){if($method -match '^(?i)(?:Get\w+|ExpandEnvironmentVariables)$'){continue}}
  elseif($short -eq 'Reflection.Assembly'){if($method -eq 'LoadWithPartialName'){continue}}
  elseif(pg-typeok $type){continue}
  pg-stop 'ask' "앱이 모르는 호출: [$type]::$method()"
}

# 문장마다 실패를 확인합니다(executor-safety.mjs의 powerShellCommand와 같은 규칙).
$pgGuard='; if(-not $?) { $gemmaFailureCode=$LASTEXITCODE; $global:LASTEXITCODE=0; $LASTEXITCODE=0; if($gemmaFailureCode){throw ("명령 실패: 종료 코드 "+$gemmaFailureCode)}; throw "PowerShell 명령 실패" }; if($LASTEXITCODE){$gemmaFailureCode=$LASTEXITCODE; $global:LASTEXITCODE=0; $LASTEXITCODE=0; throw ("프로그램 실패: 종료 코드 "+$gemmaFailureCode)};'
$pgSoft='; if($LASTEXITCODE){$gemmaFailureCode=$LASTEXITCODE; $global:LASTEXITCODE=0; $LASTEXITCODE=0; throw ("프로그램 실패: 종료 코드 "+$gemmaFailureCode)};'
$pgQuiet='(?i)-(?:ErrorAction|ea)\s*:?\s*(?:SilentlyContinue|Ignore|0)\b|2>\s*\$null'
foreach($node in (pg-find 'PipelineAst')+(pg-find 'AssignmentStatementAst')){
  if($node.Parent -isnot [Management.Automation.Language.NamedBlockAst] -and $node.Parent -isnot [Management.Automation.Language.StatementBlockAst]){continue}
  $pgEdits.Add(@{At=$node.Extent.EndOffset;Kind=1;Far=0;Text=$(if($node.Extent.Text -match $pgQuiet){$pgSoft}else{$pgGuard})})
}
# 앞에서부터 차례로 조립합니다. 같은 자리면 닫는 괄호(안쪽 먼저), 실패 확인, 여는 괄호(바깥 먼저) 순서입니다.
$pgText=[Text.StringBuilder]::new();$pgAt=0
foreach($edit in ($pgEdits|Microsoft.PowerShell.Utility\Sort-Object -Property @{Expression={$_.At}},@{Expression={$_.Kind}},@{Expression={$_.Far}})){
  $null=$pgText.Append($pgBody,$pgAt,$edit.At-$pgAt).Append($edit.Text);$pgAt=$edit.At
}
$null=$pgText.Append($pgBody,$pgAt,$pgBody.Length-$pgAt)
$global:LASTEXITCODE=0
try{& ([scriptblock]::Create($pgText.ToString()))}
catch{
  # 호스트에 맡기면 오류 글이 CLIXML로 나가고, 콘솔 없이 도는 실행에서는 한글이 깨집니다. 줄 번호는 원래 명령과 같습니다(끼워 넣은 글에 줄바꿈이 없음).
  [Console]::Error.WriteLine("$($_.Exception.Message)")
  $pgWhere=$_.InvocationInfo;$pgLines=$pgBody -split '\r?\n'
  if($pgWhere -and $pgWhere.Line -and $pgText.ToString().Contains($pgWhere.Line.Trim()) -and $pgWhere.ScriptLineNumber -le $pgLines.Count){[Console]::Error.WriteLine("위치: $($pgWhere.ScriptLineNumber)번째 줄: "+$pgLines[$pgWhere.ScriptLineNumber-1].Trim())}
  exit 1
}
if($LASTEXITCODE){exit $LASTEXITCODE}
