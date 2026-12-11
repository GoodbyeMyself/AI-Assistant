# Assistant Transport

浏览器侧的版本化 Agent API 客户端，封装 Session、Message、Run、ContextSnapshot、Evidence、MCP 连接/发现/审批、模型管理/测试、平台扩展状态、附件、Token 用量、脱敏审计查询和 iframe 票据请求。

## 流式能力

`AssistantApiTransport.watchRun` 保留私有 `AssistantEvent` 兼容路径；默认 Shared Chat Core 通过
`AgUiChatAgentPort.watchRun` 消费 `/runs/{id}/ag-ui/events`。两条路径读取同一持久 Run 日志，
维护各自游标和去重集合，并在网络中断后按配置重连。事件进入 UI 前会通过共享契约校验。

Run 创建、状态查询、显式取消、Session、ContextSnapshot 与 Evidence 仍使用受治理 REST；切换
AG-UI 事件格式不会建立第二个 Run，也不会把客户端 Context 或 Tool 当成授权依据。

Human-in-the-loop 暂停使用标准 AG-UI interrupt outcome。默认 Shared Chat Core 通过
`resumeRun` 调用受控 `/runs/{id}/resume`，标准 AG-UI 客户端则使用 `RunAgentInput.resume[]`；两条
入口复用同一个服务端中断记录和续跑机制，不允许普通新消息绕过审批。A2UI 字段提交与写入批准是独立步骤。

## 安全边界

- 每个请求通过 `getAccessCredential` 获取当前短期凭证。
- 不持久化模型 API Key 或长期业务 Token。
- Evidence 解析由服务端再次授权。
- 附件以原始字节上传，下载返回 Blob；访问和删除仍需服务端归属校验。
- REST 遇到 401 时可通过 onUnauthenticated 刷新凭证并重试一次；SSE 按自身重连策略处理。

## 验证

```bash
pnpm --filter @assistant/assistant-transport build
pnpm --filter @assistant/assistant-transport typecheck
pnpm test:transport
pnpm test:ag-ui-endpoint
pnpm test:attachments
```

命令由用户在主仓根目录执行。本包没有独立 test 脚本，相关客户端回归在根目录专项中维护。

## 目录结构

```text
assistant-transport/
├── src/  # 源码实现
│   ├── chat/  # 会话、Run、附件与来源 API
│   │   ├── ag-ui-port.ts  # AG-UI 聊天适配
│   │   ├── attachments.ts  # 附件策略、上传、下载与移除
│   │   ├── port.ts  # 聊天最小端口
│   │   ├── runs.ts  # Run、ContextSnapshot 与 Evidence API
│   │   └── sessions.ts  # 会话与消息 API
│   ├── client/  # 凭证、HTTP、错误与客户端组合
│   │   ├── api-transport.ts  # 兼容公共 API 的委托门面
│   │   ├── errors.ts  # 结构化 HTTP 错误
│   │   ├── http-client.ts  # 认证、JSON 请求与错误处理
│   │   └── options.ts  # 凭证获取、请求与重连配置
│   ├── host/  # 嵌入票据 API
│   │   └── embed.ts  # 嵌入票据创建与兑换
│   ├── management/  # 管理资源 API
│   │   ├── mcp.ts  # MCP 配置、发现、审批与扩展状态
│   │   ├── models.ts  # 模型配置与连接测试
│   │   ├── traces.ts  # 追踪、保留、归档与密钥操作 API
│   │   └── usage.ts  # 用量与脱敏审计 API
│   ├── streaming/  # 事件解码、去重与续传
│   │   ├── run-events.ts  # 事件校验、游标与重连
│   │   └── sse.ts  # SSE 帧解码
│   ├── types/  # 资源类型
│   │   └── resources.ts  # 资源 DTO
│   └── index.ts  # 公共导出入口
├── package.json  # 包依赖与脚本
├── README.md  # 模块使用与职责说明
├── tsconfig.build.json  # 构建配置
└── tsconfig.json  # 类型检查配置
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** 平台客户端层：client 统一凭证、请求和错误，chat/management/host 按资源组织 API，streaming 处理事件解码与续传，types 保存资源类型；门面保持调用方式一致。

公共入口仍为 `AssistantApiTransport` 与聊天端口；内部资源客户端共用同一个 HTTP 客户端，续传通过公共 `getRun` 查询状态。`client/api-transport.ts` 只负责组合与委托，HTTP、资源请求和 SSE 分别在对应模块实现。
