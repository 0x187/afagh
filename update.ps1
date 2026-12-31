# Update Afagh from git + rebuild (Go-only)
param([switch]$SkipBuild)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
git pull --ff-only
if (-not $SkipBuild) {
    docker compose up -d --build
    Write-Host "Afagh: http://127.0.0.1:8090/app/"
}
