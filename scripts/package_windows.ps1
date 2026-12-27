$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $true
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $Root

$OutDir = Join-Path $Root "dist.noindex"
$StageDir = Join-Path $OutDir "BoxLabelGenerator-win-x64"
$ExePath = Join-Path $StageDir "BoxLabelGenerator.exe"
$ZipPath = Join-Path $OutDir "BoxLabelGenerator-windows-x64.zip"

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $StageDir, $ZipPath
New-Item -ItemType Directory -Force -Path (Join-Path $StageDir "fonts") | Out-Null

& pionc build --release -o $ExePath .
if ($LASTEXITCODE -ne 0) {
  throw "pionc build failed with exit code $LASTEXITCODE"
}
if (-not (Test-Path $ExePath) -or (Get-Item $ExePath).Length -le 0) {
  throw "Built executable missing or empty: $ExePath"
}
Copy-Item (Join-Path $Root "assets\fonts\NotoSansSC-Regular.ttf") (Join-Path $StageDir "fonts\NotoSansSC-Regular.ttf")

Compress-Archive -Path "$StageDir\*" -DestinationPath $ZipPath -Force
Write-Host "Built: $ZipPath ($((Get-Item $ZipPath).Length) bytes)"
