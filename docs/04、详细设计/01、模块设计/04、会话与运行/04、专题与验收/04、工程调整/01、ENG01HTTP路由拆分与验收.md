# ENG-01 HTTP 路由拆分

> 本文记录当时的实施范围和验证结果。当前实现与未关闭事项见所属模块设计及[当前工作](../../../../../当前工作.md)。

## 需求与验收

HTTP api.ts 同时承担认证、限流、公共请求处理及多个功能路由，修改范围难以隔离。保持路径、方法、响应、认证、限流及异常行为，将功能路由组织成可独立阅读的 HTTP 模块。不新增接口、权限、依赖或路由框架。

验收：公开路由顺序、统一身份认证、取消请求限流豁免、统一错误与安全头不变；未知路径/方法不被错误接管；已有功能回归通过；新增路由边界测试覆盖拒绝、限流及请求体边界。

## 设计与施工

1. 提取 ApiHandlerOptions、JSON/请求体/SSE 助手及共享限流器到 HTTP 支持模块，api.ts 保留原 createApiHandler、FixedWindowRateLimiter 导出。
2. 按原判断顺序提取公开认证、追踪反馈、附件、MCP、模型和会话运行路由。未匹配返回 undefined，错误继续向外抛，由入口统一处理；认证后功能只接收入口解析的可信主体。会话集合与会话运行分段保留原调用位置。
3. 添加端到端 HTTP 入口边界测试，执行服务端构建、类型检查、Lint、架构及相关功能回归。
4. 审阅迁移差异、更新设计进度与待办、归档验收并本地提交。不部署。

## 安全与契约

不改变平台/业务身份、Context/Evidence、附件权限、来源重查与审批语义，不新增 ADR。公开认证仍执行原账户认证及 Origin 检查；普通功能仍由统一身份认证和服务层权限校验保护。请求体仅由匹配分支消费，SSE 取消与游标行为保持。

## 验证记录

2026-11-09 完成实现。api.ts 从 1049 行降至 222 行；六个功能路由文件分别为 64～151 行。公共处理归 http-support.ts，服务依赖类型归 api-options.ts；原 createApiHandler 与 FixedWindowRateLimiter 导出保留。

### 实际命令与结果

- `pnpm build:server`：通过，未安装依赖。
- `pnpm --filter @assistant/agent-server typecheck`：通过。
- `pnpm lint`：通过。
- `node --test tests/http-routing/routing.test.mjs`：新增入口边界 6 项通过。
- `pnpm test:http-routing`：新增脚本含依赖构建实际复跑通过，6 项通过，已接入根测试。
- 使用 `node --test --test-concurrency=1` 执行以下文件：176 项，165 通过、11 数据库条件跳过、0 失败。范围为架构、AG-UI endpoint/command/hitl/host-action、Session 排序分页、模型管理及范围、用量、附件、MCP 连接管理及个人连接退役、宿主交接与平台账号、运行追踪/治理/运维、安全与新增 HTTP 路由边界。

完整回归命令：

```powershell
node --test --test-concurrency=1 tests/architecture/boundaries.test.mjs tests/ag-ui-endpoint/endpoint.test.mjs tests/ag-ui-command/command.test.mjs tests/ag-ui-hitl/hitl.test.mjs tests/ag-ui-host-action/host-action.test.mjs tests/session-order/session-order.test.mjs tests/session-order/session-pagination.test.mjs tests/models/model-management.test.mjs tests/models/scoped-models.test.mjs tests/usage/token-usage.test.mjs tests/attachments/attachments.test.mjs tests/mcp-1/connection-management.test.mjs tests/mcp-1/personal-connections.test.mjs tests/identity/host-handoff.test.mjs tests/identity/platform-accounts.test.mjs tests/run-traces/run-traces.test.mjs tests/run-traces/governance.test.mjs tests/run-traces/operations.test.mjs tests/security/security.test.mjs tests/http-routing/routing.test.mjs
```

测试使用显式模拟身份、合成模型及本地 HTTP 测试设施。11 项跳过覆盖 PostgreSQL 清理、归档、运维、反馈、正文、偏好及会话分页，不计为数据库通过。真实模型、真实业务 MCP、浏览器及部署未执行；根全量 pnpm test 未执行。

### 审阅与退出

将功能路由调用展开后，以 TypeScript 语法树比对原入口 try 块，判断结构、参数、字面量与顺序一致；5 个共享函数/类迁移语法树一致，忽略格式、注释与必要 export。首次文本 Token 比较受 Prettier 尾逗号与模板扫描影响，改用语法树结构核对通过，不以格式检查代替行为回归。

新增测试覆盖公开入口、鉴权先行、跨功能共用限流、取消豁免、JSON 与 64KiB 上限、未知方法/路径、内部错误隐藏及账户认证不回退。security-review 审阅范围限于迁移涉及的认证、输入和响应边界，无新增权限、存储、业务契约或 ADR。

本次全部修改源码及 package.json 的 Prettier 检查通过；git diff --check 和修改文档本地链接检查通过。入口职责拆分退出条件已满足；ChatWorkspace 与 connection-service 内部职责拆分仍由 ENG-01 待办维护。
