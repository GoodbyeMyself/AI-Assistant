# 个人模型与 Web 权限部署 · 2026-11-03

- 用户确认 typecheck、lint、test:platform-accounts、test:identity-http、test:mcp-1、test:transport、test:ag-ui-host-action、build、pack:local 全部通过。Codex 未运行任何 pnpm。新增 test:models、test:run-traces 和完整 test 不在确认清单内，仍待验证；不认定专用 PostgreSQL 分支通过。
- 发布包 packedAt=2026-11-03T03:55:48.382Z（北京时间11:55:48）。四个关键后端模块 dist 与发行包哈希一致。
- 使用 assistant-agents 项目、原 env 优先级及 postgres/base/local/accounts 四份 Compose，up -d --build --wait 更新 Server/Web/Embed，保留账号配置。数据库保持运行，Demo/MCP 未更新。未创建任何备份，未删除已有备份或数据卷。
- 四个服务健康等待成功；node deploy/verify-local.mjs 实际通过，页面与 OpenAPI 正常，匿名会话请求返回401。
- 只读 SQL 确认 personal_model_configuration 表已创建，当前0条；未写入模型配置。个人配置 API 已发布。
- Web/Embed 入口 HTML 及共五个 JS/CSS 资源与发行包逐字节一致，蓝色主题修正已发布，浏览器计算样式待验收。
- ADR-080/081 已部署。未调用真实模型、业务工具或伪造宿主身份。个人额度隔离、普通用户菜单、本人追踪和宿主/Web双身份交互仍待用户验收。
