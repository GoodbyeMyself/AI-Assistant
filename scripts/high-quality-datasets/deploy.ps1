param(
    [switch]$NoBuild,
    [switch]$CheckOnly
)

$ErrorActionPreference = "Continue"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$composeFile = Join-Path $root "deploy/docker-compose.yml"
$envLocal = Join-Path $root "deploy/.env.local"
$envSecrets = Join-Path $root "deploy/.env.secrets.local"

foreach ($path in @($composeFile, $envLocal, $envSecrets)) {
    if (-not (Test-Path $path)) { Write-Error "缺少部署文件: $path"; exit 2 }
}

# 两个 env 文件必须同时提供：非秘密配置与凭据分离保存。
$composeArgs = @(
    "compose", "--project-name", "assistant-mcp",
    "--env-file", $envLocal, "--env-file", $envSecrets,
    "-f", $composeFile
)

& docker @composeArgs config --quiet
if ($LASTEXITCODE -ne 0) { Write-Error "Compose 配置解析失败"; exit 2 }
if ($CheckOnly) { Write-Host "配置校验通过（未启动容器）。"; exit 0 }

Write-Host "打包发行目录..."
& node (Join-Path $PSScriptRoot "pack-hqd.mjs") 2>&1 | ForEach-Object { Write-Host $_ }
if ($LASTEXITCODE -ne 0) { Write-Error "pack 失败"; exit 1 }

$upArgs = @("up", "-d", "--no-deps", "--wait", "--wait-timeout", "300", "high-quality-datasets")
if (-not $NoBuild) { $upArgs += "--build" }

& docker @composeArgs @upArgs 2>&1 | ForEach-Object { Write-Host $_ }
if ($LASTEXITCODE -ne 0) { Write-Error "Compose 启动失败"; exit 1 }

$names = & docker ps --filter "label=com.docker.compose.service=high-quality-datasets" --format "{{.Names}}"
if (-not $names) { Write-Error "未找到运行中的容器"; exit 1 }
$failed = $false
foreach ($name in $names) {
    $status = (& docker inspect -f "{{.State.Health.Status}}" $name).Trim()
    if ($status -ne "healthy") { Write-Warning "$name 健康状态异常: $status"; $failed = $true }
    else { Write-Host "$name 健康检查通过" }
}

# 只读服务已发布本机回环端口，可额外核对健康与匿名拒绝。
try {
    $health = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 -Uri "http://127.0.0.1:3102/health"
    Write-Host "GET /health = $($health.StatusCode)"
} catch {
    Write-Warning "GET /health 失败: $($_.Exception.Message)"; $failed = $true
}
try {
    Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 -Method Post -Uri "http://127.0.0.1:3102/mcp" `
        -ContentType "application/json" -Body '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | Out-Null
    Write-Warning "匿名 MCP 调用未被拒绝"; $failed = $true
} catch {
    $code = $_.Exception.Response.StatusCode.value__
    if ($code -eq 401) { Write-Host "匿名 MCP 调用被拒绝（401）" }
    else { Write-Warning "匿名 MCP 调用返回异常状态: $code"; $failed = $true }
}

if ($failed) { Write-Error "部署完成但存在异常项。"; exit 1 }
Write-Host "high-quality-datasets 部署与健康核对完成。"
