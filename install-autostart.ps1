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

# Also add Start Menu shortcut so user can launch the UI by pressing Windows key and typing Sunoo
$programsDir = [Environment]::GetFolderPath('Programs')
$appMenuPath = Join-Path $programsDir "Sunoo AI Reader.lnk"
$startBat = Join-Path $PSScriptRoot "start-app.bat"
$appShortcut = $wsh.CreateShortcut($appMenuPath)
$appShortcut.TargetPath = $startBat
$appShortcut.WorkingDirectory = $PSScriptRoot
$appShortcut.WindowStyle = 7
$appShortcut.Description = "Open Sunoo AI Screen & PDF Reader Controls"
$appShortcut.Save()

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

Write-Output "INSTALLED_STARTUP: $shortcutPath"
