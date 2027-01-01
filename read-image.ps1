# 붙인 사진·캡처의 글자를 Windows 내장 글자 인식(OCR, 한국어 우선)으로 읽습니다. 파일만 읽고 화면은 건드리지 않습니다.
# 로컬 모델은 캡처의 작은 한글을 자주 틀리게 읽습니다(2026-12-23: "핸드폰 알람" → "핸드런 알빌").
# 출력: 한 줄에 한 줄씩. 멀리 떨어진 칸은 " | "로 나눕니다.
param([Parameter(Mandatory=$true)][string]$Path)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Drawing,System.Runtime.WindowsRuntime
$null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime]
$null=[Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]
$asTask=([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'})[0]
function Wait-Result($op,[Type]$type){
    $task=$asTask.MakeGenericMethod($type).Invoke($null,@($op))
    if(!$task.Wait(20000)){throw 'OCR 시간 초과'}
    $task.Result
}
$engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('ko'))
if(!$engine){$engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()}
if(!$engine){throw 'Windows OCR 엔진을 만들지 못했습니다(한국어 언어 팩의 광학 문자 인식 설치 필요).'}
$bytes=[IO.File]::ReadAllBytes($Path)
$source=New-Object IO.MemoryStream(,$bytes)
$bitmap=New-Object Drawing.Bitmap $source
# 휴대폰 사진은 돌려 찍힌 방향 정보(EXIF)를 먼저 적용합니다.
if($bitmap.PropertyIdList -contains 0x0112){
    $turn=[BitConverter]::ToUInt16($bitmap.GetPropertyItem(0x0112).Value,0)
    if($turn -eq 3){$bitmap.RotateFlip([Drawing.RotateFlipType]::Rotate180FlipNone)}
    elseif($turn -eq 6){$bitmap.RotateFlip([Drawing.RotateFlipType]::Rotate90FlipNone)}
    elseif($turn -eq 8){$bitmap.RotateFlip([Drawing.RotateFlipType]::Rotate270FlipNone)}
}
$limit=[double][Windows.Media.Ocr.OcrEngine]::MaxImageDimension
$zoom=[Math]::Min(2.5,[Math]::Min($limit/$bitmap.Width,$limit/$bitmap.Height))
$big=New-Object Drawing.Bitmap ([int][Math]::Max(40,$bitmap.Width*$zoom)),([int][Math]::Max(40,$bitmap.Height*$zoom))
$g=[Drawing.Graphics]::FromImage($big)
$g.Clear([Drawing.Color]::White)
$g.InterpolationMode=[Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.DrawImage($bitmap,0,0,$big.Width,$big.Height)
$g.Dispose();$bitmap.Dispose();$source.Dispose()
$ms=New-Object IO.MemoryStream
$big.Save($ms,[Drawing.Imaging.ImageFormat]::Png);$big.Dispose();[void]$ms.Seek(0,'Begin')
$stream=[System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
$decoder=Wait-Result ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$soft=Wait-Result ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$result=Wait-Result ($engine.RecognizeAsync($soft)) ([Windows.Media.Ocr.OcrResult])
$ms.Dispose()
# 같은 높이의 조각은 한 줄로 모읍니다(목록 화면은 한 줄이 여러 조각으로 나뉘어 읽힘).
$rows=New-Object System.Collections.ArrayList
foreach($line in $result.Lines){
    foreach($word in $line.Words){
        $r=$word.BoundingRect;$mid=$r.Y+$r.Height/2;$spot=$null
        foreach($row in $rows){if([Math]::Abs($row.mid-$mid) -lt [Math]::Max(6,[Math]::Min($row.height,$r.Height)*0.55)){$spot=$row;break}}
        if(!$spot){$spot=@{mid=$mid;height=$r.Height;words=(New-Object System.Collections.ArrayList)};[void]$rows.Add($spot)}
        [void]$spot.words.Add(@{x=$r.X;w=$r.Width;h=$r.Height;t=[string]$word.Text})
    }
}
$count=0
foreach($row in ($rows | Sort-Object {$_.mid})){
    $text='';$prev=$null
    foreach($w in ($row.words | Sort-Object {$_.x})){
        if($prev){
            $gap=$w.x-($prev.x+$prev.w);$size=[Math]::Max($w.h,$prev.h)
            if($gap -gt $size*1.3){$text+=' | '}elseif($gap -gt $size*0.18){$text+=' '}
        }
        $text+=$w.t;$prev=$w
    }
    $text=$text.Trim()
    if($text -match '[가-힣A-Za-z0-9]{2,}'){[Console]::Out.WriteLine($text);$count++}
    if($count -ge 200){break}
}
