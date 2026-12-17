@echo off
title NetPulse Speed Test Server
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -OpenBrowser
pause
