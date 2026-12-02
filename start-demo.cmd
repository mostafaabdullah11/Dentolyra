@echo off
REM Double-click to start the Dental Clinic demo (see start-demo.ps1 for options).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-demo.ps1" %*
pause
