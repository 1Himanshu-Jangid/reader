@echo off
cd /d "%~dp0"
set "ELECTRON_EXE=%~dp0node_modules\electron\dist\electron.exe"

if exist "%ELECTRON_EXE%" (
  start "" "%ELECTRON_EXE%" "%~dp0"
) else (
  wscript.exe "%~dp0sunoo-silent.vbs"
  timeout /t 2 /nobreak >nul
  start "" "http://127.0.0.1:4789"
)
