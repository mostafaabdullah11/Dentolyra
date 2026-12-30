@echo off
REM Double-click to start Dental Clinic (see start-clinic.ps1 for the options).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-clinic.ps1" %*
if errorlevel 1 (pause) else (timeout /t 8 >nul)
