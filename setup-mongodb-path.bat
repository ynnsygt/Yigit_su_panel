@echo off
REM MongoDB PATH'e Ekle (Windows)
REM User PATH icin yonetici yetkisi gerekmez. Machine PATH icin -Machine kullanin.

setlocal
set "PS1=%~dp0setup-mongodb-path.ps1"
if not exist "%PS1%" (
    echo ERROR: setup-mongodb-path.ps1 bulunamadi.
    pause
    exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%" %*
if errorlevel 1 (
    echo.
    echo MongoDB PATH kurulumu basarisiz oldu.
    pause
    exit /b 1
)

echo.
echo Yeni bir PowerShell veya CMD penceresi acip "mongod --version" ile test edin.
pause
