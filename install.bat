@echo off
chcp 65001 >nul
echo.
echo Starting Google Flow plugin installer...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
echo.
pause
