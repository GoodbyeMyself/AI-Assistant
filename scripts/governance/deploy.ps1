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

# 旧服务仍运行时，共用卷和旧 DNS 别名会产生两个写入实例。
$legacy = & docker ps --filter "label=com.docker.compose.project=assistant-mcp" --filter "label=com.docker.compose.service=product-a" --format "{{.Names}}"
if ($LASTEXITCODE -ne 0) { Write-Error "无法核对旧服务的运行状态"; exit 2 }
if ($legacy) { Write-Error "请停止旧 MCP 服务后再切换：$legacy"; exit 2 }

$upArgs = @("up", "-d", "--no-deps", "--wait", "--wait-timeout", "300", "governance")
if (-not $NoBuild) { $upArgs += "--build" }

& docker @composeArgs @upArgs 2>&1 | ForEach-Object { Write-Host $_ }
if ($LASTEXITCODE -ne 0) { Write-Error "Compose 启动失败"; exit 1 }

# 该服务未发布宿主机端口，只核对容器健康状态。
$names = & docker ps --filter "label=com.docker.compose.service=governance" --format "{{.Names}}"
if (-not $names) { Write-Error "未找到运行中的 governance 容器"; exit 1 }
$failed = $false
foreach ($name in $names) {
    $status = (& docker inspect -f "{{.State.Health.Status}}" $name).Trim()
    if ($status -ne "healthy") { Write-Warning "$name 健康状态异常: $status"; $failed = $true }
    else { Write-Host "$name 健康检查通过" }
}
if ($failed) { Write-Error "部署完成但存在异常项。"; exit 1 }
Write-Host "governance 部署与健康核对完成。"
