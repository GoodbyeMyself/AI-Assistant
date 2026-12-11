# Business MCP

一系统一 MCP。当前维护两个独立项目：`mcp/governance`（TypeScript，包名 `@business-mcp/governance`）与 `mcp/high-quality-datasets`（Python，包名 `business-mcp-high-quality-datasets`）。各自拥有工具、Schema、认证、业务 API 集成与测试，不建设共享业务 Domain、Capability 或跨系统 Adapter，不依赖主仓源码。

Governance 当前有 23 个 YAML 工具：11 read、8 write、4 destructive，覆盖数据源、元数据、设备和采集任务。正常业务 Bearer 经原网关内省，原系统最终授权；静态业务 Skills 通过 MCP Resources 发布。

High Quality Datasets 是只读服务，98 个 YAML 工具按 16 个配置域组织，另有 12 项静态 Skills。使用 Python 3.12 与 uv 管理，票证经业务系统 getInfo 内省，不提供任何写操作。

## 工程文档

- [文档导航](docs/文档导航.md)
- [当前工作](docs/当前工作.md)

## 开发与验证

Node.js >=22.13.0，包管理器 pnpm@10.32.1。所有 pnpm 命令由用户本人执行，Codex 不直接或间接触发。用户按实际前提执行 install、format:check、build、typecheck、test；本仓未定义 lint。Mock 与真实账号/业务/部署分别验收。

High Quality Datasets 需要 Python >=3.12 与 uv：在 `mcp/high-quality-datasets` 下执行 `uv sync --extra dev`、`uv run ruff check src tests`、`uv run ruff format --check src tests`、`uv run pytest`；仓根提供 `pnpm check:hqd` 与 `pnpm test:hqd` 两个转发脚本。该目录由 uv 管理，已从 pnpm workspace 排除。

生产目标为 TLS Streamable HTTP；stdio 为开发与协议测试。打包命令 pack:governance 会内部构建及组装依赖，产物在 deploy/out/governance；pack:hqd 只复制已审阅内容到 deploy/out/high-quality-datasets 并生成工具摘要，依赖同步发生在镜像构建阶段。开发部署不自动备份，不删除回执、审计卷、索引秘密或运行镜像。

当前源码存在不证明已经部署或通过真实业务验收，结果以各专题的验收记录为准。
