# 为 deploy/.env.local 补齐部署所需的配置和密钥，保留已有值。
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$deployDir = Split-Path $PSScriptRoot -Parent
$environmentPath = Join-Path $deployDir '.env.local'

# New LocalSecret.
function New-LocalSecret {
    $randomBytes = New-Object byte[] 32
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $random.GetBytes($randomBytes) } finally { $random.Dispose() }
    return [BitConverter]::ToString($randomBytes).Replace('-', '').ToLowerInvariant()
}
$lines = [Collections.Generic.List[string]]::new()
if (Test-Path -LiteralPath $environmentPath) {
    $lines.AddRange([IO.File]::ReadAllLines($environmentPath))
} else {
    $databasePassword = New-LocalSecret
    $lines.AddRange([string[]]@('DEPLOYMENT_ID=local', 'POSTGRES_LOCAL_PORT=55432',
        "POSTGRES_PASSWORD=$databasePassword",
        "TEST_DATABASE_URL=postgresql://assistant:${databasePassword}@127.0.0.1:55432/assistant_test"))
}
if (-not ($lines | Where-Object { $_ -match '^RUN_TRACE_ENCRYPTION_KEY=' })) {
    $lines.Add('RUN_TRACE_ENCRYPTION_KEY=' + (New-LocalSecret))
}
if (-not ($lines | Where-Object { $_ -match '^MODEL_ENCRYPTION_KEY=' })) {
    $lines.Add('MODEL_ENCRYPTION_KEY=' + (New-LocalSecret))
}
if (-not ($lines | Where-Object { $_ -match '^PLATFORM_EXTENSIONS=' })) {
    $lines.Add('PLATFORM_EXTENSIONS=[{"moduleSpecifier":"@assistant/platform-host-navigation-extension","approval":{"id":"host-navigation","version":"1.0.0","manifestDigest":"0c8645da7bb1745266ad75c45b0136df9e9048b6785b4a224dc9097da5447377"}}]')
}
if (-not ($lines | Where-Object { $_ -match '^MODEL_PROVIDER_CATALOG_HOST_DIR=' })) { $lines.Add('MODEL_PROVIDER_CATALOG_HOST_DIR=./model-providers') }
if (-not ($lines | Where-Object { $_ -match '^MODEL_PROVIDER_TRUST=' })) { $lines.Add('MODEL_PROVIDER_TRUST=') }
[IO.File]::WriteAllLines($environmentPath, $lines, [Text.UTF8Encoding]::new($false))
Write-Host 'Platform environment initialized; existing credentials preserved.'
