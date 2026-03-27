@echo off
rem Copyright (c) 2026 ferrumfox. All rights reserved.
rem SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-proxy.ps1"
echo.
pause
