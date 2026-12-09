param(
  [Parameter(Mandatory = $true)]
  [string]$Version,

  [string]$GithubRawBaseUrl = "https://raw.githubusercontent.com/Jovicsi/comparadormercado/main/ota"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$clientDir = Join-Path $root "client"
$otaDir = Join-Path $root "ota"

Write-Host "1. Compilando frontend (client/dist)..."
Push-Location $clientDir
npm run build
Pop-Location

if (-not (Test-Path $otaDir)) {
  New-Item -ItemType Directory -Path $otaDir | Out-Null
}

$zipName = "bundle-$Version.zip"
$zipPath = Join-Path $otaDir $zipName
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }

Write-Host "2. Empacotando ota/$zipName..."
Compress-Archive -Path (Join-Path $clientDir "dist\*") -DestinationPath $zipPath -Force

$baseUrl = $GithubRawBaseUrl.TrimEnd("/")
$manifest = @{
  version = $Version
  url = "$baseUrl/$zipName"
} | ConvertTo-Json

$manifestPath = Join-Path $otaDir "version.json"
Set-Content -Path $manifestPath -Value $manifest -Encoding UTF8

Write-Host "Pronto! Arquivos gerados em ota/:"
Write-Host " - $manifestPath"
Write-Host " - $zipPath"
Write-Host "Agora basta dar 'git add ota && git commit -m `"OTA $Version`" && git push' para o celular atualizar!"
