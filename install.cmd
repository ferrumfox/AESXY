@echo off
rem Copyright (c) 2026 ferrumfox. All rights reserved.
rem SPDX-License-Identifier: LicenseRef-AESXY-Proprietary
setlocal
cd /d "%~dp0"
echo AESXY 2.2.0 - One-click installer
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
set EXIT_CODE=%ERRORLEVEL%
echo.
if %EXIT_CODE% NEQ 0 (
  echo Installation finished with errors. Exit code: %EXIT_CODE%
) else (
  echo Installation completed.
)
echo.
pause
exit /b %EXIT_CODE%
