param(
    [int]$BackendPort = 5000,
    [switch]$SkipInstall,
    [switch]$Web # Accepted for compatibility. BUZZ starts in web mode by default.
)

$ErrorActionPreference = "Stop"
$previousPort = $env:PORT
Push-Location $PSScriptRoot
try {
    $env:PORT = $BackendPort
    if (-not $SkipInstall -and (
        -not (Test-Path "node_modules/expo") -or
        -not (Test-Path "backend/node_modules/prisma")
    )) {
        npm.cmd run setup
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
    npm.cmd run web
    exit $LASTEXITCODE
} finally {
    $env:PORT = $previousPort
    Pop-Location
}
