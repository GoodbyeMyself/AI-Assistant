# 消息导航与追踪会话名称部署记录

日期：2026-11-01。北京时间 11:34:07 完成部署检查。

## 范围与版本

用户确认 typecheck、lint、test:ag-ui-chat-core、test:charts 全部通过，并在后续全量验证/打包步骤后确认打包完成；按用户反馈记录，不补造未提供的日志或测试数量。Codex 未执行或间接触发 pnpm。

发行包 packedAt：2026-11-01T03:31:57.714Z（北京时间 11:31:57）。更新 agent-server、assistant-web、assistant-embed，包含正文左侧 Conversation Map，以及运行追踪关联会话名称、已删除会话摘要与删除标记。

## 回退与数据

恢复点为 deploy/backups/before-conversation-map-20261101-033309（Git 忽略）。保存旧应用镜像的 before-conversation-map-20261101-033309 标签及镜像 ID，私有配置/密钥/Skills 快照限制访问。

停止 Agent Server 后，在暂停平台写入期间保存 PostgreSQL dump（20,466,760 字节）、附件卷和归档卷，随后替换三个应用。卷归档可读取；未执行恢复演练。保留全部卷，未重启 PostgreSQL、MCP 或业务服务，未修改凭证、身份角色或实际 MCP 批准，未调用真实模型或业务工具。

本次无新增数据库表或旧数据回填。删除会话仅在同租户管理员追踪列表显示受限摘要，详情/正文/在线导出继续拒绝，不恢复会话访问权限。

## 实际检查

- Docker Compose build / up 成功；后端镜像检查 346 个部署依赖链接。
- Agent Server、PostgreSQL running + healthy；Web/Embed running，HTTP 可访问。前端无容器 HEALTHCHECK，不宣称有该检查。
- node deploy/verify-local.mjs 通过，原会话接口匿名访问 401。
- /api/v1/run-traces 在直接 API、Web 代理、Embed 代理匿名请求均为 401。
- Web 全部 3 个、Embed 全部 4 个 JS/CSS HTTP SHA-256 与发行包一致；包内已确认导航标识，Web 包含 sessionTitle。
- 服务端 TraceService、摘要投影、两个 Store 和 RunTraceSummary 类型共 5 个关键文件与发行包哈希一致。

| 服务 | 镜像 SHA-256 |
| --- | --- |
| Agent Server | b0d01c386302b5b163e17ad4a635d40a36f1d50da1b929248a3ca6676a30993e |
| Web | 8f750c614cf35422234337f685165a4976f450fe0ceae2662930a6a8b4d11868 |
| Embed | f98ba7e701e97252d99cee2bdec41f06d20c15509e5145a310974c7bba8a1789 |

## 真实验收边界

部署检查通过。需用户刷新、重新认证后验证：多轮对话刻度、悬停预览、点击跳转、当前阅读位置、流式输出期间阅读旧消息、窄屏布局；追踪列表及详情的名称、重命名后刷新更新，以及已删除标记/详情禁用。未代替用户登录，不用部署健康检查冒充浏览器交互或真实业务验收。
