# Assistant API Contracts

`@assistant/contracts` 是 Agent Server、Transport、UI 与 iframe-bridge 共用的**平台传输契约**包：HTTP 写请求体、统一错误、可重放 SSE 事件、受控 ViewModel，面向 AG-UI 1.0 的扩展 schema 与确定性投影，以及平台级 A2UI 表单与敏感数据保护纯函数。

业务 Tool 的输入/输出、权限名称、字段级脱敏规则与错误语义**不在此包**；它们由各系统独立 MCP 项目定义（平台 `privacy/` 只提供通用兜底，不替代 MCP `response.protection`）。

## 主要内容

| 类别 | 代表导出 | 用途 |
|------|----------|------|
| HTTP | `apiErrorSchema`、`createSessionRequestSchema`、`patchSessionRequestSchema`、`createRunRequestSchema` | 校验 REST 写请求与标准错误体 |
| HTTP（管理面类型） | `McpConfigurationDto`、`ModelDto`、`TokenUsageReport` 等 | 管理 API 响应/查询的 TypeScript 形状（无运行时 schema，与 agent-server 实现同步） |
| 附件 | `AttachmentDto`、`AttachmentPolicy`、`AttachmentSection` | 附件状态、策略、Run 引用及解析位置等跨端类型 |
| SSE | `assistantEventSchema`、`AssistantEvent` | 持久化/重放的 Run 事件信封 |
| UI | `assistantViewSchema`、`hostNavigationActionSchema` | 白名单渲染与宿主导航动作 |
| A2UI 表单 | `a2uiFormInputSchema`、`a2uiFormSchema`、`createA2uiForm`、`validateFormValues` | MCP `inputSchema` 中 `x-a2ui-form` 的解析、Surface 快照与 resume 载荷 |
| 治理 | `resumeRunRequestSchema`、`assistantInterruptSchema`、`enterpriseInputInterruptValueSchema` | interrupt 公开面（含 `a2ui_form`）与 resume 请求 |
| 隐私 | `SENSITIVE_POLICY_VERSION`、`protectSensitiveOutput`、`assertSensitiveInputSafe`、`SensitiveDataError` | 平台通用敏感检测与输出保护（策略版本 `sensitive-v1`） |
| AG-UI | `projectAssistantEventToAgUi`、`agUiEventSchema` | 官方 AG-UI 校验 + 企业扩展 + 投影 |
| 文档 | `openApiDocument` | M3 API 路径索引（非完整 OpenAPI） |

平台敏感数据分层说明见仓库根目录 [`docs/敏感数据保护与脱敏配置.md`](../../docs/敏感数据保护与脱敏配置.md)。

## 源码布局

对外**仅**通过 `package.json` 的 `"."` → `dist/index.js` 引用；子目录是内部分层，不提供 subpath export。

```text
packages/contracts/src/
│
├── index.ts                          # 聚合 re-export；不在此定义 schema
│
├── http/                             # REST 入参 + API 面索引
│   ├── errors.ts                     # apiErrorSchema（code / message / traceId）
│   ├── sessions-runs.ts              # Session 创建/更新、Run 创建（含幂等 clientRequestId）
│   ├── mcp-management.ts             # MCP 连接/发现/审批 DTO（仅类型）
│   ├── model-management.ts           # 模型配置 DTO（仅类型）
│   ├── token-usage.ts                # Token 用量报表 DTO（仅类型）
│   ├── attachments.ts                # 附件策略、状态、快照及解析位置类型
│   └── openapi.ts                    # openApiDocument：路径清单，详述由 agent-server 同步
│
├── sse/                              # 平台原生事件流（持久化事实来源）
│   └── assistant-events.ts           # assistantEventTypeSchema、assistantEventSchema
│                                     # data 按 type 解析；eventId + sequence 用于去重/重连
│
├── ui/                               # 客户端可安全渲染的结构化 UI
│   ├── host-actions.ts               # host.navigate：不透明 action key + 参数上限
│   ├── views.ts                      # text / metric / table / chart.line / references /
│                                     # action.navigate（discriminatedUnion viewType）
│   ├── a2ui.ts                       # A2UI v0.9 表单 catalog、Surface 快照、submit/cancel 动作
│   └── a2ui-form-catalog.json        # 组件目录元数据（与 A2UI_FORM_CATALOG 对齐）
│
├── privacy/                          # 平台通用敏感数据保护（纯函数、有界遍历）
│   └── sensitive-data.ts             # protectSensitiveOutput / assertSensitiveInputSafe；
│                                     # 与 Evidence 策略版本 SENSITIVE_POLICY_VERSION 绑定
│
├── governance/                       # 人机协同与 Run 恢复（非业务 Tool 契约）
│   └── interrupts.ts                 # resumeRunRequestSchema；approval / a2ui_form 写入与公开面；
│                                     # assistantInterruptSchema（SSE 可见字段，脱敏）
│
└── ag-ui/                            # @ag-ui/core 1.x 与企业扩展
    ├── index.ts                      # 再导出 schemas / cursor / projection
    ├── schemas.ts                    # 官方 Event/RunAgentInput 校验包装；
    │                                 # CUSTOM 事件名、metadata 信封、投影状态类型
    ├── cursor.ts                     # 一条 AssistantEvent → 多条 AG-UI 事件时的游标
    └── projection.ts                 # projectAssistantEventToAgUi（纯函数、可重放；
                                      # interrupt.metadata.a2uiForm 来自 governance + a2ui）
```

