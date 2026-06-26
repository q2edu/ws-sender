@echo off
setlocal EnableExtensions EnableDelayedExpansion

set "APP_NAME=WhatsApp Sender"
set "APP_DIR=%~dp0"
cd /d "%APP_DIR%"

echo ========================================
echo  %APP_NAME% Launcher
echo ========================================
echo Folder: %CD%
echo.

call :ensure_node
if errorlevel 1 goto :fail

call :ensure_deps
if errorlevel 1 goto :fail

call :pick_port
if errorlevel 1 goto :fail

set "APP_URL=http://localhost:%APP_PORT%"
echo.
echo Building production app...
npm.cmd run build
if errorlevel 1 goto :fail

echo.
echo Starting app with npm start...
echo URL: %APP_URL%
echo.

start "WhatsApp Sender Server" /D "%APP_DIR%" "%APP_DIR%server.cmd" %APP_PORT%

echo Waiting for server...
timeout /t 8 /nobreak >nul
start "" "%APP_URL%"

echo.
echo Browser opened. If the page is not ready yet, wait a few seconds and refresh.
echo To stop the app, close the Server window.
echo.
pause
exit /b 0

:ensure_node
where node >nul 2>nul
if not errorlevel 1 (
  for /f "delims=" %%v in ('node -v 2^>nul') do set "NODE_VERSION=%%v"
  echo [OK] Node.js found: !NODE_VERSION!
  where npm >nul 2>nul
  if errorlevel 1 (
    echo [ERROR] node was found, but npm was not found. Please reinstall Node.js.
    exit /b 1
  )
  exit /b 0
)

echo [INFO] Node.js was not found. Installing Node.js...
set "NODE_MSI="
for %%f in ("%APP_DIR%node-*.msi") do (
  if exist "%%~ff" set "NODE_MSI=%%~ff"
)

if defined NODE_MSI (
  echo [INSTALL] Using local installer: !NODE_MSI!
  echo The installer may ask for administrator permission.
  msiexec /i "!NODE_MSI!" /passive /norestart
  if errorlevel 1 (
    echo [ERROR] Node.js MSI installation failed.
    exit /b 1
  )
) else (
  where winget >nul 2>nul
  if errorlevel 1 (
    echo [ERROR] Node.js was not found.
    echo [ERROR] No node-*.msi installer was found in this folder, and winget is unavailable.
    echo [ERROR] Put a Node.js MSI installer in this folder and run this file again.
    exit /b 1
  )
  echo [INSTALL] Installing Node.js LTS with winget...
  winget install OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
  if errorlevel 1 (
    echo [ERROR] winget failed to install Node.js.
    exit /b 1
  )
)

set "PATH=%ProgramFiles%\nodejs;%ProgramFiles(x86)%\nodejs;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was installed, but this window cannot find it yet.
  echo [ACTION] Close this window and double-click this launcher again.
  exit /b 1
)

for /f "delims=" %%v in ('node -v 2^>nul') do set "NODE_VERSION=%%v"
echo [OK] Node.js ready: !NODE_VERSION!
exit /b 0

:ensure_deps
if not exist package.json (
  echo [ERROR] package.json was not found. Put this launcher in the project root folder.
  exit /b 1
)

if exist node_modules\next (
  echo [OK] Dependencies found.
  exit /b 0
)

echo [INFO] Dependencies were not found. Running npm install...
npm.cmd install
if errorlevel 1 (
  echo [ERROR] npm install failed.
  exit /b 1
)

echo [OK] Dependencies installed.
exit /b 0

:pick_port
set "APP_PORT="
for /L %%p in (3000,1,3010) do (
  if not defined APP_PORT (
    call :is_port_free %%p
    if not errorlevel 1 set "APP_PORT=%%p"
  )
)

if not defined APP_PORT (
  echo [ERROR] Ports 3000-3010 are all busy. Close other servers and try again.
  exit /b 1
)

echo [OK] Port selected: %APP_PORT%
exit /b 0

:is_port_free
netstat -ano | findstr /R /C:":%~1 .*LISTENING" >nul
if errorlevel 1 exit /b 0
exit /b 1

:fail
echo.
echo Launch failed. Please send me a screenshot of the error above.
echo.
pause
exit /b 1