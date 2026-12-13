$wsh = New-Object -ComObject WScript.Shell

$startupDir = [Environment]::GetFolderPath('Startup')
$startupPath = Join-Path $startupDir "Sunoo AI Reader.lnk"
$targetVbs = Join-Path $PSScriptRoot "sunoo-silent.vbs"

$shortcut = $wsh.CreateShortcut($startupPath)
$shortcut.TargetPath = "wscript.exe"
$shortcut.Arguments = "`"$targetVbs`""
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.Description = "Sunoo AI Screen & PDF Explainer (Shift x2)"
$shortcut.Save()

$startBat = Join-Path $PSScriptRoot "start-app.bat"
$programsDir = [Environment]::GetFolderPath('Programs')
$appMenuPath = Join-Path $programsDir "Sunoo AI Reader.lnk"
$appShortcut = $wsh.CreateShortcut($appMenuPath)
$appShortcut.TargetPath = $startBat
$appShortcut.WorkingDirectory = $PSScriptRoot
$appShortcut.WindowStyle = 7
$appShortcut.IconLocation = "$env:SystemRoot\System32\imageres.dll,222"
$appShortcut.Description = "Open Sunoo AI Reader"
$appShortcut.Save()

$desktopDir = [Environment]::GetFolderPath('Desktop')
$desktopPath = Join-Path $desktopDir "Sunoo.lnk"
$desktopShortcut = $wsh.CreateShortcut($desktopPath)
$desktopShortcut.TargetPath = $startBat
$desktopShortcut.WorkingDirectory = $PSScriptRoot
$desktopShortcut.WindowStyle = 7
$desktopShortcut.IconLocation = "$env:SystemRoot\System32\imageres.dll,222"
$desktopShortcut.Description = "Sunoo — AI Screen & PDF Reader"
$desktopShortcut.Save()

# Disable Windows Sticky Keys 5x-Shift popup so repeated Shift taps stay clean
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
Write-Output "INSTALLED_STARTUP: $startupPath"
