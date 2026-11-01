# 会话分页、助手抽屉与柱宽优化部署记录

日期：2026-11-01，检查完成时间为北京时间 10:44:39。

## 发行范围

用户反馈验证通过并确认打包完成；Codex 未运行或间接触发任何 pnpm 命令，不补造未提供的测试日志与数量。发行包 packedAt 为 2026-11-01T02:43:04.243Z（北京时间 10:43:04）。

本次更新 agent-server、assistant-web、assistant-embed，包含：

- 左侧未归档会话首次 20 条、滚动后每次 10 条的服务端游标分页、加载与重试。
- 助手 panel 会话列表从右侧滑出，选中后关闭，内部复用分页。
- 柱宽上限 40px、柱外标签、单系列图例与计数刻度优化。

右侧聊天正文读取和现有业务/MCP 服务不在本次变更范围；未更改实际身份、密钥、工具批准或权限。

## 回退与备份

恢复点：deploy/backups/before-session-paging-20261101-024334（Git 忽略）。

已将更新前的三个运行镜像标记为 before-session-paging-20261101-024334，保存镜像 ID。私有环境配置、身份/附件/MCP 配置、密钥目录和平台 Skills 已保存到受限权限目录。

新镜像构建后停止 Agent Server，在暂停平台写入期间保存数据库 dump（20,444,481 字节）及附件/归档卷。两个卷归档可读。随后更新三个应用，保留全部持久卷；未执行恢复演练，备份存在不等于恢复已验证。

PostgreSQL、MCP 和业务服务未重启。新 active 分页索引在平台初始化时建立，不新增表、不回填旧消息、不修改旧失败运行状态。回退应用不需要删除该索引。

## 实际检查

- Docker Compose build / up 成功，后端镜像验证 346 个部署依赖链接。
- Agent Server、PostgreSQL running + healthy；Web、Embed running，无容器 HEALTHCHECK，以 HTTP 检查为准。
- node deploy/verify-local.mjs 通过：Web、Embed、API 可访问，原会话接口匿名请求为 401。
- 新分页接口 /api/v1/sessions/page?limit=20，在直接 API 和两个前端代理未登录时均返回 401。
- Web 3 个、Embed 4 个 JS/CSS 的 HTTP SHA-256 与发行目录一致；前端包含柱宽、抽屉和分页入口标识。
- 服务端 API、分页辅助、PostgreSQL Store、数据库初始化及查询契约共 5 个关键文件与发行包哈希一致。
- 实际数据库存在 assistant.sessions_active_page_idx 分页索引；这不替代专用测试库用例或登录后分页验收。

| 服务 | 镜像 SHA-256 |
| --- | --- |
| Agent Server | ad6f57a333091c1bb3d1c6b25c898542c7b8a39bbb4a840d9d2ce3c4d2e738f4 |
| Web | ce6f056ebf18a6c17a3bb28427f5a971a4d33fdff4266edb2c4d458fa23cea2b |
| Embed | d9f29459f868c48f0381a5117c5b8f1dd9d23cf0f7b849d10e0a91326b2224e2 |

恢复点中的 rollback-images.json、backup-manifest.json、deployed-release.json 保存镜像、备份大小和核对结果，不包含本报告以外的公开凭据。

## 剩余真实验收

刷新助手并重新认证，验证柱宽、标签、助手右侧抽屉、选择会话后关闭，以及超过 20 条会话时的滚动追加、失败重试和阅读位置保持。未代替用户登录、调用真实模型或业务工具，也未创建业务数据来凑会话数量。

部署检查通过；真实浏览器和专用测试库结果仍须独立记录。
