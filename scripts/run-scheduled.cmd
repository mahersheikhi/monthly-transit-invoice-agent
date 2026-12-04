@echo off
setlocal
cd /d "%~dp0.."
if not exist logs mkdir logs
node src\monthly.js >> logs\scheduled.log 2>&1
set "monthlyResult=%ERRORLEVEL%"
node src\monthly.js --test-current --follow-up-only >> logs\scheduled.log 2>&1
if not "%monthlyResult%"=="0" exit /b %monthlyResult%
exit /b %ERRORLEVEL%
