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

## 目录结构

```text
assistant-ui/
├── src/  # 源码实现
│   ├── assets/  # 静态设计素材
│   │   ├── README.md  # 模块使用与职责说明
│   │   └── welcome-robot.png  # 保留的欢迎页设计素材
│   ├── chat/  # 共享聊天资源与交互
│   │   ├── approvals/  # 表单收集与写审批展示
│   │   │   ├── A2uiFormCard.tsx  # 受控字段收集
│   │   │   └── ApprovalCard.tsx  # 独立写审批交互
│   │   ├── composer/  # 消息输入与模型选择
│   │   │   ├── ChatComposer.tsx  # 输入与附件选择
│   │   │   ├── ChatModelSelect.tsx  # 会话模型选择
│   │   │   ├── model-brand-icons.LICENSE  # 模型图标授权说明
│   │   │   └── model-brand-icons.tsx
│   │   ├── messages/  # 消息、附件及回答展示
│   │   │   ├── AssistantIndependentWelcome.tsx
│   │   │   ├── MessageAttachments.tsx  # 已发送附件查看与下载
│   │   │   ├── MessageList.tsx  # 消息与执行结果组合展示
│   │   │   └── useAnswerPresentation.ts  # 已发布回答渐进展示
│   │   ├── sessions/  # 会话操作
│   │   │   └── SessionActionDialog.tsx  # 会话重命名与删除
│   │   ├── state/  # 聊天状态、事件归并与恢复
│   │   │   ├── history.ts  # 历史聊天状态恢复
│   │   │   ├── store.ts  # AG-UI 事件归并与聊天 reducer
│   │   │   └── types.ts  # 消息、审批与聊天状态类型
│   │   └── ChatWorkspace.tsx  # 聊天工作区组合入口
│   ├── components/  # 展示组件层
│   │   ├── ui/  # 基础展示控件
│   │   │   ├── button.tsx
│   │   │   ├── code-block.tsx
│   │   │   ├── collapsible.tsx
│   │   │   ├── command.tsx
│   │   │   ├── dialog.tsx
│   │   │   ├── dropdown-menu.tsx
│   │   │   ├── input-group.tsx
│   │   │   ├── input.tsx
│   │   │   ├── popover.tsx
│   │   │   ├── textarea.tsx
│   │   │   └── trace.tsx
│   │   ├── AssistantBrandIcon.tsx  # 共享品牌图标
│   │   ├── collapsible-root.tsx
│   │   ├── message-actions.tsx
│   │   ├── model-selection.ts
│   │   ├── model-selector.tsx
│   │   ├── README.md  # 模块使用与职责说明
│   │   ├── reasoning.tsx
│   │   ├── surfaces.tsx
│   │   ├── thinking-indicator.tsx
│   │   └── useIsomorphicLayoutEffect.ts
│   ├── evidence/  # 来源引用与解析展示
│   │   ├── citation-markdown.ts
│   │   └── EvidencePanel.tsx
│   ├── execution/  # 公开执行过程展示
│   │   ├── ExecutionTimeline.tsx
│   │   ├── presentation.ts
│   │   ├── tool-presentation.ts
│   │   └── ToolExecutionStep.tsx
│   ├── hooks/  # 展示交互 Hooks
│   │   ├── use-copy-to-clipboard.ts
│   │   └── use-highlighted-code.ts
│   ├── lib/  # 展示辅助工具
│   │   └── highlighter.tsx
│   ├── theme/  # 品牌主题与上下文
│   │   ├── AssistantXProvider.tsx
│   │   └── theme.ts
│   ├── view/  # 受控视图与安全渲染
│   │   ├── AssistantViewRenderer.tsx
│   │   ├── charts/  # ECharts 渲染、参数转换与按需引擎
│   │   │   ├── EChartsView.tsx
│   │   │   ├── chart-option.ts
│   │   │   └── echarts-engine.ts
│   │   └── SafeContent.tsx
│   ├── styles/  # 样式实现
│   │   ├── ai-elements.css  # 组件主题及 Tailwind 扫描入口
│   │   ├── scrollbars.css  # 受控滚动条
│   │   └── workspace.css  # 工作区及交互组件样式
│   ├── index.ts  # 公共导出入口
│   └── styles.css  # 公开样式聚合入口
├── components.json
├── package.json  # 包依赖与脚本
├── README.md  # 模块使用与职责说明
├── tsconfig.build.json  # 构建配置
└── tsconfig.json  # 类型检查配置
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** 共享聊天核心：ChatWorkspace 组合 state、composer、messages、approvals 与 sessions；execution/evidence/view 展示执行、来源和受控内容，components 提供展示基础。

`components/ui/` 保持基础 UI 原语，`components/` 中的其余文件保持经适配的 registry 展示组件；不因目录整理新建组件包或第二个聊天状态系统。`styles/ai-elements.css` 的显式扫描路径随模型选择器移动同步更新。包根公共导出不变，内部文件路径不作为跨包 API。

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

命令由用户在主仓根目录执行。build 同时编译 TypeScript 与 Tailwind；src/styles.css 按顺序导入生成的 dist/ai-elements.css、styles/scrollbars.css 与 styles/workspace.css，首次开发或 SDK 消费前需先构建。修改组件类名时运行 `pnpm --filter @assistant/assistant-ui dev:styles`；dev-host 已自动监听。来源/执行过程专项主要使用逻辑或 Mock，不代替真实双端浏览器验收。

左侧会话列表使用服务端游标分页：首次 20 条、滚动后每次 10 条，保留已加载及选中会话。合并逻辑位于 chat/sessions/session-items.ts；详见 [分页说明](../../docs/03、功能设计/04、会话与运行/02、功能设计.md)。

会话正文左侧的刻度导航位于 chat/messages/conversation-map/，由当前已加载的公开消息驱动，提供预览、阅读位置高亮和消息跳转，不依赖额外对话 Runtime。详见 [消息导航说明](../../docs/03、功能设计/04、会话与运行/02、功能设计.md)。
