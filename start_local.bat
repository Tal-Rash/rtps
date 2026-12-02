@echo off
chcp 65001 >nul
cd /d "%~dp0"
title RTPS — Локальный просмотр
python tools\run_local.py %*
if errorlevel 1 pause
