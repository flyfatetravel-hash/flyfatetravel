@echo off
setlocal
cd /d "%~dp0"
node -e "process.exit(Number(process.versions.node.split('.')[0])>=24?0:1)"
if errorlevel 1 (
  echo Please install Node.js 24 or newer from https://nodejs.org/ and try again.
  pause
  exit /b 1
)
echo Open the address printed below in a browser. Keep this window open while using Flyfate.
echo First time owner setup is in .flyfate\owner-setup.html after the server starts.
node --env-file-if-exists=.env server.js
if errorlevel 1 pause


