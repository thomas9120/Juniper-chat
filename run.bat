@echo off
cd /d "%~dp0"

echo Starting web search server...
start "Chat Search Server" /B node server.js ^> search-server.log 2^>^&1

echo Waiting for server to start...
timeout /t 4 /nobreak >nul

echo Opening chat in browser...
start "" "%~dp0chat.html"

echo.
echo Chat is open in your browser.
echo Close this window to stop the search server.
echo.
pause
