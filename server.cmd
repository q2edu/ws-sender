@echo off
setlocal EnableExtensions
set "APP_DIR=%~dp0"
cd /d "%APP_DIR%"

if "%~1"=="" (
  set "APP_PORT=3000"
) else (
  set "APP_PORT=%~1"
)

echo ========================================
echo  WhatsApp Sender Server
echo ========================================
echo Folder: %CD%
echo URL: http://localhost:%APP_PORT%
echo.

npm.cmd start -- -p %APP_PORT%
set "EXIT_CODE=%ERRORLEVEL%"

echo.
echo Server stopped with exit code %EXIT_CODE%.
echo Press any key to close this window.
pause >nul
exit /b %EXIT_CODE%