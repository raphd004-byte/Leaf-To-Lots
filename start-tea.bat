@echo off
cd /d "%~dp0"
if not exist node_modules call npm install
set PORT=3000
echo Starting Leaf to Lot on http://localhost:3000
start "" /min cmd /c "timeout /t 3 /nobreak >nul & start http://localhost:3000"
node --no-warnings server.js
pause
