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

平台敏感数据分层说明见仓库根目录 [`docs/功能设计/安全与预算/敏感数据保护与脱敏配置.md`](../../docs/03、功能设计/08、安全与预算/02、功能设计.md)。

## 源码布局

对外**仅**通过 `package.json` 的 `"."` → `dist/index.js` 引用；子目录是内部分层，不提供 subpath export。

```text
contracts/
├── src/  # 源码实现
│   ├── ag-ui/  # AG-UI 校验、游标与事件投影
│   │   ├── cursor.ts
│   │   ├── index.ts  # 公共导出入口
│   │   ├── projection.ts
│   │   └── schemas.ts
│   ├── governance/  # 保留或人机协同治理规则
│   │   └── interrupts.ts
│   ├── http/  # HTTP 请求与资源协议
│   │   ├── attachments.ts
│   │   ├── errors.ts
│   │   ├── mcp-management.ts
│   │   ├── model-management.ts
│   │   ├── openapi.ts
│   │   ├── run-traces.ts
│   │   ├── sessions-runs.ts
│   │   ├── token-usage.ts
│   │   └── trace-operations.ts
│   ├── privacy/  # 通用敏感数据保护
│   │   └── sensitive-data.ts
│   ├── sse/  # 平台运行事件协议
│   │   └── assistant-events.ts
│   ├── ui/  # 受控视图、导航与表单协议
│   │   ├── a2ui-form-catalog.json
│   │   ├── a2ui.ts
│   │   ├── host-actions.ts
│   │   └── views.ts
│   └── index.ts  # 公共导出入口
├── package.json  # 包依赖与脚本
├── README.md  # 模块使用与职责说明
├── tsconfig.build.json  # 构建配置
└── tsconfig.json  # 类型检查配置
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** 跨端协议层：http 描述请求与管理数据，sse/ag-ui 描述运行事件，ui/governance 描述受控展示与人机协同，privacy 保留通用敏感保护规则。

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
- 调整平台敏感规则：递增或更换 `SENSITIVE_POLICY_VERSION`，更新 `tests/privacy/sensitive-data.test.mjs`、`docs/03、功能设计/08、安全与预算/02、功能设计.md` 与 ADR；旧 Evidence 不自动迁移。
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
