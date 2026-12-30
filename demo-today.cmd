@echo off
REM Double-click before showing the clinic: plays every invented day since the last time (see demo-today.ps1).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0demo-today.ps1" %*
if errorlevel 1 (pause) else (timeout /t 12 >nul)
