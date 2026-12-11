@echo off
title Office Management System - Inventory ^& ISP Maps
cd /d "%~dp0"

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\launch-oms.ps1"
if errorlevel 1 (
  echo.
  echo [OMS] Gagal menjalankan Office Management System. Periksa pesan error di atas.
  pause
  exit /b 1
)
