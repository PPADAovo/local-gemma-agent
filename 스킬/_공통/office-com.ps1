# 이 PC의 Word·엑셀·PowerPoint(없으면 LibreOffice)로 문서를 변환·확인합니다. 사용자가 열어 둔 창은 건드리지 않습니다.
# 사용:
#   & office-com.ps1 to-pdf      <입력.docx|.pptx|.xlsx> <출력.pdf>     눈으로 확인하거나 PDF로 줄 때
#   & office-com.ps1 pptx-png    <입력.pptx> <출력폴더>                장마다 PNG (발표 자료 확인용)
#   & office-com.ps1 xlsx-recalc <입력.xlsx> <출력.xlsx>               엑셀로 다시 계산해 저장 + 오류 칸 찾기
param([Parameter(Mandatory=$true)][string]$Action,[string]$Source,[string]$Target)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
function Fail($m){Write-Output "오류: $m";exit 1}
function Full($p){if([IO.Path]::IsPathRooted($p)){[IO.Path]::GetFullPath($p)}else{[IO.Path]::GetFullPath((Join-Path (Get-Location).Path $p))}}
if(!$Source -or !$Target){Fail '입력과 출력 경로를 주세요.'}
$src=Full $Source; $dst=Full $Target
if(!(Test-Path -LiteralPath $src)){Fail "입력 파일이 없습니다: $src"}
if(Test-Path -LiteralPath $dst){
  if($Action -ne 'pptx-png'){Fail "이미 있는 파일은 덮어쓰지 않습니다: $dst"}
}
$dir=Split-Path -Parent $dst
if($Action -ne 'pptx-png' -and !(Test-Path -LiteralPath $dir)){New-Item -ItemType Directory -Path $dir | Out-Null}
$ext=[IO.Path]::GetExtension($src).ToLowerInvariant()

function Soffice(){
  foreach($p in @("$env:ProgramFiles\LibreOffice\program\soffice.exe","${env:ProgramFiles(x86)}\LibreOffice\program\soffice.exe")){if($p -and (Test-Path -LiteralPath $p)){return $p}}
  $c=Get-Command soffice -ErrorAction SilentlyContinue; if($c){return $c.Source}; return $null
}
function Release($o){if($o){try{[void][Runtime.InteropServices.Marshal]::ReleaseComObject($o)}catch{}}}
function WasRunning($name){return [bool](Get-Process -Name $name -ErrorAction SilentlyContinue)}

function WordPdf(){
  $had=WasRunning 'WINWORD'; $app=New-Object -ComObject Word.Application; $app.Visible=$false; $app.DisplayAlerts=0
  try{$doc=$app.Documents.Open($src,$false,$true,$false); $doc.ExportAsFixedFormat($dst,17); $pages=$doc.ComputeStatistics(2); $doc.Close(0); Write-Output "저장: $dst · Word로 변환 · $pages 쪽"}
  finally{if(!$had -or $app.Documents.Count -eq 0){$app.Quit()};Release $app}
}
function PptOpen($app){return $app.Presentations.Open($src,-1,0,0)}
function PptPdf(){
  $had=WasRunning 'POWERPNT'; $app=New-Object -ComObject PowerPoint.Application
  try{$p=PptOpen $app; $p.SaveAs($dst,32); $n=$p.Slides.Count; $p.Close(); Write-Output "저장: $dst · PowerPoint로 변환 · $n 장"}
  finally{if(!$had){$app.Quit()};Release $app}
}
function ExcelPdf(){
  $app=New-Object -ComObject Excel.Application; $app.Visible=$false; $app.DisplayAlerts=$false
  try{$wb=$app.Workbooks.Open($src,0,$true); $wb.ExportAsFixedFormat(0,$dst); $wb.Close($false); Write-Output "저장: $dst · 엑셀로 변환"}
  finally{$app.Quit();Release $app}
}

