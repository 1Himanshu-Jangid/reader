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

$rect = New-Object System.Drawing.Rectangle($cx, $cy, $cw, $ch)
$bmp = New-Object System.Drawing.Bitmap($cw, $ch)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.DrawImage($src, (New-Object System.Drawing.Rectangle(0, 0, $cw, $ch)), $rect, [System.Drawing.GraphicsUnit]::Pixel)
$bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)

$g.Dispose()
$bmp.Dispose()
$src.Dispose()
Write-Output "${cw}x${ch}"
