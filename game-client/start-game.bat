@echo off
setlocal
cd /d "%~dp0"
where npm.cmd >nul 2>&1
if errorlevel 1 (
  echo Node.js 24 and npm are required on PATH.
  pause
  exit /b 1
)
call npm.cmd run start:local -- %*
set "result=%errorlevel%"
if not "%result%"=="0" pause
exit /b %result%
