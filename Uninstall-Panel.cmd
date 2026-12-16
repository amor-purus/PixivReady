@echo off
setlocal DisableDelayedExpansion
echo Disable the Pixiv Ready extension and close Chrome before continuing.
choice /c YN /m "Remove the Pixiv Ready native panel registration and its v0.4.0 and v0.4.1 files?"
if errorlevel 2 exit /b 0
reg delete "HKCU\Software\Google\Chrome\NativeMessagingHosts\com.pixivready.panel.v041" /f
reg delete "HKCU\Software\Google\Chrome\NativeMessagingHosts\com.pixivready.panel" /f
if exist "%LOCALAPPDATA%\PixivReady\host-v041" rmdir /s /q "%LOCALAPPDATA%\PixivReady\host-v041"
if exist "%LOCALAPPDATA%\PixivReady\panel-v041.log" del "%LOCALAPPDATA%\PixivReady\panel-v041.log"
if exist "%LOCALAPPDATA%\PixivReady\host-v040" rmdir /s /q "%LOCALAPPDATA%\PixivReady\host-v040"
if exist "%LOCALAPPDATA%\PixivReady\panel-position.txt" del "%LOCALAPPDATA%\PixivReady\panel-position.txt"
echo Done. If access was denied, close Chrome and retry.
pause
