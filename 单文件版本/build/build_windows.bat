@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul

rem Build a Windows one-file executable with the bundled HTML frontends.
rem The output EXE lands in dist\QRCodeLabelTool.exe.
set "ROOT=%~dp0.."
cd /d "%ROOT%"
set "ICON=%ROOT%\\build\\icons\\tag-label.ico"

python -m PyInstaller ^
  --noconfirm ^
  --clean ^
  --onefile ^
  --windowed ^
  --icon "%ICON%" ^
  --name QRCodeLabelTool ^
  --distpath dist ^
  --workpath build\pyinstaller ^
  --specpath build ^
  --add-data "index_v1.0.html;." ^
  --add-data "index_v2.0.html;." ^
  --add-data "index_v3.0.html;." ^
  --add-data "双击运行直接使用.html;." ^
  --add-data "app\\templates\\index.html;app\\templates" ^
  run.py

if errorlevel 1 (
  echo Build failed.
  exit /b 1
)

echo Build complete: dist\QRCodeLabelTool.exe
