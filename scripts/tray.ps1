param(
    [int]$ServerPid = 0,
    [string]$AppUrl = "http://127.0.0.1:4789"
)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$notify = New-Object System.Windows.Forms.NotifyIcon
$icoPath = Join-Path $PSScriptRoot "..\assets\sunoo.ico"
if (Test-Path $icoPath) {
    $notify.Icon = New-Object System.Drawing.Icon($icoPath)
} else {
    $notify.Icon = [System.Drawing.SystemIcons]::Information
}
$notify.Text = "Sunoo — Press Shift x 2 to read screen"
$notify.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip

$openItem = $menu.Items.Add("Open PDF & Settings")
$openItem.add_Click({
    Start-Process $AppUrl
})

$readItem = $menu.Items.Add("Read Screen Now (2s delay)")
$readItem.add_Click({
    Start-Sleep -Seconds 2
    try {
        Invoke-RestMethod -Method Post -Uri "$AppUrl/api/screen/read" -ContentType "application/json" -Body '{"playNatively":true}' | Out-Null
    } catch {}
})

$stopItem = $menu.Items.Add("Stop Speaking")
$stopItem.add_Click({
    try {
        Invoke-RestMethod -Method Post -Uri "$AppUrl/api/audio/stop" | Out-Null
    } catch {}
})

$menu.Items.Add("-") | Out-Null

$exitItem = $menu.Items.Add("Exit Sunoo")
$exitItem.add_Click({
    $notify.Visible = $false
    try {
        Invoke-RestMethod -Method Post -Uri "$AppUrl/api/shutdown" | Out-Null
    } catch {}
    [System.Windows.Forms.Application]::Exit()
})

$notify.ContextMenuStrip = $menu
$notify.add_DoubleClick({
    Start-Process $AppUrl
})

$notify.ShowBalloonTip(3500, "Sunoo is running", "Press Shift twice anywhere on your screen to hear it explained in simple words.", [System.Windows.Forms.ToolTipIcon]::Info)

if ($ServerPid -gt 0) {
    $timer = New-Object System.Windows.Forms.Timer
    $timer.Interval = 2500
    $timer.add_Tick({
        if (-not (Get-Process -Id $ServerPid -ErrorAction SilentlyContinue)) {
            $notify.Visible = $false
            [System.Windows.Forms.Application]::Exit()
        }
    })
    $timer.Start()
}

[System.Windows.Forms.Application]::Run()
$notify.Dispose()
