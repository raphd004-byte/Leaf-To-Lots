@echo off
cd /d "%~dp0"
if not exist node_modules call npm install
set PORT=8080
echo Starting Leaf to Lot on http://localhost:8080
start "" /min cmd /c "timeout /t 3 /nobreak >nul & start http://localhost:8080"
node --no-warnings server.js
pause
