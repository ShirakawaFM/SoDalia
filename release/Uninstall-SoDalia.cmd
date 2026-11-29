@echo off
chcp 65001 >nul
setlocal
title SoDalia Uninstaller
cd /d "%~dp0"
echo.
echo   SoDalia - restore the official Soda Music files
echo   ------------------------------------------------
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0lib\uninstall.ps1"
endlocal
