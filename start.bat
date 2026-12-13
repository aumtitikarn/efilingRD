@echo off
title e-Filing Downloader
cd /d "%~dp0"

where npm >nul 2>nul
if errorlevel 1 (
  echo [!] Node.js not found. Please install it from https://nodejs.org
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing packages for the first time...
  call npm install
  if errorlevel 1 (
    echo [!] npm install failed
    pause
    exit /b 1
  )
)

echo Opening http://localhost:3000 in a few seconds...
echo Close this window to stop the app.
start "" /min cmd /c "timeout /t 6 /nobreak >nul & start http://localhost:3000"

call npm run dev
pause
