# 管理当前 Docker Compose 项目中的平台服务。
[CmdletBinding()]
param([ValidateSet('start', 'stop', 'status', 'logs')][string]$Action = 'status',
      [ValidateSet('agents')][string]$Group = 'agents',
      [ValidateSet('all', 'server', 'web', 'embed', 'parser', 'runner')][string]$Service = 'all',
      [switch]$Ocr,
      [switch]$HostIdentity)
$ErrorActionPreference = 'Stop'
$deployDir = Split-Path $PSScriptRoot -Parent
$root = Split-Path $deployDir -Parent
$hostIdentityDir = Join-Path $deployDir 'host-identity'
$hostComposeFile = Join-Path $hostIdentityDir 'compose.yml'
$runnerEnv = Join-Path $root '.data/integrations/runner-compose.env'
$runnerConfigured = Test-Path -LiteralPath $runnerEnv -PathType Leaf
$legacyRunnerEnv = Join-Path $root '.data/integrations/compose.env'

if ($Service -eq 'runner' -and !$runnerConfigured) {
    throw 'Configure .data/integrations/runner-compose.env before selecting the Runner service.'
}
if ($Action -eq 'start' -and $Service -in @('all', 'server', 'runner')) {
    if (!$runnerConfigured -and (Test-Path -LiteralPath $legacyRunnerEnv -PathType Leaf)) {
        throw 'Migrate the Windows integration Runner to Compose before starting the backend. See the deployment guide.'
    }
    if ($runnerConfigured -and $env:OS -eq 'Windows_NT') {
        $legacyTask = Get-ScheduledTask -TaskName 'AssistantLocalIntegrationRunner' -ErrorAction SilentlyContinue
        if ($legacyTask -and $legacyTask.State -ne 'Disabled') {
            throw 'Disable the legacy integration Runner before starting Compose. See the deployment guide.'
        }
    }
}

# 显式启用时先检查宿主配置，避免缺文件后仍开始部署。
if ($HostIdentity -and (
    -not (Test-Path -LiteralPath $hostComposeFile -PathType Leaf) -or
    -not (Test-Path -LiteralPath (Join-Path $hostIdentityDir 'identity.json') -PathType Leaf)
)) {
    throw 'Host identity requires deploy/host-identity/compose.yml and identity.json.'
}

# Invoke CheckedDocker.
function Invoke-CheckedDocker([string[]]$Arguments) {
    & docker @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Docker operation failed: $($Arguments[0])" }
}
if ($Action -eq 'start') {
    & (Join-Path $PSScriptRoot 'initialize-deployment-env.ps1')
    & docker network inspect assistant-integration *> $null
    if ($LASTEXITCODE -ne 0) { Invoke-CheckedDocker -Arguments @('network', 'create', 'assistant-integration') }
    $serviceArtifacts = @{
        server = 'out/server.tar.gz'
        web = 'out/web/index.html'
        embed = 'out/embed/index.html'
        parser = 'out/document-parser/server.py'
    }
    $requiredArtifacts = if ($Service -eq 'all') { @($serviceArtifacts.server, $serviceArtifacts.web, $serviceArtifacts.embed) } elseif ($Service -ne 'runner') { @($serviceArtifacts[$Service]) }
    foreach ($artifact in $requiredArtifacts) {
        if (-not (Test-Path -LiteralPath (Join-Path $deployDir $artifact))) {
            throw 'Platform artifacts are missing. Run pnpm pack:local first.'
        }
    }
}
$composeDir = Join-Path $deployDir 'compose'
# 保持构建上下文和相对挂载路径以 deploy 为基准。
$arguments = @('compose', '--project-name', 'assistant-agents', '--project-directory', $deployDir,
    '--env-file', (Join-Path $deployDir '.env.local'))
