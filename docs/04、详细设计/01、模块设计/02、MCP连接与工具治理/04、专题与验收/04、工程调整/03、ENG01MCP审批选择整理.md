# ENG-01 MCP 审批选择整理

> 本文记录当时的实施范围和验证结果。当前实现与未关闭事项见所属模块设计及[当前工作](../../../../../当前工作.md)。

将工具选择、Skills 只读依赖和名称校验提取到 connection-approval.ts。服务负责权限、修订号、发现归属、内容重查和提交。先迁移选择规则，再执行构建、Lint 和现有连接管理、Skills、架构专项，验证原有批准与拒绝行为。

## 验收记录

已提取工具选择、Skills 依赖判定及名称校验。审核后重读、租户和操作者归属检查、有效期、修订号及原提交路径留在连接服务。无权限、Context、Evidence 契约或 ADR 变更。

pnpm build:server、pnpm --filter @assistant/agent-server typecheck、pnpm lint 和差异检查通过。以下命令执行 38 项，全部通过，无跳过。

    node --test tests/architecture/boundaries.test.mjs tests/mcp-1/connection-management.test.mjs tests/mcp-1/skills.test.mjs tests/mcp-1/http-runtime.test.mjs

测试覆盖现有模拟身份与本地 HTTP 设施，真实业务链路未执行。本轮退出条件已满足。
