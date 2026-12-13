param(
    [Parameter(Mandatory=$true)][string]$InPath,
    [Parameter(Mandatory=$true)][string]$OutPath,
    [int]$X = 0,
    [int]$Y = 0,
    [int]$W = 0,
    [int]$H = 0
)

Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile((Resolve-Path $InPath).Path)
$cx = [Math]::Max(0, [Math]::Min($X, $src.Width - 1))
$cy = [Math]::Max(0, [Math]::Min($Y, $src.Height - 1))
$cw = if ($W -gt 0) { [Math]::Min($W, $src.Width - $cx) } else { $src.Width - $cx }
$ch = if ($H -gt 0) { [Math]::Min($H, $src.Height - $cy) } else { $src.Height - $cy }

if ($cw -lt 40 -or $ch -lt 40) {
    $cx = 0; $cy = 0; $cw = $src.Width; $ch = $src.Height
}

$outW = $cw
$outH = $ch
if ($outW -gt 1280) {
    $scale = 1280.0 / $outW
    $outW = 1280
    $outH = [int][Math]::Round($ch * $scale)
}

$rect = New-Object System.Drawing.Rectangle($cx, $cy, $cw, $ch)
$dstRect = New-Object System.Drawing.Rectangle(0, 0, $outW, $outH)
$bmp = New-Object System.Drawing.Bitmap($outW, $outH)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.DrawImage($src, $dstRect, $rect, [System.Drawing.GraphicsUnit]::Pixel)

if ($OutPath.ToLower().EndsWith(".jpg") -or $OutPath.ToLower().EndsWith(".jpeg")) {
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
    $enc = New-Object System.Drawing.Imaging.EncoderParameters(1)
    $enc.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]78)
    $bmp.Save($OutPath, $codec, $enc)
} else {
    $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
}

$g.Dispose()
$bmp.Dispose()
$src.Dispose()
Write-Output "${outW}x${outH}"
