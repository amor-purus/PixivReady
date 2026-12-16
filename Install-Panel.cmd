@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0"
set "DEST=%LOCALAPPDATA%\PixivReady\host-v041"
set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" goto :missing
if not exist "%DEST%" mkdir "%DEST%"
if errorlevel 1 goto :fail
"%CSC%" /nologo /target:exe /optimize+ /codepage:65001 /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll /out:"%DEST%\PixivReadyPanel.exe" "%~dp0native\Panel.cs"
if errorlevel 1 goto :fail
echo Compiling native self-test...
"%CSC%" /nologo /target:exe /optimize+ /codepage:65001 /r:System.dll /r:System.Core.dll /r:System.Web.Extensions.dll /out:"%DEST%\Test-Host.exe" "%~dp0native\Test-Host.cs"
if errorlevel 1 goto :fail
"%DEST%\Test-Host.exe" "%DEST%\PixivReadyPanel.exe"
if errorlevel 1 goto :fail
del /q "%DEST%\Test-Host.exe" >nul 2>&1
copy /y "%~dp0native\host.json" "%DEST%\host.json" >nul
if errorlevel 1 goto :fail
reg add "HKCU\Software\Google\Chrome\NativeMessagingHosts\com.pixivready.panel.v041" /ve /t REG_SZ /d "%DEST%\host.json" /f
if errorlevel 1 goto :fail
echo.
echo SUCCESS: native panel compiled, pipe self-test passed and registered.
echo Actual Chrome connection must still be checked from the extension menu.
echo Load the extension folder in Chrome, then refresh Pixiv.
echo If updating, disable the previous extension first.
pause
exit /b 0
:missing
echo ERROR: Windows .NET Framework C# compiler not found.
pause
exit /b 1
:fail
echo ERROR: installation failed. Please report the specific error above.
pause
exit /b 1
