param(
    [Parameter(Mandatory=$true)][string]$ImagePath
)

[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime

function Clean-OcrText([string]$s) {
    if ([string]::IsNullOrEmpty($s)) { return "" }
    return ([regex]::Replace($s, '[\x00-\x1F\x7F]', ' ')).Trim()
}

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    $netTask.Result
}

[Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null

$fullPath = (Resolve-Path $ImagePath).Path
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($fullPath)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) {
    [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime] | Out-Null
    $lang = New-Object Windows.Globalization.Language("en-US")
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
}

$ocr = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])

$lines = @()
$idx = 1
foreach ($line in $ocr.Lines) {
    $words = @()
    $minX = [int]::MaxValue
    $minY = [int]::MaxValue
    $maxX = 0
    $maxY = 0
    foreach ($w in $line.Words) {
        $r = $w.BoundingRect
        $rx = [int][Math]::Round($r.X)
        $ry = [int][Math]::Round($r.Y)
        $rw = [int][Math]::Round($r.Width)
        $rh = [int][Math]::Round($r.Height)
        if ($rx -lt $minX) { $minX = $rx }
        if ($ry -lt $minY) { $minY = $ry }
        if (($rx + $rw) -gt $maxX) { $maxX = $rx + $rw }
        if (($ry + $rh) -gt $maxY) { $maxY = $ry + $rh }
        $words += [PSCustomObject]@{
            text = (Clean-OcrText $w.Text)
            x = [int][Math]::Round($r.X + ($r.Width / 2))
            y = [int][Math]::Round($r.Y + ($r.Height / 2))
            bx = $rx
            by = $ry
            bw = $rw
            bh = $rh
        }
    }
    if ($words.Count -gt 0) {
        $first = $words[0]
        $last = $words[$words.Count - 1]
        $lines += [PSCustomObject]@{
            lineNumber = $idx
            text = (Clean-OcrText $line.Text)
            y = $first.y
            startX = $first.x
            endX = $last.x
            bx = $minX
            by = $minY
            bw = [Math]::Max(8, $maxX - $minX)
            bh = [Math]::Max(10, $maxY - $minY)
            words = $words
        }
        $idx++
    }
}

$out = [PSCustomObject]@{
    width = [int]$bitmap.PixelWidth
    height = [int]$bitmap.PixelHeight
    lines = $lines
}

$out | ConvertTo-Json -Depth 5 -Compress
