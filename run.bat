@echo off
cd /d "%~dp0"

set "PORT=3456"
set "SERVER_URL=http://localhost:%PORT%"

echo Checking web search server...
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 '%SERVER_URL%/health'; if ($r.StatusCode -eq 200) { exit 0 } } catch { }; exit 1" >nul 2>nul
if not errorlevel 1 goto open_chat

set "PORT_PID="
for /f "tokens=5" %%P in ('netstat -ano -p tcp ^| findstr /R /C:":%PORT% .*LISTENING"') do set "PORT_PID=%%P"
if defined PORT_PID (
	echo.
	echo Port %PORT% is already in use by process %PORT_PID%, but it is not responding as the Juniper web search server.
	echo Close that process or change the search server port before running this launcher again.
	echo.
	pause
	exit /b 1
)

echo Starting web search server...
start "Chat Search Server" /B node server.js --port %PORT% ^> search-server.log 2^>^&1

echo Waiting for server to start...
for /l %%I in (1,1,20) do (
	powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 '%SERVER_URL%/health'; if ($r.StatusCode -eq 200) { exit 0 } } catch { }; exit 1" >nul 2>nul
	if not errorlevel 1 goto open_chat
	timeout /t 1 /nobreak >nul
)

echo.
echo The web search server did not start. See search-server.log for details.
echo.
pause
exit /b 1

:open_chat
echo Opening chat in browser...
start "" "%~dp0chat.html"

echo.
echo Chat is open in your browser.
echo Web search server: %SERVER_URL%
echo.
pause
