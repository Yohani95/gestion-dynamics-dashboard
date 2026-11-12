@echo off
setlocal

fltmc >nul 2>&1
if errorlevel 1 (
  powershell.exe -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

set "INTERVALO="
set /p "INTERVALO=Intervalo de sincronizacion en minutos [60]: "
if "%INTERVALO%"=="" set "INTERVALO=60"

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-meli-sync-task.ps1" -BaseUrl "http://127.0.0.1:3100" -IntervalMinutes %INTERVALO%

echo.
echo Presiona una tecla para cerrar.
pause >nul
endlocal
