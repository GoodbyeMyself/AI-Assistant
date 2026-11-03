# 现行工程结构与依赖边界（V2.2）

本说明描述当前源码结构。架构目标以 22-V2.2 和后续 ADR 为准；03 章为历史结构，不据此恢复业务 Domain、Adapter 或 Plugin Runtime。实施与验收状态统一查看 implementation-status.md。

## 顶层目录

| 目录 | 职责 |
| --- | --- |
| apps/agent-server | HTTP 入口、服务端模块、唯一应用装配层 |
| apps/assistant-web | 独立 Web 与管理页面 |
| apps/assistant-embed | iframe 助手入口 |
| apps/dev-host | 本地调试宿主 |
| apps/copilotkit-shell-spike | 试验性 Shell |
| core/context、core/evidence | 与业务无关的平台基础概念与实现 |
| packages | 跨应用复用的技术组件 |
| extensions | 受治理的具体平台扩展，不放产品业务能力 |
| tests | 跨包集成、安全与回归验证 |
| deploy | 部署配置及打包工具；out 为发行产物 |
| services/document-parser | 独立 Python 通用附件 PDF/OCR 服务，不放业务工具或 Agent Loop |

## Packages

保留现有八个包，不因目录整理继续拆包。新增包须有真实复用需求与明确公共 API。

| 包 | 职责与内部分层 |
| --- | --- |
| agent-runtime | 官方 Deep Agents 薄封装、平台运行策略与诊断 |
| mcp-client-runtime | MCP 连接、发现、工具包装与通用执行保护 |
| platform-extension-runtime | 纯平台扩展加载、批准与隔离快照 |
| contracts | HTTP/SSE/AG-UI/UI 等公共协议及现有通用隐私规则 |
| assistant-transport | client 处理 HTTP/错误；chat 处理聊天资源；management 处理管理资源；host 处理票据；streaming 处理 SSE 解码与续传；types 保留现有 DTO |
| assistant-ui | 一个 Shared Chat Core：chat/state、composer、messages、approvals、sessions；另有 execution、evidence、view、theme 和基础展示组件 |
| assistant-sdk | React/原生 JavaScript 宿主 API |
| iframe-bridge | 跨来源消息、桥接、票据与 Loader |

Transport 保留 AssistantApiTransport 公共门面，资源客户端共享同一 HTTP 实例。SSE 续传仍经公共 getRun 查询状态。上传、下载和票据交换保留原有认证行为。

UI 的 ChatWorkspace 保留为组合入口。components/ui 放基础原语，components 的其余文件放经适配的 registry 展示组件。Tailwind 显式扫描路径与文件位置对应；独立 Web 专属管理组件留在应用内部。

## 服务端内部目录

| 目录 | 职责 |
| --- | --- |
| session/service.ts | 会话应用服务与调用协调 |
| session/execution | Runner、回答发布校验 |
| session/history | 历史恢复、会话标题 |
| session/persistence | Store 接口、内存/PostgreSQL 实现、建表 SQL |
| traces/service.ts | 追踪主服务 |
| traces/collection | 官方回调采集 |
| traces/security | 正文加密保护 |
| traces/persistence | 追踪存储 |
| traces/governance | 保留规则 |
| traces/archive | 私有归档文件存储 |
| traces/analytics | 性能聚合 |
| traces/operations | 运维配置、服务、存储 |

装配、HTTP 与测试引用对应新路径；包根公共导出保留。数据库结构、SQL、鉴权与执行顺序不属于本次目录调整范围。

## 依赖与所有权

dev-host 的 src 根目录保留 main/web/embed 挂载入口；app 放页面组件，auth 放 Token 规则与保存，bridge 放消息校验，context 放调试上下文，styles 放壳样式。三个 HTML 入口路径保持，页面组件及凭证/Context 逻辑不因目录拆分改变。

- 跨包使用公共 exports，不依赖其他包的 src/dist 内部文件；同仓测试可直接检查内部实现。
- contracts 持有现有共享协议；Transport 资源 DTO 本次仅包内归类，不跨包迁移或改变形状。
- core 的 Context/Evidence 不与 contracts 重复建模；现有隐私保护实现保留原位，执行顺序不变。
- UI 与 SDK 消费受控客户端及协议，不直接访问业务 API 或模型密钥。
- 产品 MCP 保持独立项目，不通过 workspace、相对路径或 file 依赖耦合主仓。
- 本次不新增安全包、业务契约层、通用组件包或微服务。

## 验证范围

Transport 前两阶段门禁已由用户确认通过；服务端第三阶段与 UI 第四阶段等待用户最后统一运行门禁。静态路径与实现保留核对不能代替类型、构建、测试或浏览器验收。本次未打包部署。
