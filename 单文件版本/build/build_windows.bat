@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul

rem Build a Windows one-file executable with the bundled HTML frontends.
rem The output EXE lands in dist\Box Label Generator.exe.
set "ROOT=%~dp0.."
cd /d "%ROOT%"
set "APP_NAME=Box Label Generator"
set "ICON=%ROOT%\\build\\icons\\tag-label.ico"
set "HTML1=%ROOT%\\index_v1.0.html"
set "HTML2=%ROOT%\\index_v2.0.html"
set "HTML3=%ROOT%\\index_v3.0.html"
set "HTML4=%ROOT%\\双击运行直接使用.html"
set "TPL=%ROOT%\\app\\templates\\index.html"
set "STATIC=%ROOT%\\app\\static"
set "ENTRY=%ROOT%\\run.py"

python -m PyInstaller ^
  --noconfirm ^
  --clean ^
  --onefile ^
  --windowed ^
  --icon "%ICON%" ^
  --name "%APP_NAME%" ^
  --distpath dist ^
  --workpath build\pyinstaller ^
  --specpath build ^
  --add-data "%HTML1%;." ^
  --add-data "%HTML2%;." ^
  --add-data "%HTML3%;." ^
  --add-data "%HTML4%;." ^
  --add-data "%TPL%;app\\templates" ^
  --add-data "%STATIC%;app\\static" ^
  "%ENTRY%"

if errorlevel 1 (
  echo Build failed.
  exit /b 1
)

echo Build complete: dist\%APP_NAME%.exe
