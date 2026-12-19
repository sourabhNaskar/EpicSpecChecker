@echo off
title Epic Spec Checker - Setup
cd /d "%~dp0"
echo ============================================
echo  Epic Spec Checker - one-click setup
echo ============================================
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Installing it now with winget...
  winget install -e --id OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
  if errorlevel 1 (
    echo.
    echo Could not install Node.js automatically.
    echo Please install it from https://nodejs.org ^(LTS^), then double-click Setup.bat again.
    pause
    exit /b 1
  )
  echo.
  echo Node.js installed. Close this window and double-click Setup.bat once more.
  pause
  exit /b 0
)
set CSC_IDENTITY_AUTO_DISCOVERY=false
echo Installing parts ^(first time takes a few minutes^)...
call npm install
if errorlevel 1 ( echo npm install failed. Check your internet and try again. & pause & exit /b 1 )
echo.
echo Building the installer...
call npm run build
if errorlevel 1 (
  echo First build failed, trying another way...
  call npx electron-builder --win -c.win.signAndEditExecutable=false
  if errorlevel 1 (
    echo.
    echo Build failed. You can still run the app with Run-Without-Installing.bat
    pause
    exit /b 1
  )
)
echo.
echo Done. Closing the old version if it is running...
taskkill /im "Epic Spec Checker.exe" /f >nul 2>nul
timeout /t 2 /nobreak >nul
echo Starting the installer. It updates your old version by itself.
for %%f in (dist\*Setup*.exe) do (
  start "" "%%f"
  goto :done
)
echo Installer not found in the dist folder.
:done
pause
