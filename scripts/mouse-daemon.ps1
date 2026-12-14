Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

public class MouseDaemon {
    [StructLayout(LayoutKind.Sequential)]
    public struct POINT {
        public int X;
        public int Y;
    }

    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);

    public static void Run() {
        SetProcessDPIAware();
        Console.WriteLine("READY");
        Console.Out.Flush();

        bool hasMoved = false;
        bool userGrabbed = false;
        int lastX = 0;
        int lastY = 0;

        while (true) {
            string line = Console.In.ReadLine();
            if (line == null) break;
            line = line.Trim();
            if (line == "RESET") {
                hasMoved = false;
                userGrabbed = false;
                continue;
            }
            if (!line.StartsWith("MOVE:")) continue;
            if (userGrabbed) continue;

            string[] parts = line.Substring(5).Split(',');
            int tx, ty;
            if (parts.Length != 2 || !int.TryParse(parts[0], out tx) || !int.TryParse(parts[1], out ty)) continue;

            POINT pt;
            GetCursorPos(out pt);
            if (hasMoved) {
                if (Math.Abs(pt.X - lastX) > 150 || Math.Abs(pt.Y - lastY) > 150) {
                    userGrabbed = true;
                    continue;
                }
            }

            int sx = pt.X;
            int sy = pt.Y;
            double dist = Math.Sqrt(Math.Pow(tx - sx, 2) + Math.Pow(ty - sy, 2));
            if (dist < 6) {
                SetCursorPos(tx, ty);
            } else {
                int steps = dist > 260 ? 7 : 5;
                for (int s = 1; s <= steps; s++) {
                    double t = s / (double)steps;
                    double ease = 1.0 - Math.Pow(1.0 - t, 3.0);
                    int cx = (int)Math.Round(sx + (tx - sx) * ease);
                    int cy = (int)Math.Round(sy + (ty - sy) * ease);
                    SetCursorPos(cx, cy);
                    if (s < steps) Thread.Sleep(6);
                }
            }
            lastX = tx;
            lastY = ty;
            hasMoved = true;
        }
    }
}
"@

[MouseDaemon]::Run()
