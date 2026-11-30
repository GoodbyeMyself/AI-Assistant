# ENG-01 MCP 连接配置整理

> 本文记录当时的实施范围和验证结果。当前实现与未关闭事项见所属模块设计及[当前工作](../../../../../当前工作.md)。

连接服务同时承担注册表协调和认证配置解析。本轮将连接地址、认证配置与运行服务器配置的转换提取到 MCP 模块的 connection-configuration.ts。服务继续持有注册表及凭据读取回调。

施工先迁移纯配置转换及其错误，再通过现有连接管理、HTTP 与 Skills 回归验证 HTTPS、Origin、认证模式及发现凭据引用。核对构建、类型、Lint、架构和文档链接后归档并提交。权限、Context、Evidence、持久化格式和 ADR 沿用当前设计。

## 实施与验证

连接配置转换及统一配置错误移入 connection-configuration.ts。服务通过延迟读取当前认证配置，保留 public 和 access-token 的直接解析路径。同步清理已删除组件 README 的目录项。

服务端构建、类型检查通过。执行以下专项，42 项通过，零失败、零跳过。

```powershell
node --test tests/architecture/boundaries.test.mjs tests/mcp-1/connection-management.test.mjs tests/mcp-1/http-runtime.test.mjs tests/mcp-1/skills.test.mjs tests/mcp-1/personal-connections.test.mjs tests/mcp-1/query-evidence.test.mjs
```

回归覆盖模拟身份、本地 HTTP 以及引用重查。真实业务和部署未执行。
全仓 pnpm lint、修改源码格式、差异及本地链接检查通过。本步退出条件已满足。工具与 Skills 审批整理继续留在 ENG-01。
