@echo off
cd /d "%~dp0"
echo Starting Sunoo - AI Screen & PDF Explainer...
start "Sunoo Server" /min cmd /c "node server.js"
timeout /t 2 /nobreak >nul

set "EDGE_PATH="
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "EDGE_PATH=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "EDGE_PATH=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"

if defined EDGE_PATH (
  start "" "%EDGE_PATH%" --app=http://127.0.0.1:4789 --window-size=560,820
) else (
  start "" "http://127.0.0.1:4789"
)
