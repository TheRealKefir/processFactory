@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-docker.ps1" %*
set "PF_DOCKER_EXIT=%ERRORLEVEL%"
if not "%PF_DOCKER_EXIT%"=="0" pause
exit /b %PF_DOCKER_EXIT%
