$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$OutputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=$OutputEncoding
$folder=Join-Path $env:TEMP ('screen-agent-'+[guid]::NewGuid())
[void](New-Item -ItemType Directory $folder)
$exe=Join-Path $folder 'ScreenEditor.exe'
$compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $compiler /nologo /codepage:65001 /target:winexe /utf8output "/out:$exe" (Join-Path $PSScriptRoot 'ScreenEditor.cs')
if ($LASTEXITCODE) {throw '시험 편집기 컴파일 실패'}
$expected='로컬 화면 검증 '+(Get-Random -Minimum 1000 -Maximum 9999)
$sandbox=Join-Path $folder 'app'
$cfg=Join-Path $folder 'LocalGemmaDesktop'
New-Item -ItemType Directory -Path $sandbox,$cfg | Out-Null
Get-ChildItem -LiteralPath $root -File | Where-Object {$_.Extension -in '.mjs','.ps1'} | Copy-Item -Destination $sandbox
foreach($part in 'app-adapters','document-recovery'){Copy-Item -LiteralPath (Join-Path $root $part) -Recurse -Destination $sandbox}
$settings=@{brain='local';model='gemma4:12b';localFirst=$true;externalFallback=$false;memoryEnabled=$false;webEnabled=$false;showOverlay=$false;toolAllow=@('look','click','type','reply')}
[IO.File]::WriteAllText((Join-Path $cfg 'preferences.json'),($settings | ConvertTo-Json),[Text.UTF8Encoding]::new($false))
$prior=$env:LOCAL_AGENT_TEST_WINDOW
$app=Start-Process $exe -ArgumentList ('"'+$folder+'"') -PassThru
try {
    for ($i=0;$i -lt 50 -and !(Test-Path (Join-Path $folder 'handle'));$i++){Start-Sleep -Milliseconds 100}
    $env:LOCAL_AGENT_TEST_WINDOW=Get-Content (Join-Path $folder 'handle') -Raw
    $goal = "이미 선택한 화면 모드 검증 편집기에서 look으로 확인한 흰 입력란을 직접 클릭하고 '$expected'만 입력해. 그다음 파일 저장 버튼을 마우스로 클릭하고 look으로 저장 완료가 보이면 더 이상 조작하지 말고 저장 완료라고 한 줄로 답해."
    $request = @{method='ask';id=[guid]::NewGuid().ToString();text=$goal;targetWindow=$env:LOCAL_AGENT_TEST_WINDOW;targetPid=$app.Id}
    $rpc=New-Object System.Diagnostics.Process
    $psi=$rpc.StartInfo
    $psi.FileName=(Get-Command node.exe).Source
    $psi.WorkingDirectory=$sandbox
    $psi.Arguments='agent.mjs --rpc'
    $psi.EnvironmentVariables['LOCALAPPDATA']=$folder
    $psi.EnvironmentVariables['GEMMA_DATA_DIR']=$cfg
    $psi.UseShellExecute=$false
    $psi.CreateNoWindow=$true
    $psi.RedirectStandardInput=$psi.RedirectStandardOutput=$psi.RedirectStandardError=$true
    $psi.StandardOutputEncoding=$psi.StandardErrorEncoding=[Text.Encoding]::UTF8
    [void]$rpc.Start()
    $out=$rpc.StandardOutput.ReadToEndAsync()
    $err=$rpc.StandardError.ReadToEndAsync()
    $data=[Text.Encoding]::UTF8.GetBytes(($request | ConvertTo-Json -Compress))
    $rpc.StandardInput.BaseStream.Write($data,0,$data.Length)
    $rpc.StandardInput.Close()
    if(!$rpc.WaitForExit(180000)){$rpc.Kill();throw ('선택 창 저장 검사 제한 시간 초과 '+$err.Result)}
    if($rpc.ExitCode){throw $err.Result}
    $reply=$out.Result | ConvertFrom-Json
    if(!$reply.complete -or !($reply.events | Where-Object {$_.ok -and $_.tool -in 'desktop','click','type'})){throw "화면 작업 미완료 $($reply.answer)"}
    $file=Join-Path $folder 'saved.txt'
    $actual=[IO.File]::ReadAllText($file)
    if ($actual -cne $expected){throw '저장 내용 불일치'}
    $events=[IO.File]::ReadAllText((Join-Path $folder 'events.txt'))
    if ($events -notmatch '(?s)editor mouse down.*text changed.*save mouse down.*saved'){throw '화면 입력 순서 불일치'}
    "검증 통과: $file / $actual"
} finally {
    if($rpc -and !$rpc.HasExited){$rpc.Kill()}
    $env:LOCAL_AGENT_TEST_WINDOW=$prior
    if (!$app.HasExited){$app.Kill()}
}


