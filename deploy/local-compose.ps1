# Platform Docker lifecycle only. External business/MCP repositories are never inspected or started.
[CmdletBinding()]
param([ValidateSet('start', 'stop', 'status', 'logs')][string]$Action = 'status',
      [ValidateSet('agents')][string]$Group = 'agents',
      [switch]$Ocr)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent

# Invoke CheckedDocker.
function Invoke-CheckedDocker([string[]]$Arguments) {
    & docker @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Docker operation failed: $($Arguments[0])" }
}
if ($Action -eq 'start') {
    & (Join-Path $PSScriptRoot 'initialize-local.ps1')
    & docker network inspect assistant-integration *> $null
    if ($LASTEXITCODE -ne 0) { Invoke-CheckedDocker -Arguments @('network', 'create', 'assistant-integration') }
    foreach ($artifact in @('out/server/dist/server-main.js', 'out/web/index.html', 'out/embed/index.html')) {
        if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot $artifact))) {
            throw 'Platform artifacts are missing. Run pnpm pack:local first.'
        }
    }
}
$arguments = @('compose', '--project-name', 'assistant-agents', '--env-file', (Join-Path $PSScriptRoot '.env.local'))
if (Test-Path -LiteralPath (Join-Path $root '.env')) { $arguments += @('--env-file', (Join-Path $root '.env')) }
$arguments += @('-f', (Join-Path $PSScriptRoot 'docker-compose.postgres.yml'), '-f', (Join-Path $PSScriptRoot 'docker-compose.yml'), '-f', (Join-Path $PSScriptRoot 'docker-compose.local.yml'))
# Use the same switch for start/status/logs/stop so the optional service stays in scope.
if ($Ocr) { $arguments += @('-f', (Join-Path $PSScriptRoot 'docker-compose.ocr.yml')) }
switch ($Action) {
    'start' { $arguments += @('up', '-d', '--build', '--wait', '--wait-timeout', '300') }
    'stop' { $arguments += @('stop') }
    'status' { $arguments += @('ps') }
    'logs' { $arguments += @('logs', '--tail', '80') }
}
Invoke-CheckedDocker -Arguments $arguments
if ($Action -eq 'start') { Write-Host 'Platform ready: http://127.0.0.1:8080  Embed: http://127.0.0.1:5511' }
