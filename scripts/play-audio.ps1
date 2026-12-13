param(
    [Parameter(Mandatory=$true)][string]$AudioPath,
    [string]$TimelinePath = "",
    [ValidateSet("smooth","snap")][string]$MoveStyle = "smooth",
    [int]$MoveMouse = 1,
    [int]$EmitRect = 0,
    [double]$SpeedRatio = 1.0
)

Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public class MouseHelper {
    [StructLayout(LayoutKind.Sequential)]
    public struct POINT {
        public int X;
        public int Y;
    }

    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
}
"@

[MouseHelper]::SetProcessDPIAware() | Out-Null

$timeline = @()
if ($TimelinePath -and (Test-Path $TimelinePath)) {
    try {
        $raw = Get-Content $TimelinePath -Raw -Encoding UTF8
        $parsed = $raw | ConvertFrom-Json
        if ($parsed) {
            if ($parsed -is [System.Array]) { $timeline = $parsed }
            else { $timeline = @($parsed) }
        }
    } catch {
        $timeline = @()
    }
}

$dispatcher = [System.Windows.Threading.Dispatcher]::CurrentDispatcher
$player = New-Object System.Windows.Media.MediaPlayer
$uri = New-Object System.Uri((Resolve-Path $AudioPath).Path)
$script:failed = $false
$script:nextIdx = 0
$script:userGrabbedMouse = $false
$script:hasMovedOnce = $false
$script:lastSetX = 0
$script:lastSetY = 0
$script:isPaused = $false

function Move-CursorSmooth([int]$tx, [int]$ty) {
    if ($MoveMouse -eq 0 -or $script:userGrabbedMouse) { return }
    $pt = New-Object MouseHelper+POINT
    [MouseHelper]::GetCursorPos([ref]$pt) | Out-Null

    if ($script:hasMovedOnce) {
        $dxUser = [Math]::Abs($pt.X - $script:lastSetX)
        $dyUser = [Math]::Abs($pt.Y - $script:lastSetY)
        if ($dxUser -gt 140 -or $dyUser -gt 140) {
            $script:userGrabbedMouse = $true
            return
        }
    }

    if ($MoveStyle -eq "snap") {
        [MouseHelper]::SetCursorPos($tx, $ty) | Out-Null
        $script:lastSetX = $tx
        $script:lastSetY = $ty
        $script:hasMovedOnce = $true
        return
    }

    $startX = $pt.X
    $startY = $pt.Y
    $dist = [Math]::Sqrt([Math]::Pow($tx - $startX, 2) + [Math]::Pow($ty - $startY, 2))
    if ($dist -lt 6) {
        [MouseHelper]::SetCursorPos($tx, $ty) | Out-Null
    } else {
        $steps = if ($dist -gt 250) { 6 } else { 4 }
        for ($s = 1; $s -le $steps; $s++) {
            $t = $s / [double]$steps
            $cx = [int][Math]::Round($startX + ($tx - $startX) * $t)
            $cy = [int][Math]::Round($startY + ($ty - $startY) * $t)
            [MouseHelper]::SetCursorPos($cx, $cy) | Out-Null
            if ($s -lt $steps) { Start-Sleep -Milliseconds 10 }
        }
    }
    $script:lastSetX = $tx
    $script:lastSetY = $ty
    $script:hasMovedOnce = $true
}

$player.add_MediaEnded({
    $dispatcher.BeginInvokeShutdown([System.Windows.Threading.DispatcherPriority]::Background) | Out-Null
})
$player.add_MediaFailed({
    $script:failed = $true
    $dispatcher.BeginInvokeShutdown([System.Windows.Threading.DispatcherPriority]::Background) | Out-Null
})

# Listen to stdin commands (PAUSE, RESUME, RATE:1.25) on background thread
[System.Threading.Tasks.Task]::Run([Action]{
    try {
        while ($true) {
            $cmd = [Console]::In.ReadLine()
            if ($null -eq $cmd) { break }
            $c = $cmd.Trim()
            if ($c -eq "PAUSE") {
                $dispatcher.BeginInvoke([Action]{
                    $script:isPaused = $true
                    $player.Pause()
                }) | Out-Null
            } elseif ($c -eq "RESUME") {
                $dispatcher.BeginInvoke([Action]{
                    $script:isPaused = $false
                    $player.Play()
                }) | Out-Null
            } elseif ($c.StartsWith("RATE:")) {
                $rStr = $c.Substring(5)
                [double]$rVal = 1.0
                if ([double]::TryParse($rStr, [System.Globalization.NumberStyles]::Any, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$rVal)) {
                    $dispatcher.BeginInvoke([Action]{
                        $player.SpeedRatio = [Math]::Max(0.5, [Math]::Min(2.5, $rVal))
                    }) | Out-Null
                }
            }
        }
    } catch {}
}) | Out-Null

$syncTimer = New-Object System.Windows.Threading.DispatcherTimer
$syncTimer.Interval = [TimeSpan]::FromMilliseconds(35)
$syncTimer.add_Tick({
    if ($script:isPaused -or $script:nextIdx -ge $timeline.Count) { return }
    $posMs = $player.Position.TotalMilliseconds
    while ($script:nextIdx -lt $timeline.Count -and $timeline[$script:nextIdx].tMs -le ($posMs + 20)) {
        $target = $timeline[$script:nextIdx]
        $script:nextIdx++
        if ($script:nextIdx -lt $timeline.Count -and $timeline[$script:nextIdx].tMs -le ($posMs + 20)) {
            continue
        }
        if ($EmitRect -eq 1 -and $null -ne $target.bx) {
            [Console]::WriteLine("RECT:$($target.bx),$($target.by),$($target.bw),$($target.bh)")
            [Console]::Out.Flush()
        }
        Move-CursorSmooth ([int]$target.x) ([int]$target.y)
    }
})

$safetyTimer = New-Object System.Windows.Threading.DispatcherTimer
$safetyTimer.Interval = [TimeSpan]::FromMinutes(15)
$safetyTimer.add_Tick({
    $dispatcher.BeginInvokeShutdown([System.Windows.Threading.DispatcherPriority]::Background) | Out-Null
})

$player.Open($uri)
$player.SpeedRatio = [Math]::Max(0.5, [Math]::Min(2.5, $SpeedRatio))
$player.Play()
if ($timeline.Count -gt 0) { $syncTimer.Start() }
$safetyTimer.Start()

[System.Windows.Threading.Dispatcher]::Run()

$syncTimer.Stop()
$safetyTimer.Stop()
$player.Stop()
$player.Close()
if ($script:failed) { exit 1 }
exit 0
