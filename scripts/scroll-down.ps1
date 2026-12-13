param(
    [int]$X = -1,
    [int]$Y = -1,
    [int]$Notches = 6
)

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

public class ScrollHelper {
    private const uint MOUSEEVENTF_WHEEL = 0x0800;

    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);

    public static void ScrollDown(int x, int y, int notches) {
        SetProcessDPIAware();
        if (x < 0) x = GetSystemMetrics(0) / 2;
        if (y < 0) y = GetSystemMetrics(1) / 2;
        SetCursorPos(x, y);
        Thread.Sleep(50);
        for (int i = 0; i < notches; i++) {
            mouse_event(MOUSEEVENTF_WHEEL, 0, 0, -120, UIntPtr.Zero);
            Thread.Sleep(45);
        }
    }
}
"@

[ScrollHelper]::ScrollDown($X, $Y, $Notches)
Write-Output "SCROLLED:$Notches"
