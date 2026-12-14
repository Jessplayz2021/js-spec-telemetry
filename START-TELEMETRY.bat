@echo off
setlocal
cd /d "%~dp0"
title JS SPEC // TELEMETRY
echo.
echo   ================================
echo        JS SPEC // TELEMETRY v1.0
echo   ================================
echo.
set "NODE=node"
where node >nul 2>&1
if errorlevel 1 (
  if exist "%ProgramFiles%\nodejs\node.exe" (
    set "NODE=%ProgramFiles%\nodejs\node.exe"
  ) else (
    echo ERROR: Node.js was not found.
    echo Install Node.js 22.13 or newer from https://nodejs.org/ then run this again.
    pause
    exit /b 1
  )
)
echo Opening http://127.0.0.1:4195 - leave this window open while you play.
rem The browser opens about two seconds after TELEMETRY starts (a background wait, no extra window).
start "" /b cmd /d /c "ping -n 3 127.0.0.1 >nul & start "" http://127.0.0.1:4195/"
"%NODE%" server.mjs
if errorlevel 1 (
  echo.
  echo TELEMETRY stopped with an error. Read the message above.
)
pause
