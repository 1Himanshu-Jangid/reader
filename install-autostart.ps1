$wsh = New-Object -ComObject WScript.Shell

$electronExe = Join-Path $PSScriptRoot "node_modules\electron\dist\electron.exe"
$iconPath = Join-Path $PSScriptRoot "assets\sunoo.ico"
$targetVbs = Join-Path $PSScriptRoot "sunoo-silent.vbs"
$startBat = Join-Path $PSScriptRoot "start-app.bat"

# 1. Windows Startup shortcut (starts silently in system tray)
$startupDir = [Environment]::GetFolderPath('Startup')
$startupPath = Join-Path $startupDir "Sunoo AI Reader.lnk"
$shortcut = $wsh.CreateShortcut($startupPath)
if (Test-Path $electronExe) {
    $shortcut.TargetPath = $electronExe
    $shortcut.Arguments = "`"$PSScriptRoot`" --hidden"
} else {
    $shortcut.TargetPath = "wscript.exe"
    $shortcut.Arguments = "`"$targetVbs`""
}
$shortcut.WorkingDirectory = $PSScriptRoot
if (Test-Path $iconPath) { $shortcut.IconLocation = $iconPath }
$shortcut.Description = "Sunoo AI Reader (Background Shift x2)"
$shortcut.Save()

# 2. Start Menu app shortcut
$programsDir = [Environment]::GetFolderPath('Programs')
$appMenuPath = Join-Path $programsDir "Sunoo.lnk"
$oldMenuPath = Join-Path $programsDir "Sunoo AI Reader.lnk"
if (Test-Path $oldMenuPath) { Remove-Item $oldMenuPath -Force -ErrorAction SilentlyContinue }
$appShortcut = $wsh.CreateShortcut($appMenuPath)
if (Test-Path $electronExe) {
    $appShortcut.TargetPath = $electronExe
    $appShortcut.Arguments = "`"$PSScriptRoot`""
} else {
    $appShortcut.TargetPath = $startBat
    $appShortcut.WindowStyle = 7
}
$appShortcut.WorkingDirectory = $PSScriptRoot
if (Test-Path $iconPath) { $appShortcut.IconLocation = $iconPath }
$appShortcut.Description = "Sunoo — Screen & PDF Reader"
$appShortcut.Save()

# 3. Desktop shortcut with capital S icon
$desktopDir = [Environment]::GetFolderPath('Desktop')
$desktopPath = Join-Path $desktopDir "Sunoo.lnk"
$desktopShortcut = $wsh.CreateShortcut($desktopPath)
if (Test-Path $electronExe) {
    $desktopShortcut.TargetPath = $electronExe
    $desktopShortcut.Arguments = "`"$PSScriptRoot`""
} else {
    $desktopShortcut.TargetPath = $startBat
    $desktopShortcut.WindowStyle = 7
}
$desktopShortcut.WorkingDirectory = $PSScriptRoot
if (Test-Path $iconPath) { $desktopShortcut.IconLocation = $iconPath }
$desktopShortcut.Description = "Sunoo — Screen & PDF Reader"
$desktopShortcut.Save()

# Disable Windows Sticky Keys 5x-Shift popup
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class StickyKeysSetup {
    [StructLayout(LayoutKind.Sequential)]
    public struct STICKYKEYS { public uint cbSize; public uint dwFlags; }
    [DllImport("user32.dll")]
    public static extern bool SystemParametersInfo(uint uiAction, uint uiParam, ref STICKYKEYS pvParam, uint fWinIni);
    public static void DisableHotkey() {
        STICKYKEYS sk = new STICKYKEYS();
        sk.cbSize = (uint)Marshal.SizeOf(typeof(STICKYKEYS));
        SystemParametersInfo(0x003A, sk.cbSize, ref sk, 0);
        sk.dwFlags = sk.dwFlags & ~0x00000004u & ~0x00000001u;
        SystemParametersInfo(0x003B, sk.cbSize, ref sk, 3);
    }
}
"@
[StickyKeysSetup]::DisableHotkey()

Write-Output "INSTALLED_DESKTOP: $desktopPath"
Write-Output "INSTALLED_STARTMENU: $appMenuPath"
Write-Output "INSTALLED_STARTUP: $startupPath"
