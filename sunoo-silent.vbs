Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = dir

electronExe = dir & "\node_modules\electron\dist\electron.exe"
If fso.FileExists(electronExe) Then
  shell.Run """" & electronExe & """ """ & dir & """ --hidden", 0, False
Else
  nodeExe = "C:\Users\Himanshu\nodejs\node.exe"
  If Not fso.FileExists(nodeExe) Then nodeExe = "node.exe"
  shell.Run """" & nodeExe & """ """ & dir & "\server.js""", 0, False
End If
