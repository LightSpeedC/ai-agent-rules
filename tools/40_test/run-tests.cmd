@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-tests.ps1"
set "TEST_EXIT=%ERRORLEVEL%"
if /i not "%~1"=="nopause" pause
exit /b %TEST_EXIT%
