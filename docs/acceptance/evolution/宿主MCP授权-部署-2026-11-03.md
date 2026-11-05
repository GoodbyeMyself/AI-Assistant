# 宿主 MCP 授权接续部署 · 2026-11-03

- 用户确认打包完成并沿用直接部署授权；release packedAt=2026-11-03T06:08:25.082Z（北京时间14:08:25）。本轮没有收到逐项测试日志，不推定新增 Mock 或专用 PostgreSQL 用例通过；Codex 未运行 pnpm。
- 宿主交接、MCP 绑定、应用装配三个后端模块 dist 与发行包哈希一致。使用原 env 优先级和 postgres/base/local/accounts 四份 Compose 更新 Server/Web/Embed，保留账号模式，不创建任何备份，不删除数据卷或已有备份。Demo/MCP 未更新，PostgreSQL 保持运行。
- Docker 健康等待与 node deploy/verify-local.mjs 通过，匿名会话拒绝正常。只读 SQL 确认 mcp_account_providers 存在 product-a-mcp 映射，个人绑定总数为0，没有伪造身份或手动写入授权。
- Web/Embed 入口 HTML 及共五个入口 JS/CSS 资源与发行包一致。
- 用户需从已登录 Product A 的助手重新打开 Web，完成真实身份交接后验证“已通过宿主授权”及业务只读调用；旧页面不会自动获取业务凭证。真实宿主接续、失效拒绝及隔离仍待用户验收，未调用真实模型或业务工具。