### 模块依赖（仅包内）

```text
index.ts
  ├── http/*
  ├── sse/assistant-events
  ├── ui/views ──► ui/host-actions
  ├── ui/a2ui
  ├── privacy/sensitive-data
  ├── governance/interrupts ──► ui/a2ui
  └── ag-ui/
        schemas ──► ui/views
        cursor ──► schemas
        projection ──► sse/assistant-events, governance/interrupts, ui/views, cursor, schemas
```

设计要点：

- **`sse/` 与 `ag-ui/` 分离**：`AssistantEvent` 是存储与 SSE 的 canonical 形态；AG-UI 是读模型投影，避免 `ag-ui` 与根 barrel 循环依赖。
- **`ui/host-actions` 独立于 View**：iframe-bridge、extensions 可直接校验导航动作，而不依赖完整 View 联合类型。
- **`ui/a2ui` 与 MCP 声明对齐**：业务在 MCP Tool 的 JSON Schema 上挂 `x-a2ui-form`；平台校验 catalog、字段上限、禁止凭证类字段名，并生成固定三条消息的 Surface 快照供 interrupt / AG-UI metadata 使用。
- **`governance/interrupts` 双（多）层 schema**：Graph 写入的 `enterpriseInterruptValue`（含 approval、`a2ui_form`）与对外事件的 `assistantInterrupt` 字段范围不同，防止 Tool 原始参数泄漏到客户端。
- **`privacy/sensitive-data` 与 MCP 脱敏分工**：平台对输入拒绝静默改写（`assertSensitiveInputSafe`），对出站 JSON 做遮盖或拒绝；业务字段级规则仍在各 MCP YAML `response.protection` 中配置。

### 主要消费方

| 包 / 应用 | 典型引用 |
|-----------|----------|
| `apps/agent-server` | HTTP 校验、AG-UI 投影端点、Run 持久化事件、MCP 出站 `protectSensitiveOutput` |
| `packages/assistant-transport` | SSE 解析、`assistantEventSchema` |
| `packages/assistant-ui` | View 渲染、AG-UI 事件、Host 导航、`A2uiFormCard` |
| `packages/agent-runtime` | Run 前上下文与消息 `assertSensitiveInputSafe` |
| `packages/mcp-client-runtime` | Tool 发现/执行前后敏感校验、Evidence `SENSITIVE_POLICY_VERSION` |
| `packages/iframe-bridge` | `hostNavigationActionSchema` |
| `extensions/host-navigation` | 动作键 allowlist 对齐 |
| `apps/assistant-web` | MCP/模型/Token 用量管理页 DTO 类型 |

### 变更纪律

- 新增 `assistantEventType` 或 View `viewType`：保持 `schemaVersion: "1"` 兼容策略，并同步 agent-server、UI store 与契约测试。
- 调整 AG-UI 投影：必须保持对同一 `AssistantEvent` 序列的**确定性**；游标格式变更需兼容 `decodeAgUiEventCursor`。
- 调整 A2UI 表单 catalog 或 `a2uiFormSchema` 约束：同步 MCP Schema 批准流、`tests/a2ui/forms.test.mjs` 与 ADR。
- 调整平台敏感规则：递增或更换 `SENSITIVE_POLICY_VERSION`，更新 `tests/privacy/sensitive-data.test.mjs`、`docs/敏感数据保护与脱敏配置.md` 与 ADR；旧 Evidence 不自动迁移。
- 不在此包增加业务 Capability ID、MCP Tool 业务 schema 或产品专用字段。

## 边界

此包描述平台传输协议与平台级安全兜底，不承载业务 Tool 语义；业务契约位于各系统自己的外部 MCP。任何事件、View、A2UI 或敏感策略变更都应保持版本兼容并同步更新前后端测试。

## 验证

```bash
pnpm --filter @assistant/contracts build
pnpm --filter @assistant/contracts typecheck
```

仓库级契约测试（由用户在本机执行）：

```bash
pnpm test:a2ui
pnpm test:privacy
pnpm test:ag-ui-poc
pnpm test:attachments
```