switch($Action){
  'to-pdf' {
    try{
      if($ext -in '.docx','.doc','.rtf','.odt'){WordPdf}
      elseif($ext -in '.pptx','.ppt','.odp'){PptPdf}
      elseif($ext -in '.xlsx','.xls','.xlsm','.csv','.ods'){ExcelPdf}
      else{Fail "변환할 수 없는 형식입니다: $ext"}
    }catch{
      $so=Soffice
      if(!$so){Fail ("이 PC에는 PDF로 바꿔 줄 Office나 LibreOffice가 없습니다. 다시 시도하지 말고, 파이썬으로 파일을 다시 열어 글과 숫자를 확인하세요. ("+$_.Exception.Message+")")}
      $tmp=Join-Path $env:TEMP ('gemma-pdf-'+[Guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Path $tmp | Out-Null
      & $so --headless --convert-to pdf --outdir $tmp $src | Out-Null
      $made=Get-ChildItem -LiteralPath $tmp -Filter *.pdf | Select-Object -First 1
      if(!$made){Fail 'LibreOffice 변환도 실패했습니다.'}
      Move-Item -LiteralPath $made.FullName -Destination $dst
      Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
      Write-Output "저장: $dst · LibreOffice로 변환(Office 변환 실패)"
    }
  }
  'pptx-png' {
    if(!(Test-Path -LiteralPath $dst)){New-Item -ItemType Directory -Path $dst | Out-Null}
    $had=WasRunning 'POWERPNT'
    try{
      $app=New-Object -ComObject PowerPoint.Application
      try{
        $p=PptOpen $app; $w=[int]($p.PageSetup.SlideWidth*2); $h=[int]($p.PageSetup.SlideHeight*2)
        $base=[IO.Path]::GetFileNameWithoutExtension($src); $list=@()
        for($i=1;$i -le $p.Slides.Count;$i++){$f=Join-Path $dst ("$base-$i"+'장.png'); $p.Slides.Item($i).Export($f,'PNG',$w,$h); $list+=$f}
        $p.Close(); Write-Output ("저장: 그림 "+$list.Count+"장`n"+($list -join "`n")+"`n→ read path=<그림 경로> 로 한 장씩 확인하세요.")
      }finally{if(!$had){$app.Quit()};Release $app}
    }catch{
      $so=Soffice; if(!$so){Fail ("PowerPoint가 없거나 실패했습니다: "+$_.Exception.Message+" — to-pdf 뒤 pdf-tools.py render 로 보세요.")}
      Fail 'PowerPoint를 쓸 수 없습니다. to-pdf(LibreOffice)로 PDF를 만든 뒤 pdf-tools.py render 로 그림을 만드세요.'
    }
  }
  'xlsx-recalc' {
    # 엑셀이 없는 PC에서는 COM 오류 대신 다음에 할 일을 알려 줍니다(2026-12-23: 두뇌마다 여기서 한 걸음씩 실패).
    try{$app=New-Object -ComObject Excel.Application}catch{
      Write-Output '건너뜀: 이 PC에서는 엑셀을 자동으로 열 수 없어 다시 계산하지 않았습니다(엑셀이 없거나 등록되지 않음). 다시 시도하지 마세요. 파일은 그대로 써도 되고, 엑셀로 열면 수식이 저절로 계산됩니다. 계산값은 파이썬으로 원본과 대조해 확인하세요.'
      exit 0
    }
    $app.Visible=$false; $app.DisplayAlerts=$false
    try{
      $wb=$app.Workbooks.Open($src,0,$true); $app.CalculateFull()
      $errors=@(); $codes=@{-2146826281='#DIV/0!';-2146826246='#N/A';-2146826259='#NAME?';-2146826288='#NULL!';-2146826252='#NUM!';-2146826265='#REF!';-2146826273='#VALUE!'}
      foreach($ws in $wb.Worksheets){
        $used=$ws.UsedRange
        foreach($c in $used.Cells){
          if($c.HasFormula){$v=$c.Value2; if($v -is [int] -and $codes.ContainsKey($v)){$errors+=("{0}!{1} {2} ← {3}" -f $ws.Name,$c.Address($false,$false),$codes[$v],$c.Formula)}}
        }
      }
      $wb.SaveAs($dst,51); $wb.Close($false)
      Write-Output "저장: $dst · 엑셀로 다시 계산함"
      if($errors.Count){Write-Output ("오류 칸 "+$errors.Count+"개:");$errors | Select-Object -First 40 | ForEach-Object {Write-Output "- $_"}}else{Write-Output '오류 칸 없음'}
    }finally{$app.Quit();Release $app}
  }
  default {Fail "모르는 동작입니다: $Action (to-pdf, pptx-png, xlsx-recalc)"}
}
