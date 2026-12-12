$startupDir = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startupDir "Sunoo AI Reader.lnk"
$targetVbs = Join-Path $PSScriptRoot "sunoo-silent.vbs"

$wsh = New-Object -ComObject WScript.Shell
$shortcut = $wsh.CreateShortcut($shortcutPath)
$shortcut.TargetPath = "wscript.exe"
$shortcut.Arguments = "`"$targetVbs`""
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.Description = "Sunoo AI Screen & PDF Explainer (Shift x2)"
$shortcut.Save()

Write-Output "INSTALLED_STARTUP: $shortcutPath"
