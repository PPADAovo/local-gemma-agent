param(
    [Parameter(Mandatory)][string]$Source,
    [Parameter(Mandatory)][string]$Destination,
    [Parameter(Mandatory)][string]$ExpectedHash,
    [Parameter(Mandatory)][string]$LogPath,
    [int]$RunningProcessId=0
)
$ErrorActionPreference='Stop'
$Source=[IO.Path]::GetFullPath($Source)
$Destination=[IO.Path]::GetFullPath($Destination)
function Record([string]$Message){[IO.File]::AppendAllText($LogPath,(Get-Date -Format s)+' '+$Message+[Environment]::NewLine,[Text.UTF8Encoding]::new($false))}
function FileHash([string]$Path){
    $stream=[IO.File]::OpenRead($Path);$sha=[Security.Cryptography.SHA256]::Create()
    try{return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','')}finally{$sha.Dispose();$stream.Dispose()}
}
try {
    if((FileHash $Source) -ne $ExpectedHash){throw 'Staged update checksum mismatch'}
    Record 'Waiting for the existing app to exit; no process will be stopped.'
    if($RunningProcessId -gt 0){Wait-Process -Id $RunningProcessId -ErrorAction SilentlyContinue}
    $done=$false
    for($attempt=0;$attempt -lt 60 -and !$done;$attempt++){
        $running=@(Get-Process -ErrorAction SilentlyContinue | Where-Object {$_.Path -and [IO.Path]::GetFullPath($_.Path) -eq $Destination})
        if($running.Count){$running | Wait-Process -ErrorAction SilentlyContinue;continue}
        try {
            if((FileHash $Source) -ne $ExpectedHash){throw 'Staged update changed'}
            if(Test-Path -LiteralPath $Destination){Copy-Item -LiteralPath $Destination -Destination ($Destination+'.previous') -Force}
            Copy-Item -LiteralPath $Source -Destination $Destination -Force
            if((FileHash $Destination) -ne $ExpectedHash){throw 'Installed update checksum mismatch'}
            $done=$true
        } catch {if($attempt -eq 59){throw};Start-Sleep -Seconds 1}
    }
    if(!$done){throw 'Update could not be applied'}
    Record 'Installed and verified. The next launch uses the updated app.'
} catch {Record ('FAILED: '+$_.Exception.Message);exit 1}
