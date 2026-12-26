$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $Root

$OutDir = Join-Path $Root "dist.noindex"
$StageDir = Join-Path $OutDir "BoxLabelGenerator-win-x64"
$ZipPath = Join-Path $OutDir "BoxLabelGenerator-windows-x64.zip"

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $StageDir, $ZipPath
New-Item -ItemType Directory -Force -Path (Join-Path $StageDir "fonts") | Out-Null

& pionc build --release -o (Join-Path $StageDir "BoxLabelGenerator.exe") .
Copy-Item (Join-Path $Root "assets\fonts\NotoSansSC-Regular.ttf") (Join-Path $StageDir "fonts\NotoSansSC-Regular.ttf")

Compress-Archive -Path "$StageDir\*" -DestinationPath $ZipPath -Force
Write-Host "Built: $ZipPath"
