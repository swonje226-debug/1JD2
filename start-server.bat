@echo off
cd /d "%~dp0"
echo Starting server... open http://localhost:8000 in your browser.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1"
pause
