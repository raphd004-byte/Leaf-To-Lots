@echo off
rem Stops the Leaf to Lot server (port 3000). Change 3000 here if you changed PORT in LeafToLot.vbs.
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /C:":3000 " ^| findstr LISTENING') do taskkill /PID %%a /F >nul
echo Leaf to Lot has been stopped.
timeout /t 3 >nul
