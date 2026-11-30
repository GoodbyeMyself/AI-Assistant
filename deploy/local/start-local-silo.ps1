# Initialize the private local Silo bucket and configure the platform client.
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'initialize-local.ps1')
$deployDir = Split-Path $PSScriptRoot -Parent
$credentialsPath = Join-Path $deployDir '.env.silo.local'
$platformPath = Join-Path $deployDir '.env.local'
$endpoint = 'http://minio:9000'
$platformLines = [IO.File]::ReadAllLines($platformPath)

# Protect external or higher-precedence configuration from being shadowed.
$overridePath = Join-Path (Split-Path $deployDir -Parent) '.env'
$connectionPattern = '^ATTACHMENTS_S3_(ENDPOINT|BUCKET|ACCESS_KEY|SECRET_KEY)='
if ((Test-Path -LiteralPath $overridePath) -and
    ([IO.File]::ReadAllLines($overridePath) | Where-Object { $_ -match $connectionPattern })) {
    throw 'Remove the attachment connection override from the root .env before local setup.'
}
if (Get-ChildItem Env: | Where-Object { $_.Name -match '^ATTACHMENTS_S3_(ENDPOINT|BUCKET|ACCESS_KEY|SECRET_KEY)$' }) {
    throw 'Remove attachment connection overrides from this shell before local setup.'
}
foreach ($line in $platformLines) {
    if ($line -match '^ATTACHMENTS_S3_ENDPOINT=(.+)$' -and $Matches[1] -notin @($endpoint, 'http://assistant-silo:9000')) {
        throw 'An external attachment endpoint is already configured.'
    }
}

# Generate credentials without changing credentials already used by the storage volume.
function New-SiloSecret {
    $bytes = New-Object byte[] 32
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $random.GetBytes($bytes) } finally { $random.Dispose() }
    return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
}

if (-not (Test-Path -LiteralPath $credentialsPath)) {
    $admin = New-SiloSecret
    $client = New-SiloSecret
    [IO.File]::WriteAllLines($credentialsPath, [string[]]@(
        'SILO_ROOT_USER=silo-local-admin',
        "SILO_ROOT_PASSWORD=$admin",
        "SILO_ATTACHMENT_SECRET=$client"
    ), [Text.UTF8Encoding]::new($false))
}
$clientLine = [IO.File]::ReadAllLines($credentialsPath) |
    Where-Object { $_ -match '^SILO_ATTACHMENT_SECRET=[A-Fa-f0-9]{64}$' } |
    Select-Object -First 1
if (-not $clientLine) { throw 'Missing local Silo service credential.' }

docker network inspect assistant-attachment-storage *> $null
if ($LASTEXITCODE -ne 0) {
    docker network create --internal assistant-attachment-storage | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the attachment storage network.' }
}

docker volume inspect assistant-silo_silo-data *> $null
if ($LASTEXITCODE -ne 0) {
    docker volume create assistant-silo_silo-data | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the MinIO data volume.' }
}

$composeDir = Join-Path $deployDir 'compose'
# 与平台启动器使用相同的相对挂载路径基准。
$composeArgs = @('compose', '--project-name', 'assistant-agents', '--project-directory', $deployDir,
    '--env-file', $credentialsPath, '--env-file', $platformPath)
$rootEnv = Join-Path (Split-Path $deployDir -Parent) '.env'
if (Test-Path -LiteralPath $rootEnv) { $composeArgs += @('--env-file', $rootEnv) }
foreach ($file in @('docker-compose.postgres.yml', 'docker-compose.yml',
        'docker-compose.integration.yml', 'docker-compose.silo.yml')) {
    $composeArgs += @('-f', (Join-Path $composeDir $file))
}
& docker @composeArgs up -d --wait --wait-timeout 90 minio
if ($LASTEXITCODE -ne 0) { throw 'Silo startup failed.' }
& docker @composeArgs run --rm --no-deps initialize-minio
if ($LASTEXITCODE -ne 0) { throw 'Silo bucket initialization failed.' }

$clientSecret = $clientLine.Substring('SILO_ATTACHMENT_SECRET='.Length)
$platformLines = @($platformLines | Where-Object { $_ -notmatch $connectionPattern })
$platformLines += @(
    "ATTACHMENTS_S3_ENDPOINT=$endpoint",
    'ATTACHMENTS_S3_BUCKET=assistant-attachments',
    'ATTACHMENTS_S3_ACCESS_KEY=assistant-attachments',
    "ATTACHMENTS_S3_SECRET_KEY=$clientSecret"
)
[IO.File]::WriteAllLines($platformPath, [string[]]$platformLines, [Text.UTF8Encoding]::new($false))
Write-Host 'Local Silo bucket and application credentials are ready.'
