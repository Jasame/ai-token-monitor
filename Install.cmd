@echo off
rem Windows: double-click this file. Text is plain ASCII on purpose, install.py speaks Chinese.
setlocal
cd /d "%~dp0"
set "PY="
call :try py -3
if not defined PY call :try python
if not defined PY call :try "%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
if defined PY goto run
echo Python 3.9 or later was not found.
where winget >nul 2>nul || goto manual
choice /c YN /m "Install Python 3.13 for this user with winget now"
if errorlevel 2 goto manual
winget install -e --id Python.Python.3.13 --scope user
call :try "%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
if defined PY goto run
:manual
echo Please install Python from https://www.python.org/downloads/ and run this file again.
goto end
:run
%PY% -B install.py --open
:end
echo.
pause
exit /b

:try
rem The Microsoft Store edition cannot register a login item, so it is skipped.
%* -c "import sys; sys.exit(sys.version_info < (3, 9) or 'windowsapps' in (sys.base_prefix + sys.executable).lower())" >nul 2>nul && set PY=%*
exit /b
