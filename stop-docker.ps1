# Stop Afagh (data preserved). Use -RemoveData to delete volumes.
param([switch]$RemoveData)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if ($RemoveData) { docker compose down -v } else { docker compose down }
