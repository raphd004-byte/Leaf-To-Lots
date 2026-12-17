$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$desk = [Environment]::GetFolderPath("Desktop")
$ws = New-Object -ComObject WScript.Shell
$s = $ws.CreateShortcut("$desk\Leaf to Lot.lnk")
$s.TargetPath = "$env:SystemRoot\System32\wscript.exe"
$s.Arguments = '"' + "$dir\LeafToLot.vbs" + '"'
$s.WorkingDirectory = $dir
$s.IconLocation = "$dir\public\leaf.ico"
$s.Description = "Leaf to Lot"
$s.Save()
$t = $ws.CreateShortcut("$desk\Stop Leaf to Lot.lnk")
$t.TargetPath = "$dir\Stop-LeafToLot.bat"
$t.WorkingDirectory = $dir
$t.Save()
Write-Host "Done. Two shortcuts were added to your Desktop: Leaf to Lot and Stop Leaf to Lot."
