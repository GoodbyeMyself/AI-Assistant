# ENG-01 MCP 模块边界整理

> 本文记录当时的实施范围和验证结果。当前实现与未关闭事项见所属模块设计及[当前工作](../../../../../当前工作.md)。

## 需求与范围

消除 agent-server 的 modules 对 composition 的反向依赖。仅迁移 MCP HTTP 配置、管理发现及其公共类型，保留现有认证、审批、业务执行、Context 与 Evidence 行为，不新增包或权限契约。

## 设计与施工

1. 将 HTTP 配置校验、管理发现与凭据辅助函数归入 modules/mcp/http-management.ts；composition 负责运行装配，保留原导出入口供现有调用者使用。
2. MCP 连接服务、仓储、审计直接引用所属模块。沿用现有发现函数注入点，不改变构造参数和默认行为。
3. 扩展现有 TypeScript 架构检查，禁止 modules 导入 composition，覆盖直接路径和别名及正反例。
4. 执行构建、类型、Lint、架构及 MCP 回归，审阅差异并归档记录、本地提交。

## 验收标准

生产模块无 composition 依赖；架构扫描非空且违规反例被拦截；相关门禁通过。真实 MCP、模型与数据库验证分别记录，不把 Mock 测试视为真实业务验证。

## 验证记录

2026-11-09：迁移完成；迁移实现逐字核对通过，仅新增导出，认证与发现逻辑未改动。

- `pnpm test:architecture`：3 通过、0 失败，覆盖真实源码及直接路径、类型、转导出、动态导入、require、别名反例。
- `pnpm build:server`：首次因遗漏保留 Zod 导入失败，恢复后复跑通过。
- `pnpm --filter @assistant/agent-server typecheck`：通过。
- `pnpm lint`：首次报告遗漏 Zod 与未使用 ServiceError 导入，已修正；复跑通过。
- `node --test tests/mcp-1/connection-management.test.mjs tests/mcp-1/personal-connections.test.mjs tests/mcp-1/http-runtime.test.mjs tests/mcp-1/protection-audit.test.mjs tests/mcp-1/skills.test.mjs tests/identity/auth-configuration-preflight.test.mjs`：42 通过、2 条件跳过、0 失败。覆盖合成与本地 HTTP 协议集成，不代表真实业务 MCP 验收；数据库两项未执行。

修改源码格式检查、git diff --check 均通过。迁移范围内本地文档链接核对通过。

权限、Context、Evidence 契约与 ADR 无变化。本次退出条件满足，后续 HTTP 与 ChatWorkspace 拆分仍由 ENG-01 待办维护。本任务不部署。
