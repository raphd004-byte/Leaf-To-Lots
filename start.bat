@echo off
cd /d "%~dp0"
if not exist node_modules call npm install
echo Starting Tea Factory Inventory on http://localhost:3000
node --no-warnings server.js
pause
