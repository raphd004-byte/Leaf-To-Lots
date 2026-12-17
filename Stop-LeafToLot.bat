@echo off
rem Stops the Leaf to Lot server (port 8080). Change 8080 here if you changed PORT in LeafToLot.vbs.
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /C:":8080 " ^| findstr LISTENING') do taskkill /PID %%a /F >nul
echo Leaf to Lot has been stopped.
timeout /t 3 >nul
