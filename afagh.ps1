# Afagh launcher (Go-only) — Docker Compose stack
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (-not (Test-Path '.env')) {
    Copy-Item '.env.prod.example' '.env'
    Write-Host "Created .env - replace CHANGE_ME secrets, then run again."
    exit 1
}
docker compose up -d --build
Write-Host "Afagh: http://127.0.0.1:8090/app/"
Write-Host "First admin: docker compose run --rm --no-deps migrator create-admin --show"
