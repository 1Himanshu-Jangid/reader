param(
    [Parameter(Mandatory=$true)][string]$OutPath
)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;

public class ScreenWinHelper {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

    public static string GetForegroundBoundsJson(int screenW, int screenH) {
        IntPtr hwnd = GetForegroundWindow();
        RECT r = new RECT();
        bool ok = false;
        if (hwnd != IntPtr.Zero) {
            int hr = DwmGetWindowAttribute(hwnd, 9, out r, Marshal.SizeOf(typeof(RECT))); // DWMWA_EXTENDED_FRAME_BOUNDS
            if (hr == 0) ok = true;
            else ok = GetWindowRect(hwnd, out r);
        }
        StringBuilder sb = new StringBuilder(256);
        if (hwnd != IntPtr.Zero) GetWindowText(hwnd, sb, 256);
        string title = sb.ToString().Replace("\\", "\\\\").Replace("\"", "\\\"");
        long hwndVal = hwnd.ToInt64();

        if (!ok || (r.Right - r.Left) < 200 || (r.Bottom - r.Top) < 150) {
            return "{\"width\":" + screenW + ",\"height\":" + screenH + ",\"fgX\":0,\"fgY\":0,\"fgW\":" + screenW + ",\"fgH\":" + screenH + ",\"fgHwnd\":" + hwndVal + ",\"fgTitle\":\"" + title + "\"}";
        }

        int x = Math.Max(0, r.Left);
        int y = Math.Max(0, r.Top);
        int right = Math.Min(screenW, r.Right);
        int bottom = Math.Min(screenH, r.Bottom);
        return "{\"width\":" + screenW + ",\"height\":" + screenH + ",\"fgX\":" + x + ",\"fgY\":" + y + ",\"fgW\":" + Math.Max(200, right - x) + ",\"fgH\":" + Math.Max(150, bottom - y) + ",\"fgHwnd\":" + hwndVal + ",\"fgTitle\":\"" + title + "\"}";
    }
}
"@

[ScreenWinHelper]::SetProcessDPIAware() | Out-Null

$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bitmap = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)

$dir = Split-Path -Parent $OutPath
if (!(Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }

$bitmap.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose()
$bitmap.Dispose()

Write-Output ([ScreenWinHelper]::GetForegroundBoundsJson($bounds.Width, $bounds.Height))
