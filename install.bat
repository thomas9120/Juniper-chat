@echo off
cd /d "%~dp0"
echo Installing web search server dependencies...
call npm install
if %errorlevel% neq 0 (
    echo.
    echo npm install failed. Make sure Node.js is installed.
    pause
    exit /b %errorlevel%
)
echo.
echo Done. Run run.bat to start.
pause
