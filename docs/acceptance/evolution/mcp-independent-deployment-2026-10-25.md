# MCP 独立部署验收（2026-10-25）

对应 ADR-044。用户明确要求直接更新环境，本轮据此执行检查、打包和部署，不修改业务数据或历史写入回执。

## 检查与测试

- `pnpm lint`：通过。首次发现环境凭证读取函数没有 await 的规范错误，改为显式 Promise 返回后通过。
- `pnpm typecheck`：通过，含全仓 build。
- `pnpm test`：84/84 通过，含动态连接、离线隔离、冷却重连、配置撤销、迟到连接释放、官方 Deep Agents 离线运行、旧审批拒绝及 AG-UI 回归。业务接口主要使用 Mock/协议夹具，不冒充真实业务接口测试。
- `pnpm test:identity-http`：3/3 通过。
- `pnpm pack:local`：成功，打包不读取 MCP 仓库。依赖仓库部分请求约 18 秒，最终完成；构建存在已有前端 chunk 大小提示，无阻断错误。
- 两仓 Compose config、PowerShell/JavaScript/TypeScript 语法及 Git 空白检查通过。初始化重复执行未改变原环境和连接文件。

## 真实容器部署

1. 保留旧平台三个镜像 ID 作为本机回退依据。
2. 停止 `assistant-mcp-product-a-mcp-1`。
3. 执行平台 `deploy/local-compose.ps1 start`，仅更新 `assistant-agents`。三应用镜像构建完成，镜像内 284 条依赖链接校验通过，PostgreSQL 保持运行。
4. MCP 仍处于停止状态时执行 `node deploy/verify-local.mjs`，平台四服务、8080/5511 页面、3411 API 和未登录 401 均通过。
5. 使用 MCP 自己的 `deploy/.env.local` 与 Compose 恢复 `assistant-mcp`，不读取平台环境文件、不重建 MCP 业务代码。MCP 恢复 healthy。

## 真实发现与文件热加载

在更新后的 Agent Server 容器内，使用发行包的 DynamicMcpRuntime、HTTP 配置读取器和真实 MCP 连接执行验证，不调用任何业务写工具：

- 真实 MCP 发现返回 22 个获批工具，状态 ready。
- 同一管理器读取实际只读挂载的 `servers.json`；宿主将连接临时改为 enabled=false，管理器下次 snapshot 返回 0 工具、disabled。
- 宿主按原始字节还原同一文件，同一管理器下次 snapshot 恢复 22 工具、ready。
- 测试前后 Agent Server 的 StartedAt 一致，未重启平台；配置保留原 1 个 Server、22 项批准。
- 最后再次执行平台健康检查通过，MCP running/healthy。

这是生产容器内真实 SDK/连接管理器与真实 MCP 的发现集成验证，不是已登录浏览器的新业务 Run。
真实文件已还原，临时禁用只用于本轮有界验收，没有后台循环或自动重发业务调用。

## 身份、数据与范围

MCP 自己的环境文件由既有运行容器的认证密钥迁移生成，已被 Git 忽略，不打印密钥、不旋转凭证。
平台使用独立连接 JSON，MCP 使用自己的部署环境文件，匹配凭证由部署方分别提供。
PostgreSQL、业务数据库与 MCP 写入回执卷未删除，未清理 pending 回执，未执行 CRUD 验收脚本。

浏览器刷新原管理端后进入真实登录页，旧登录态已失效；本轮未重新输入验证码或完成新的业务查询。
后续用户重新登录后，可从业务页打开助手进行真实查询。审批、来源再鉴权的代码回归已通过，不能把本轮发现验证描述为新的浏览器业务查询验收。

入口：管理端 http://127.0.0.1:19001 、门户 http://127.0.0.1:19002 、独立助手 http://127.0.0.1:8080/assistant 。
