# 지금 열려 있는 엑셀 창의 통합 문서를 직접 읽고 고칩니다(엑셀 데스크톱 COM). 파일을 새로 만들지 않습니다.
# 사용:
#   & excel-live.ps1 status                                  열린 통합 문서·시트·선택 범위
#   & excel-live.ps1 read   [-Book 이름] [-Sheet 시트] [-Range A1:D20]   (범위를 안 주면 선택 범위, 너무 크면 사용 범위 앞부분)
#   & excel-live.ps1 backup [-Book 이름]                      고치기 전에 사본 저장(작업공간\엑셀백업)
#   & excel-live.ps1 write  -Sheet 시트 -Cell B3 -Value 값    값 또는 =수식. 바꾸기 전 값을 함께 출력
#   & excel-live.ps1 batch  -Json 바꿀내용.json               {"sheet":"시트1","cells":{"A1":"제목","B2":"=SUM(B3:B9)"}}
#   & excel-live.ps1 format -Sheet 시트 -Range A1:D1 [-NumberFormat "#,##0"] [-Bold] [-Fill 1F4E79] [-FontColor FFFFFF] [-Autofit]
#   & excel-live.ps1 chart  -Sheet 시트 -Range A1:C7 [-Type column|bar|line|pie] [-Title 제목] [-At F2]
#   & excel-live.ps1 check  [-Book 이름]                      다시 계산하고 오류 칸(#REF! 등) 찾기
#   & excel-live.ps1 save   [-Book 이름]                      저장(Ctrl+S와 같음)
param([Parameter(Mandatory=$true,Position=0)][string]$Action,[string]$Book,[string]$Sheet,[string]$Range,[string]$Cell,[string]$Value,[string]$Json,
  [string]$NumberFormat,[switch]$Bold,[string]$Fill,[string]$FontColor,[switch]$Autofit,[string]$Type='column',[string]$Title,[string]$At='H2')
$ErrorActionPreference='Stop'
# PowerShell 7에는 GetActiveObject가 없어 Windows PowerShell 5.1로 다시 실행합니다.
if($PSVersionTable.PSEdition -eq 'Core'){
  $pass=@('-NoProfile','-ExecutionPolicy','Bypass','-File',$PSCommandPath,$Action)
  foreach($k in $PSBoundParameters.Keys){if($k -eq 'Action'){continue};$v=$PSBoundParameters[$k];if($v -is [System.Management.Automation.SwitchParameter]){if($v){$pass+="-$k"}}else{$pass+="-$k";$pass+=[string]$v}}
  & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" @pass
  exit $LASTEXITCODE
}
[Console]::OutputEncoding=[Text.Encoding]::UTF8
function Fail($m){Write-Output "오류: $m";exit 1}
try{$xl=[Runtime.InteropServices.Marshal]::GetActiveObject('Excel.Application')}catch{Fail '열려 있는 엑셀이 없습니다. 사용자가 엑셀에서 통합 문서를 열어 두어야 합니다(새 파일을 만들 거면 spreadsheets 스킬).'}
if($xl.Workbooks.Count -eq 0){Fail '엑셀은 켜져 있지만 열린 통합 문서가 없습니다.'}
function GetBook(){
  if($Book){foreach($b in $xl.Workbooks){if($b.Name -eq $Book -or $b.Name -like "$Book*"){return $b}};Fail ("통합 문서를 찾지 못했습니다: $Book (열린 것: "+(($xl.Workbooks | ForEach-Object {$_.Name}) -join ', ')+')')}
  if($xl.Workbooks.Count -gt 1 -and $Action -ne 'status' -and $Action -ne 'read'){
    Fail ("통합 문서가 여러 개 열려 있습니다: "+(($xl.Workbooks | ForEach-Object {$_.Name}) -join ', ')+' — -Book 으로 고르세요.')}
  return $xl.ActiveWorkbook
}
function GetSheet($wb){
  if(!$Sheet){return $wb.ActiveSheet}
  foreach($s in $wb.Worksheets){if($s.Name -eq $Sheet){return $s}}
  Fail ("시트가 없습니다: $Sheet (있는 시트: "+(($wb.Worksheets | ForEach-Object {$_.Name}) -join ', ')+')')
}
function Show($v){if($null -eq $v){''}else{[string]$v}}
function RGB($hex){$h=$hex.TrimStart('#');return [int]('0x'+$h.Substring(4,2)+$h.Substring(2,2)+$h.Substring(0,2))}
$codes=@{-2146826281='#DIV/0!';-2146826246='#N/A';-2146826259='#NAME?';-2146826288='#NULL!';-2146826252='#NUM!';-2146826265='#REF!';-2146826273='#VALUE!'}
function CellText($c){if($c.HasFormula){$v=$c.Value2;if($v -is [int] -and $codes.ContainsKey($v)){$v=$codes[$v]};return ($c.Formula+'→'+(Show $v))};return (Show $c.Text)}

