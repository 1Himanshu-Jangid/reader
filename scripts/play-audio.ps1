param(
    [Parameter(Mandatory=$true)][string]$AudioPath
)

Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase

$dispatcher = [System.Windows.Threading.Dispatcher]::CurrentDispatcher
$player = New-Object System.Windows.Media.MediaPlayer
$uri = New-Object System.Uri((Resolve-Path $AudioPath).Path)
$script:failed = $false

$player.add_MediaEnded({
    $dispatcher.BeginInvokeShutdown([System.Windows.Threading.DispatcherPriority]::Background) | Out-Null
})
$player.add_MediaFailed({
    $script:failed = $true
    $dispatcher.BeginInvokeShutdown([System.Windows.Threading.DispatcherPriority]::Background) | Out-Null
})

# Safety timeout timer (15 minutes max)
$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMinutes(15)
$timer.add_Tick({
    $dispatcher.BeginInvokeShutdown([System.Windows.Threading.DispatcherPriority]::Background) | Out-Null
})
$timer.Start()

$player.Open($uri)
$player.Play()
[System.Windows.Threading.Dispatcher]::Run()

$timer.Stop()
$player.Stop()
$player.Close()
if ($script:failed) { exit 1 }
exit 0
