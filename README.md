# Business MCP

一系统一 MCP。当前仅维护 `mcp/product-a`，包名 `@business-mcp/product-a`，独立拥有工具、Schema、认证、业务 API、脱敏审计、写回执、Skills 与测试。不建设共享业务 Domain、Capability 或跨系统 Adapter，不依赖主仓源码。

Product A 当前有 22 个 YAML 工具：10 read、8 write、4 destructive，覆盖数据源、元数据、设备和采集任务。正常业务 Bearer 经原网关内省，原系统最终授权；静态业务 Skills 通过 MCP Resources 发布。

## 工程文档

- [产品需求](docs/01、产品需求/01、产品需求.md)、[总体架构](docs/02、架构设计/01、总体架构.md)。
- [工具与 API](docs/03、功能设计/01、ProductA/02、工具与API映射.md)、[认证](docs/03、功能设计/01、ProductA/03、认证与调用.md)、[脱敏审计](docs/03、功能设计/01、ProductA/05、脱敏与审计.md)、[Skills](docs/03、功能设计/01、ProductA/06、业务Skills.md)。
- [当前进度](docs/01、当前进度.md)、[待办](docs/02、待办清单.md)、[验证状态](docs/03、验证状态.md)、[当前变更计划](docs/04、当前变更计划.md)。
- [开发流程](docs/04、开发规范/01、开发流程.md)、[部署与更新](docs/05、部署运维/01、部署与更新.md)。

## 开发与验证

Node.js >=22.13.0，包管理器 pnpm@10.32.1。所有 pnpm 命令由用户本人执行，Codex 不直接或间接触发。用户按实际前提执行 install、format:check、build、typecheck、test；本仓未定义 lint。Mock 与真实账号/业务/部署分别验收。

生产目标为 TLS Streamable HTTP；stdio 为开发与协议测试。打包命令 pack:product-a 会内部构建及组装依赖，产物在 deploy/out/product-a。开发部署不自动备份，不删除回执、审计卷、索引秘密或运行镜像。

当前源码存在不证明已经部署或通过真实业务验收，结果以验证状态和任务记录为准。
