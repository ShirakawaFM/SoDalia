@echo off
chcp 65001 >nul
setlocal
title SoDalia Installer
cd /d "%~dp0"
echo.
echo   SoDalia - Soda Music x Folia visualizer
echo   ------------------------------------------------
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0lib\install.ps1"
endlocal
