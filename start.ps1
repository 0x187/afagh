# Start Afagh (Go-only)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
docker compose up -d
Write-Host "Afagh: http://127.0.0.1:8090/app/"
