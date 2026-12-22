@echo off
cd /d "%~dp0"
rem Keep port 8770: saved data is tied to http://localhost:8770
where python >nul 2>nul
if errorlevel 1 goto nopython
start "kaikei" /min python -m http.server 8770 --bind 127.0.0.1
ping -n 3 127.0.0.1 >nul
start "" http://localhost:8770/
exit /b
:nopython
echo Python not found. Install it from https://www.python.org/
pause
