@echo off
setlocal
cd /d "%~dp0"
node tools\hardware.js
set "result=%ERRORLEVEL%"
if %result% neq 0 echo Hardware validation incomplete. Inspect torch, OpenCL and CUDA results above.
if %result% equ 0 echo Both device checks and the combined tensor workload passed.
pause
exit /b %result%
