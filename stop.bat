@echo off
cd /d "%~dp0"

set "PORT=3456"
set "SERVER_URL=http://localhost:%PORT%"
set "PORT_PID="

echo Checking Juniper web search server...
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 '%SERVER_URL%/health'; if ($r.StatusCode -eq 200) { exit 0 } } catch { }; exit 1" >nul 2>nul

for /f "tokens=5" %%P in ('netstat -ano -p tcp ^| findstr /R /C:":%PORT% .*LISTENING"') do set "PORT_PID=%%P"

if not defined PORT_PID (
	echo.
	echo No server is listening on port %PORT%.
	echo.
	pause
	exit /b 0
)

echo.
echo Stopping server on port %PORT% \(process %PORT_PID%\)...
taskkill /PID %PORT_PID% /T /F >nul 2>nul
if errorlevel 1 (
	echo.
	echo Could not stop process %PORT_PID%. You may need to close it manually.
	echo.
	pause
	exit /b 1
)

echo.
echo Server stopped.
echo.
pause
