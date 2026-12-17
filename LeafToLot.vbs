Option Explicit
' Leaf to Lot launcher: starts the server hidden, then opens the app in its own window.
Const PORT = "8080"
Dim sh, fso, dir, i
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir

Function IsUp()
  IsUp = (sh.Run("cmd /c netstat -ano | findstr /C:"":" & PORT & " "" | findstr LISTENING", 0, True) = 0)
End Function

If Not fso.FolderExists(dir & "\data") Then fso.CreateFolder(dir & "\data")
If Not fso.FolderExists(dir & "\node_modules") Then
  MsgBox "First start: installing components. This takes about a minute. Click OK and wait for the window to open.", 64, "Leaf to Lot"
  sh.Run "cmd /c npm install", 0, True
End If

If Not IsUp() Then
  sh.Run "cmd /c set PORT=" & PORT & "&& node --no-warnings server.js >> data\server.log 2>&1", 0, False
  For i = 1 To 30
    If IsUp() Then Exit For
    WScript.Sleep 500
  Next
End If

If IsUp() Then
  sh.Run "cmd /c start """" msedge --app=http://localhost:" & PORT, 0, False
Else
  MsgBox "Leaf to Lot could not start. Open data\server.log in the project folder to see why. If port " & PORT & " is used by another program, change PORT at the top of LeafToLot.vbs.", 48, "Leaf to Lot"
End If
