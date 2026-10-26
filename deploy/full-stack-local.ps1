# Full local Docker stack: Product A -> MCP -> platform (assistant-agents)
# Usage from repo root:
#   .\deploy\full-stack-local.ps1
#   .\deploy\full-stack-local.ps1 -SkipTests
#   .\deploy\full-stack-local.ps1 -BuildOnly
#Requires -Version 5.1
[CmdletBinding()]
param(
  [switch]$BuildOnly,
  [switch]$SkipTests
)
$ErrorActionPreference = 'Stop'
$PlatformRoot = Split-Path $PSScriptRoot -Parent
$ProductARoot = 'E:\Deep-Agents-AI-Assistant-Demo\product-a'
$McpRoot = 'E:\Deep-Agents-AI-Assistant-MCP'

function Invoke-Step([string]$Title, [scriptblock]$Action) {
  Write-Host "`n========== $Title ==========" -ForegroundColor Cyan
  & $Action
  if ($LASTEXITCODE -ne 0 -and $null -ne $LASTEXITCODE) { throw "Step failed: $Title" }
}

function Ensure-Docker {
  docker info | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw 'Docker is not ready. Start Docker Desktop (Linux containers) and retry.'
  }
  docker network inspect assistant-integration 2>$null | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Invoke-Step 'Create assistant-integration network' { docker network create assistant-integration }
  }
}

function Sync-McpDelegationSecret {
  $platformEnv = Join-Path $PlatformRoot 'deploy\.env.local'
  $mcpEnv = Join-Path $McpRoot 'deploy\.env.local'
  if (-not (Test-Path $platformEnv)) {
    Invoke-Step 'Initialize platform env' { & (Join-Path $PlatformRoot 'deploy\initialize-local.ps1') }
  }
  $line = Get-Content $platformEnv | Where-Object { $_ -match '^MCP_DELEGATION_SECRET=' } | Select-Object -First 1
  if (-not $line) { throw 'Missing MCP_DELEGATION_SECRET in platform deploy/.env.local' }
  $secret = ($line -split '=', 2)[1]
  if ($secret.Length -lt 64) { throw 'MCP_DELEGATION_SECRET must be at least 64 characters' }
  if (-not (Test-Path $mcpEnv)) {
    Copy-Item (Join-Path $McpRoot 'deploy\.env.example') $mcpEnv
  }
  $out = @()
  $found = $false
  foreach ($l in Get-Content $mcpEnv) {
    if ($l -match '^MCP_DELEGATION_SECRET=') {
      $out += "MCP_DELEGATION_SECRET=$secret"
      $found = $true
    } else { $out += $l }
  }
  if (-not $found) { $out += "MCP_DELEGATION_SECRET=$secret" }
  Set-Content -Path $mcpEnv -Value $out -Encoding utf8
  Write-Host 'MCP_DELEGATION_SECRET synced (value not printed).'
}

Ensure-Docker
Sync-McpDelegationSecret

Invoke-Step 'Product A: Maven package' {
  Push-Location (Join-Path $ProductARoot 'microservice')
  mvn -B clean package
  Pop-Location
}

Invoke-Step 'Product A: frontend typecheck and build' {
  Push-Location (Join-Path $ProductARoot 'web')
  pnpm install
  pnpm typecheck:govern
  pnpm typecheck:portal
  pnpm build:govern
  pnpm build:portal
  Pop-Location
}

Invoke-Step 'Product A: initialize and start Docker' {
  Push-Location (Join-Path $ProductARoot 'deploy')
  & .\initialize.ps1
  docker compose --env-file .env -f docker-compose.yml up -d --build --wait --wait-timeout 600
  Pop-Location
}

Invoke-Step 'MCP: install, typecheck, pack' {
  Push-Location $McpRoot
  pnpm install
  pnpm typecheck
  if (-not $SkipTests) { pnpm test }
  pnpm pack:product-a
  Pop-Location
}

Invoke-Step 'MCP: start Docker' {
  Push-Location (Join-Path $McpRoot 'deploy')
  docker compose --env-file .env.local -f docker-compose.yml up -d --build --wait --wait-timeout 300
  Pop-Location
}

Invoke-Step 'Platform: lint, typecheck, pack:local' {
  Push-Location $PlatformRoot
  pnpm install
  pnpm lint
  pnpm typecheck
  pnpm test:identity-http
  if (-not $SkipTests) { pnpm test }
  pnpm pack:local
  Pop-Location
}

if ($BuildOnly) {
  Write-Host "`nBuild finished (-BuildOnly; platform containers not started)." -ForegroundColor Green
  exit 0
}

Invoke-Step 'Platform: start assistant-agents' {
  Push-Location $PlatformRoot
  & (Join-Path $PlatformRoot 'deploy\local-compose.ps1') start
  node (Join-Path $PlatformRoot 'deploy\verify-local.mjs')
  Pop-Location
}

Write-Host ''
Write-Host 'Done. URLs:' -ForegroundColor Green
Write-Host '  Govern login:  http://127.0.0.1:19001/user/login'
Write-Host '  Assistant:     http://127.0.0.1:8080/assistant'
Write-Host '  MCP admin:     http://127.0.0.1:8080/mcp'
Write-Host '  Models:        http://127.0.0.1:8080/models'
Write-Host '  Embed:         http://127.0.0.1:5511'
Write-Host '  MCP endpoint:  http://product-a-mcp:3101/mcp (add in /mcp UI)'
Write-Host '  Admin password: product-a\deploy\.env BMS_ADMIN_PASSWORD'
