# 审计运维第四阶段部署（2026-10-30）

状态：平台三应用更新完成，基础部署检查通过；真实登录操作验收待完成。

- 用户确认本阶段 typecheck（含 build）、lint、test:run-traces、test:identity-http、test 均通过，并确认 pack:local 执行完成。Codex 未运行任何 pnpm 或间接触发打包脚本，专用 PostgreSQL 测试分支仍未确认。
- 新发行 packedAt 为 2026-10-30T06:51:15.736Z；发行包 operations-service.js、archive-store.js、http/api.js 与本次 dist 的 SHA-256 相同。镜像内 346 条发布依赖链接校验通过。
- 更新前为三应用保存 rollback-trace-operations-20261030-145252 镜像标签；环境、身份、MCP 初始配置、附件策略、密钥目录和 Compose 文件备份位于 `.data/deployment-backups/trace-operations-20261030-145252`，未输出秘密值。
- 构建完成后暂停 Agent Server 写入，执行 pg_dump 并只读归档附件卷；同目录保存 database.sql、attachments.tar.gz、deployment.json 及各自 SHA-256。在线备份原件为 deploy/backups/assistant-2026-10-30T06-57-03-517Z.sql。更新前没有归档卷，因此不存在需要一并备份的旧归档文件。本次数据库和附件备份构成暂停写入窗口内的一致恢复点。
- 使用现有三份 Compose，以 no-build/no-deps 更新 agent-server、assistant-web、assistant-embed，保留原 PostgreSQL、业务和 MCP 容器及数据。未删卷、未执行追踪清理、未调用真实模型或业务工具。
- 创建并挂载 assistant-agents_trace-archive-data 私有卷；服务用户 UID 1000 可读写，目录权限显式收紧为 700。默认归档期限 365 天，后台告警评估间隔 30 秒；密钥沿用当前单密钥配置，新记录版本 primary，未创建多版本密钥或执行轮换。
- Compose wait 成功；Agent Server 健康，四个平台服务运行。verify-local.mjs 通过。数据库迁移 3/4/5 均存在，trace_archives、trace_alerts、trace_rotation_jobs 三表已创建。本结果只证明迁移在实际部署生效，不替代完整 PostgreSQL 功能测试。
- policy、metrics、alerts、archives、keys 五类运维 GET 接口匿名访问均 401；Web /trace-operations 和 Embed 返回 200，下载到的入口 JS 与新发行包哈希一致。SPA 返回 200 不代表已认证页面功能验收完成。
- 实际身份配置正文/导出/保留/归档/告警/密钥角色数量均为 0（缺省亦按空处理）；未修改身份角色、已有密钥或 MCP 配置，不自动授予管理员历史数据权限。管理员可使用元数据统计入口，归档、告警确认、轮换等专用操作仍需部署方显式批准相应角色。
- 按当前开发边界不兼容无 keyId 的旧密文：不自动回填或猜测解密，读取/轮换失败关闭，未知引用阻止安全退役。归档只保留部署私有卷，告警仅平台内；无云多副本、外部通知、法律保留、WORM 或 KMS/HSM 承诺。

## 后续验收与回退

真实登录后验证性能页、全局告警提示、显式权限拒绝；批准专用角色后验证归档创建/下载/到期和密钥轮换，避免在生产数据上做破坏性测试。专用测试库分支另行执行，不用真实部署数据库运行测试。

回退使用上述旧镜像标签及匹配部署配置；保留新增表、归档卷和全部恢复所需密钥，禁止 down -v 或删表。新版本部署后的新增数据不能通过直接恢复旧数据库而无损保留；需要恢复时先暂停写入、备份当前数据库/附件/归档卷，再决定恢复点及数据取舍。此后完整备份须同时包含数据库、附件卷、归档卷与所需密钥版本。
