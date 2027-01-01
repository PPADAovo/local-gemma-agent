# 스킬의 Python 도구를 실행합니다. 필요한 라이브러리는 스크립트 맨 위 "# /// script" 칸에 적혀 있습니다.
# 사용: & '<스킬폴더>\..\_공통\py.ps1' '<스킬폴더>\<도구>.py' <동작> <인자...>
#       코드를 바로 실행: & '…\py.ps1' -c '코드'  또는  @'…'@ | & '…\py.ps1' -   (널리 쓰는 라이브러리는 import만 하면 uv가 갖춥니다)
#  1) uv가 있으면 uv로 실행 → 필요한 라이브러리를 알아서 받아 씁니다(처음 한 번만 인터넷 필요).
#  2) uv가 없으면 이 PC의 Python으로 실행 → 라이브러리가 없으면 설치 명령을 알려 줍니다.
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$env:PYTHONUTF8='1'
$env:PYTHONIOENCODING='utf-8'
if($args.Count -lt 1){Write-Output '오류: 실행할 .py 파일을 주세요.';exit 2}
$script=[string]$args[0]
$rest=@()
if($args.Count -gt 1){$rest=@($args[1..($args.Count-1)] | ForEach-Object {[string]$_})}
# 파일 대신 코드를 바로 받으면 임시 파일로 저장해 실행합니다. 예전에는 "도구 파일이 없습니다: -c"로 한 걸음씩 버렸습니다(2026-12-23).
$made=$null
if($script -ceq '-c' -or $script -eq '-'){
  if($script -eq '-'){$code=@($input) -join "`n"}else{$code='';if($rest.Count){$code=$rest[0];$rest=@($rest | Select-Object -Skip 1)}}
  if(!$code.Trim()){Write-Output '오류: 실행할 코드가 비어 있습니다.';exit 2}
  $made=Join-Path ([IO.Path]::GetTempPath()) ('ppada-'+[Guid]::NewGuid().ToString('N')+'.py')
  [IO.File]::WriteAllText($made,$code,(New-Object Text.UTF8Encoding $false));$script=$made
}
function Finish-Python([int]$exit){if($made){Remove-Item -LiteralPath $made -Force -ErrorAction SilentlyContinue};exit $exit}
if(!(Test-Path -LiteralPath $script)){Write-Output "오류: 도구 파일이 없습니다: $script";exit 2}

$uv=$null
foreach($candidate in @((Join-Path $env:USERPROFILE '.local\bin\uv.exe'),(Join-Path $env:USERPROFILE '.cargo\bin\uv.exe'))){
  if(Test-Path -LiteralPath $candidate){$uv=$candidate;break}
}
if(!$uv){$found=Get-Command uv -ErrorAction SilentlyContinue;if($found){$uv=$found.Source}}

if($uv){
  # 도구 파일은 필요한 라이브러리를 스스로 적어 둡니다. 그런 칸이 없는 코드는 import한 이름을 보고 갖춥니다.
  $with=@();$text=[IO.File]::ReadAllText((Resolve-Path -LiteralPath $script).ProviderPath)
  if($text -notmatch '(?m)^# /// script'){
    $parts=@{openpyxl='openpyxl';pandas='pandas';PIL='pillow';numpy='numpy';matplotlib='matplotlib';docx='python-docx';pptx='python-pptx';pypdf='pypdf';pdfplumber='pdfplumber';reportlab='reportlab';bs4='beautifulsoup4';requests='requests';xlsxwriter='xlsxwriter';fitz='pymupdf'}
    foreach($name in $parts.Keys){if($text -cmatch "(?m)^[ \t]*(?:from|import)[ \t]+(?:[\w., \t]*,[ \t]*)?$name\b"){$with+=@('--with',$parts[$name])}}
    if($with -contains 'pandas' -and $with -notcontains 'openpyxl' -and $text -match '(?i)excel|\.xlsx'){$with+=@('--with','openpyxl')}
  }
  & $uv run --quiet @with --script $script @rest
  Finish-Python $LASTEXITCODE
}

# uv가 없을 때: Microsoft Store 바로가기(WindowsApps\python.exe)는 진짜 Python이 아니므로 건너뜁니다.
$python=$null
foreach($name in @('py','python','python3')){
  $cmd=Get-Command $name -ErrorAction SilentlyContinue
  if($cmd -and $cmd.Source -notmatch 'WindowsApps'){$python=$cmd.Source;break}
}
if(!$python){
  Write-Output '오류: Python과 uv를 찾지 못했습니다. 사용자 승인을 받아 run text=`winget install --id astral-sh.uv -e` 로 uv를 설치한 뒤 앱을 다시 켜야 합니다.'
  exit 3
}
& $python $script @rest
Finish-Python $LASTEXITCODE
