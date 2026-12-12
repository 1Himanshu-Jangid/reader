Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = dir

' Stop any previous Sunoo instance cleanly before launching fresh
On Error Resume Next
Set wmi = GetObject("winmgmts:\\.\root\cimv2")
Set procs = wmi.ExecQuery("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name = 'node.exe' OR Name = 'powershell.exe'")
For Each p In procs
  If Not IsNull(p.CommandLine) Then
    If InStr(1, p.CommandLine, "screen-pdf-reader", 1) > 0 Then
      If InStr(1, p.CommandLine, "server.js", 1) > 0 Or InStr(1, p.CommandLine, "hotkey.ps1", 1) > 0 Or InStr(1, p.CommandLine, "tray.ps1", 1) > 0 Then
        p.Terminate()
      End If
    End If
  End If
Next
On Error GoTo 0

WScript.Sleep 300

nodeExe = "C:\Users\Himanshu\nodejs\node.exe"
If Not fso.FileExists(nodeExe) Then
  nodeExe = "node.exe"
End If

shell.Run """" & nodeExe & """ """ & dir & "\server.js""", 0, False