if (Test-Path -LiteralPath (Join-Path $root '.env')) { $arguments += @('--env-file', (Join-Path $root '.env')) }
$arguments += @('-f', (Join-Path $composeDir 'docker-compose.postgres.yml'), '-f', (Join-Path $composeDir 'docker-compose.yml'), '-f', (Join-Path $composeDir 'docker-compose.integration.yml'))
if ($HostIdentity) {
    $arguments += @('-f', $hostComposeFile)
}
# Preserve configured account and OCR modes on both full and targeted updates.
if (Test-Path -LiteralPath (Join-Path $deployDir 'platform-accounts/config.json')) {
    $arguments += @('-f', (Join-Path $composeDir 'docker-compose.accounts.yml'))
}
$parserConfigured = $false
foreach ($envPath in @((Join-Path $deployDir '.env.local'), (Join-Path $root '.env'))) {
    if (Test-Path -LiteralPath $envPath) {
        $parserConfigured = $parserConfigured -or [bool](Select-String -LiteralPath $envPath -Pattern '^DOCUMENT_PARSER_TOKEN=.+$' -Quiet)
    }
}
if ($Service -eq 'parser') { $Ocr = $true }
# Use the same switch for start/status/logs/stop so the optional service stays in scope.
if ($Ocr -or $parserConfigured) { $arguments += @('-f', (Join-Path $composeDir 'docker-compose.ocr.yml')) }
# Attach the server to Silo only when the effective local endpoint selects it.
$attachmentEndpoint = $null
foreach ($envPath in @((Join-Path $deployDir '.env.local'), (Join-Path $root '.env'))) {
    if (Test-Path -LiteralPath $envPath) {
        foreach ($line in [IO.File]::ReadAllLines($envPath)) {
            if ($line -match '^ATTACHMENTS_S3_ENDPOINT=(.*)$') { $attachmentEndpoint = $Matches[1] }
        }
    }
}
if (Test-Path Env:ATTACHMENTS_S3_ENDPOINT) { $attachmentEndpoint = $env:ATTACHMENTS_S3_ENDPOINT }
if ($attachmentEndpoint -eq 'http://minio:9000') {
    $arguments += @('--env-file', (Join-Path $deployDir '.env.silo.local'),
        '-f', (Join-Path $composeDir 'docker-compose.silo.yml'))
}
# 已启用制品能力时，所有操作使用同一份 Compose 定义。
if ($runnerConfigured) {
    $arguments += @('--env-file', $runnerEnv, '-f', (Join-Path $composeDir 'docker-compose.runner.yml'))
}
$composeArguments = $arguments
if ($runnerConfigured -and $Service -eq 'server' -and $Action -eq 'start') {
    # 定向更新后端时先等 Runner 就绪，保留 --no-deps 对其他依赖的隔离。
    Invoke-CheckedDocker -Arguments ($composeArguments + @('up', '-d', '--build', '--wait', '--wait-timeout', '300', '--no-deps', 'integration-runner'))
}

switch ($Action) {
    'start' {
        $arguments += @('up', '-d', '--build', '--wait', '--wait-timeout', '300')
        if ($Service -ne 'all') { $arguments += '--no-deps' }
    }
    'stop' { $arguments += @('stop') }
    'status' { $arguments += @('ps') }
    'logs' { $arguments += @('logs', '--tail', '80') }
}
if ($Service -ne 'all') {
    $serviceNames = @{ server = 'agent-server'; web = 'assistant-web'; embed = 'assistant-embed'; parser = 'document-parser'; runner = 'integration-runner' }
    $arguments += $serviceNames[$Service]
    if ($runnerConfigured -and $Service -eq 'server' -and $Action -ne 'start') {
        $arguments += 'integration-runner'
    }
}
Invoke-CheckedDocker -Arguments $arguments
if ($runnerConfigured -and $Action -eq 'start' -and $Service -in @('all', 'server')) {
    $probe = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'check-integration-runner.mjs') -Raw
    $probe | docker @composeArguments exec -T agent-server node --input-type=module -
    if ($LASTEXITCODE -ne 0) { throw 'The agent server cannot read the integration directory.' }
}
if ($Action -eq 'start') { Write-Host 'Platform ready: http://127.0.0.1:8080  Embed: http://127.0.0.1:5511' }
