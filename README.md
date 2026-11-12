# Business MCP

一系统一 MCP。当前维护两个独立项目：`mcp/product-a`（TypeScript，包名 `@business-mcp/product-a`）与 `mcp/high-quality-datasets`（Python，包名 `business-mcp-high-quality-datasets`）。各自拥有工具、Schema、认证、业务 API 集成与测试，不建设共享业务 Domain、Capability 或跨系统 Adapter，不依赖主仓源码。

Product A 当前有 22 个 YAML 工具：10 read、8 write、4 destructive，覆盖数据源、元数据、设备和采集任务。正常业务 Bearer 经原网关内省，原系统最终授权；静态业务 Skills 通过 MCP Resources 发布。

High Quality Datasets 是只读服务，98 个 YAML 工具按 16 个配置域组织，另有 3 个静态 Skills（数据集概览、质量排查、流程待办）。使用 Python 3.12 与 uv 管理，票证经业务系统 getInfo 内省，不提供任何写操作。

## 工程文档

- [产品需求](docs/01、产品需求/01、产品需求.md)、[总体架构](docs/02、架构设计/01、总体架构.md)。
- [工具与 API](docs/03、功能设计/01、ProductA/02、工具与API映射.md)、[认证](docs/03、功能设计/01、ProductA/03、认证与调用.md)、[脱敏审计](docs/03、功能设计/01、ProductA/05、脱敏与审计.md)、[Skills](docs/03、功能设计/01、ProductA/06、业务Skills.md)。
- High Quality Datasets：[需求](docs/03、功能设计/02、HighQualityDatasets/01、需求说明.md)、[工具与 API](docs/03、功能设计/02、HighQualityDatasets/02、工具与API映射.md)、[认证与调用](docs/03、功能设计/02、HighQualityDatasets/03、认证与调用.md)。
- [当前进度](docs/01、当前进度.md)、[待办](docs/02、待办清单.md)、[验证状态](docs/03、验证状态.md)、[当前变更计划](docs/04、当前变更计划.md)。
- [开发流程](docs/04、开发规范/01、开发流程.md)、[部署与更新](docs/05、部署运维/01、部署与更新.md)。

## 开发与验证

Node.js >=22.13.0，包管理器 pnpm@10.32.1。所有 pnpm 命令由用户本人执行，Codex 不直接或间接触发。用户按实际前提执行 install、format:check、build、typecheck、test；本仓未定义 lint。Mock 与真实账号/业务/部署分别验收。

High Quality Datasets 需要 Python >=3.12 与 uv：在 `mcp/high-quality-datasets` 下执行 `uv sync --extra dev`、`uv run ruff check src tests`、`uv run ruff format --check src tests`、`uv run pytest`；仓根提供 `pnpm check:hqd` 与 `pnpm test:hqd` 两个转发脚本。该目录由 uv 管理，已从 pnpm workspace 排除。

生产目标为 TLS Streamable HTTP；stdio 为开发与协议测试。打包命令 pack:product-a 会内部构建及组装依赖，产物在 deploy/out/product-a；pack:hqd 只复制已审阅内容到 deploy/out/high-quality-datasets 并生成工具摘要，依赖同步发生在镜像构建阶段。开发部署不自动备份，不删除回执、审计卷、索引秘密或运行镜像。

当前源码存在不证明已经部署或通过真实业务验收，结果以验证状态和任务记录为准。
