# High Quality Datasets MCP

DataForge 业务系统的只读 MCP 服务。包名 `business-mcp-high-quality-datasets`，源码 `mcp/high-quality-datasets`，按“一系统一 MCP”独立部署，不依赖本仓其他 MCP 的源码。

当前 98 个只读工具，按 16 个配置域组织：dataset、project、datasource、datacollection、preprocess、sample-processing、label、metadata、dataset-sample、quality-task、quality-rule、quality-issue、quality-report、quality-score、workbench、workflow。不提供任何写、删除或状态变更工具。

## 目录

| 位置 | 职责 |
| --- | --- |
| `src/hqd_mcp/config.py` | 环境变量与限制参数 |
| `src/hqd_mcp/tools/` | YAML 契约、加载器与只读执行流水线 |
| `src/hqd_mcp/api/` | 出站网关调用（Bearer、clientid、CSRF、超时、体积） |
| `src/hqd_mcp/auth/` | 票证内省、请求上下文与 ASGI 认证中间件 |
| `src/hqd_mcp/security/` | 凭据字段移除与结构/体积限制 |
| `src/hqd_mcp/audit/` | 只含计数与主体引用的审计事件 |
| `src/hqd_mcp/server.py` | 低层 MCP Server 组装 |
| `tools/<domain>/<tool>.yaml` | 一工具一文件，按业务域分目录 |
| `tests/` | 配置契约、执行流水线、认证与治理测试 |

## 环境变量

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `HQD_BASE_URL` | 是 | 业务网关绝对地址；HTTP 需同时设 `HQD_ALLOW_HTTP=true` |
| `HQD_CLIENT_ID` | 是 | 复用业务系统现有 clientid |
| `HQD_CSRF_TOKEN` | 否 | 出站 `X-Csrf-Token` |
| `HQD_MCP_TOOLS_DIR` | 否 | 工具目录；未设置时服务无工具 |
| `HQD_MCP_HOST` / `HQD_MCP_PORT` | 否 | 默认 `127.0.0.1:3102` |
| `HQD_MCP_PATH` | 否 | 默认 `/mcp` |
| `HQD_MCP_ALLOWED_HOSTS` | 否 | Host 白名单，逗号分隔 |
| `HQD_MCP_REQUIRE_AUTH` | 否 | 默认 `true`；`HQD_ENV=production` 时不允许关闭 |
| `HQD_TIMEOUT_SECONDS` | 否 | 默认 15，范围 1-60 |
| `HQD_MAX_RESPONSE_BYTES` | 否 | 默认 1 MiB，上限 8 MiB |
| `HQD_PAGE_SIZE_DEFAULT` / `HQD_PAGE_SIZE_MAX` | 否 | 默认 20 / 50；上限不可超过 50 |

## 运行

```bash
uv sync --extra dev
HQD_BASE_URL=https://ruoyi.example.com HQD_CLIENT_ID=<clientid> HQD_MCP_TOOLS_DIR=tools \
  uv run python -m hqd_mcp --transport http
```

stdio 仅用于协议与列举验证；stdio 不带 HTTP 头，没有业务身份，业务调用会被拒绝。

## 门禁

```bash
uv run ruff check src tests
uv run ruff format --check src tests
uv run pytest
```

源码包含 12 项静态 Skills。历史 Ruff、pytest、真实票证和 CSRF 验证范围见[专题记录](../../docs/04、详细设计/01、模块设计/02、HighQualityDatasets/04、专题与验收/平台发现兼容/02、实施与验收.md)。

## 打包与部署

仓根执行 `node scripts/high-quality-datasets/pack-hqd.mjs`（或 `pnpm pack:hqd`）生成 `deploy/out/high-quality-datasets`，包含源码、工具、锁文件与 `tools-digest.json`；随后由 `deploy/services/high-quality-datasets/Dockerfile` 构建镜像，依赖在构建阶段按锁文件同步。Compose 服务名 `high-quality-datasets`，无数据卷，配置项见 [部署与更新](../../docs/07、部署运维/01、部署与更新.md)。