switch($Action){
  'status'{
    foreach($b in $xl.Workbooks){Write-Output ("통합 문서: "+$b.Name+$(if($b.Saved){''}else{' (저장 안 된 변경 있음)'})+" · 시트: "+(($b.Worksheets | ForEach-Object {$_.Name}) -join ', '))}
    $s=$xl.ActiveSheet; Write-Output ("지금 보는 곳: "+$xl.ActiveWorkbook.Name+" / "+$s.Name+" · 선택: "+$xl.Selection.Address($false,$false)+" · 사용 범위: "+$s.UsedRange.Address($false,$false))
  }
  'read'{
    $wb=GetBook; $ws=GetSheet $wb
    if($Range){$r=$ws.Range($Range)}elseif(!$Sheet -and $xl.Selection.Cells.Count -gt 1){$r=$xl.Selection}else{$r=$ws.UsedRange}
    $rows=[Math]::Min($r.Rows.Count,80); $cols=[Math]::Min($r.Columns.Count,20)
    Write-Output ("["+$wb.Name+" / "+$ws.Name+" / "+$r.Address($false,$false)+"]"+$(if($r.Rows.Count -gt $rows -or $r.Columns.Count -gt $cols){" 앞부분 $rows 줄 x $cols 칸만 표시"}else{''}))
    for($i=1;$i -le $rows;$i++){
      $line=@(); for($j=1;$j -le $cols;$j++){$line+=CellText $r.Cells.Item($i,$j)}
      if(($line -join '').Trim()){Write-Output ("{0}: {1}" -f $r.Cells.Item($i,1).Row,($line -join ' | '))}
    }
  }
  'backup'{
    $wb=GetBook; $dir=Join-Path (Get-Location).Path '엑셀백업'; if(!(Test-Path -LiteralPath $dir)){New-Item -ItemType Directory -Path $dir | Out-Null}
    $f=Join-Path $dir ((Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+$wb.Name); if($f -notmatch '\.xls[xmb]?$'){$f+='.xlsx'}
    $wb.SaveCopyAs($f); Write-Output "백업: $f (원본 창은 그대로)"
  }
  'write'{
    if(!$Cell){Fail '-Cell 을 주세요.'}
    $wb=GetBook; $ws=GetSheet $wb; $c=$ws.Range($Cell); $before=CellText $c
    if($Value.StartsWith('=')){$c.Formula=$Value}elseif($Value -match '^-?\d+(\.\d+)?$' -and $Value.Length -lt 15 -and $Value -notmatch '^0\d'){$c.Value2=[double]$Value}else{$c.Value2=$Value}
    $xl.Calculate(); Write-Output ("{0}!{1}: {2}  →  {3}" -f $ws.Name,$Cell,$before,(CellText $c))
  }
  'batch'{
    if(!$Json -or !(Test-Path -LiteralPath $Json)){Fail '-Json 파일이 없습니다.'}
    $spec=Get-Content -LiteralPath $Json -Raw -Encoding UTF8 | ConvertFrom-Json
    $items=@($spec); $wb=GetBook; $n=0
    foreach($it in $items){
      $script:Sheet=$it.sheet; $ws=GetSheet $wb
      foreach($p in $it.cells.PSObject.Properties){
        $c=$ws.Range($p.Name); $before=CellText $c; $v=$p.Value
        if($v -is [string] -and $v.StartsWith('=')){$c.Formula=$v}else{$c.Value2=$v}
        $n++; Write-Output ("{0}!{1}: {2}  →  {3}" -f $ws.Name,$p.Name,$before,(Show $v))
      }
    }
    $xl.Calculate(); Write-Output "바꾼 칸 $n 개 (값은 read 로 다시 확인하세요)"
  }
  'format'{
    if(!$Range){Fail '-Range 를 주세요.'}
    $wb=GetBook; $ws=GetSheet $wb; $r=$ws.Range($Range)
    if($NumberFormat){$r.NumberFormat=$NumberFormat}
    if($Bold){$r.Font.Bold=$true}
    if($Fill){$r.Interior.Color=(RGB $Fill)}
    if($FontColor){$r.Font.Color=(RGB $FontColor)}
    if($Autofit){[void]$r.EntireColumn.AutoFit()}
    Write-Output ("서식 적용: "+$ws.Name+"!"+$Range)
  }
  'chart'{
    if(!$Range){Fail '-Range 를 주세요(제목 줄 포함).'}
    $wb=GetBook; $ws=GetSheet $wb; $types=@{column=51;bar=57;line=65;pie=5}
    if(!$types.ContainsKey($Type)){Fail 'Type 은 column, bar, line, pie 중 하나입니다.'}
    $anchor=$ws.Range($At); $obj=$ws.ChartObjects().Add($anchor.Left,$anchor.Top,480,280)
    $obj.Chart.SetSourceData($ws.Range($Range)); $obj.Chart.ChartType=$types[$Type]
    if($Title){$obj.Chart.HasTitle=$true;$obj.Chart.ChartTitle.Text=$Title}
    Write-Output ("차트 추가: "+$ws.Name+" "+$At+" · 데이터 "+$Range+" · 계열 "+$obj.Chart.SeriesCollection().Count+"개 — look 으로 화면 확인")
  }
  'check'{
    $wb=GetBook; $xl.CalculateFull(); $errs=@()
    foreach($ws in $wb.Worksheets){foreach($c in $ws.UsedRange.Cells){if($c.HasFormula){$v=$c.Value2;if($v -is [int] -and $codes.ContainsKey($v)){$errs+=("{0}!{1} {2} ← {3}" -f $ws.Name,$c.Address($false,$false),$codes[$v],$c.Formula)}}}}
    if($errs.Count){Write-Output ("오류 칸 "+$errs.Count+"개:");$errs | Select-Object -First 40 | ForEach-Object {Write-Output "- $_"}}else{Write-Output '다시 계산함 · 오류 칸 없음'}
  }
  'save'{
    $wb=GetBook; $wb.Save(); Write-Output ("저장: "+$wb.FullName)
  }
  default{Fail "모르는 동작입니다: $Action"}
}
