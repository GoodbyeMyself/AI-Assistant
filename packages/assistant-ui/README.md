# Assistant UI

独立 Web、React SDK、JavaScript SDK 和 iframe 共用的聊天核心与安全视图组件，基于 React、Ant Design 和 Ant Design X。公开执行过程、消息操作和模型选择局部使用 assistant-ui standalone 与 shadcn/Base UI 源码组件，不引入第二套聊天运行时。

包名：`@assistant/assistant-ui`。

## 在架构中的位置

```text
@assistant/contracts            →  AssistantView、SSE 事件等共享契约
@assistant/assistant-transport  →  Session / Run / Evidence API 客户端
@assistant/assistant-ui         →  ChatWorkspace、消息流与安全渲染（本包）
@assistant/assistant-sdk        →  壳层与 createAssistant，内部挂载本包组件
```

## 目录结构（`src/`）

```text
src/
├── index.ts              # 对外 barrel 导出
├── styles.css            # 聊天区与 View 卡片样式（子路径 @assistant/assistant-ui/styles.css）
├── chat/                 # 会话工作区、消息列表、输入与聊天状态
│   ├── ChatWorkspace.tsx
│   ├── MessageList.tsx
│   ├── ChatComposer.tsx
│   ├── ApprovalCard.tsx   # AG-UI interrupt 二次确认卡
│   ├── A2uiFormCard.tsx   # 受控字段收集，提交后仍须写审批
│   ├── ChatModelSelect.tsx # 当前会话真实模型选择
│   ├── MessageAttachments.tsx # 已发送附件与下载
│   ├── useAnswerPresentation.ts # 已发布回答的客户端渐进展示
│   ├── store.ts          # chatReducer，消费 AG-UI 1.0 事件流
│   └── types.ts
├── execution/            # Tool / Subagent 执行过程展示
│   └── ExecutionTimeline.tsx
├── components/           # 经本地适配的 registry 源码组件，见目录 README
├── ai-elements.css       # Tailwind 输入，构建为 dist/ai-elements.css
├── evidence/             # 引用资料解析（服务端再次授权）
│   └── EvidencePanel.tsx
├── view/                 # 白名单结构化 View 与安全 Markdown
│   ├── AssistantViewRenderer.tsx
│   └── SafeContent.tsx
└── theme/                # 品牌主色解析
    └── theme.ts
```

## 主要导出

| 导出 | 说明 |
| --- | --- |
| `ChatWorkspace` | 会话列表、消息区、Run 与上下文的主工作区；依赖 `ChatAgentPort<AgUiEvent>`。 |
| `MessageList`、`ChatComposer` | 流式气泡与 Sender 输入区。 |
| `ExecutionTimeline` | 公开 Tool / Subagent 执行步骤，使用 Reasoning/ThinkingIndicator + Trace。 |
| `EvidencePanel` | 按引用 ID 拉取并展示 Evidence。 |
| `AssistantViewRenderer` | 校验并渲染契约内 `AssistantView`，包括受控导航动作按钮。 |
| `SafeContent` | 转义 HTML 的 Markdown 展示。 |
| `chatReducer`、`initialChatState` | 将 AG-UI 生命周期、文本、Tool、Subagent 与企业 Custom 事件合并为单一 `ChatState`。 |
| `ChatMessage`、`ChatState`、`ApprovalRequest`、`PublicExecutionStep` | 聊天 UI 状态类型。 |
| `DEFAULT_ASSISTANT_COLOR_PRIMARY`、`resolveAssistantColorPrimary` | Ant Design `colorPrimary` 默认值与解析。 |
| `@assistant/assistant-ui/styles.css` | 组件配套样式。 |
| `AssistantBrandIcon`、`AssistantXProvider` | 共享品牌图标与 Ant Design X 样式上下文。 |
| `SessionActionDialog`、`ASSISTANT_OVERLAY_Z_INDEX` | 会话操作对话框与共享浮层层级。 |

双端欢迎页当前均使用共享品牌图标与标题；机器人插画是保留素材，当前组件没有引用。模型选择、附件上传/历史下载、A2UI 表单和审批共用同一 ChatWorkspace。回答打字机只渐进展示服务端已发布文本，不提前释放原始模型 Token。

## 安全边界

本包只渲染白名单 View 类型，不执行后端或插件提供的 HTML/JavaScript。Evidence 与 View 仅消费通过项目 Schema 校验的企业 AG-UI `CUSTOM` 事件；Tool 结果只读取公开状态，不渲染参数或原始业务结果。`SafeContent` 开启 `escapeRawHtml`；UI 中的权限提示不替代服务端授权。

`action.navigate` 按钮只通过 `onHostAction` 回调不透明 target；渲染器不会解释 URL 或直接修改页面位置。
宿主未提供回调时按钮禁用。

确认卡只消费 `RUN_FINISHED.outcome.type=interrupt`，不会根据模型文本生成。确认或拒绝通过受控 Transport 提交，服务端仍须执行身份、权限、参数和幂等校验。

A2UI 字段收集与写审批分别处理；来源内联编号只对应当前消息允许的 evidenceIds，点击后仍调用鉴权解析接口。上传文档内容不等于已核验业务 Evidence。

## 验证

```bash
pnpm --filter @assistant/assistant-ui build
pnpm --filter @assistant/assistant-ui typecheck
pnpm test:ag-ui-chat-core
pnpm test:a2ui
pnpm test:attachments
```

命令由用户在主仓根目录执行。build 同时编译 TypeScript 与 Tailwind；styles.css 导入生成的 dist/ai-elements.css，首次开发或 SDK 消费前需先构建。修改组件类名时运行 `pnpm --filter @assistant/assistant-ui dev:styles`；dev-host 已自动监听。来源/执行过程专项主要使用逻辑或 Mock，不代替真实双端浏览器验收。
