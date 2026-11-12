@echo off
setlocal

cd /d "%~dp0.."
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\invoke-meli-sync.ps1" -Mode incremental -BaseUrl "http://127.0.0.1:3100"

echo.
echo Presiona una tecla para cerrar.
pause >nul
endlocal
