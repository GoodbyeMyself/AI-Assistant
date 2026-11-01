# ECharts 对话图表本地部署记录 · 2026-11-01

## 发行与范围

- 用户授权部署并执行 pnpm pack:local，发行包 packedAt 为 2026-11-01T00:03:54.502Z（北京时间 08:03:54）；此前用户确认 typecheck（含 build）、lint、test:charts、test 全部通过。Codex 未执行或间接触发 pnpm。
- 使用现有 deploy/docker-compose.macos.json 与现有部署环境，Docker 构建并更新 agent-server、assistant-web、assistant-embed；未更改批准/凭证/角色，不重启 PostgreSQL、MCP 或业务服务。
- 新包包含 platform_present_chart 与 chart.echarts，前端 charts 子目录统一渲染；已删除旧固定自动折线和旧数据兼容。

## 回退与一致恢复点

备份目录：deploy/backups/before-echarts-20261101-000317（Git 忽略，私有数据不提交）。

更新前为三个运行中应用镜像创建 before-echarts-20261101-000317 标签，并保存镜像 ID 与旧 release。新镜像构建完成后停止 Agent Server，在暂停平台写入期间保存 PostgreSQL dump（17,904,115 字节）、附件卷、归档卷，以及当前环境配置、身份/附件/MCP 配置、密钥目录和已批准 Skills；私有配置目录和文件限制访问。两个卷归档可读，各仅有根目录项，未发现文件。未进行恢复演练，不将备份文件存在等同恢复已验证。

随后启动新三个应用，保留数据库及所有持久卷。备份目录内 rollback-images.json、backup-manifest.json、deployed-release.json 记录恢复标签、文件大小、部署镜像与核对时间；秘密配置不在本报告输出。

## 实际执行与结果

- Docker Compose build 三个应用成功；server 镜像验证 346 个部署依赖链接。
- Compose up -d --no-deps 更新三个应用成功。北京时间 08:07:56 核对：Agent Server/PostgreSQL running + healthy，两个前端 running；前端无容器 HEALTHCHECK，以 HTTP 检查为准。
- node deploy/verify-local.mjs 通过：平台服务、Web/Embed/API 可访问，直接 API 未登录返回 401。
- Web 全部 3 个 JS/CSS、Embed 全部 4 个 JS/CSS 的 HTTP 内容 SHA-256 与发行目录一致；两个前端代理 /api/v1/sessions 未登录均 401。
- 容器内 5 个服务端文件（绘图工具、Runner、装配入口及图表/视图契约）SHA-256 与发行包一致。
- 容器内成功导入并实例化 platform_present_chart；旧 chart.line 契约校验拒绝。只做模块装配核对，未调用模型或业务工具。

应用镜像：

| 服务 | SHA-256 |
| --- | --- |
| Agent Server | 91c09dab79c59d90cebfe9c51a8b9ceba23111e5738709a7df532a8bdc236479 |
| Web | 24262ce65da4012c85225b645db23f2f98ffde8f30dbeba3ef166a47d31144db |
| Embed | f3f7cff8fc048c5c3326875c97a79822292094f1605ac75bd7c346e707554314 |

## 待真实验收

部署与健康门禁通过；登录后的真实模型/真实 MCP 数值和来源、四种图表、响应式布局及刷新恢复仍待用户验收。自动化专项使用 Mock 模型/MCP，不将部署检查当作业务集成成功。重启会清空内存业务凭证，请刷新宿主与助手重新认证；不重放旧写入/删除操作验证图表。


## ADR-068 修正版部署补充 · 北京时间 10:04

用户明确确认修正版 pnpm lint、pnpm test:charts、pnpm test 三项均通过，并完成打包；Codex 未运行 pnpm。布局测试使用 Markdown 纯文本替身，仅验证真实消息/图表/来源组件的组合顺序，不冒充浏览器 Markdown/CSS/Canvas 集成验收。

本次发行包 packedAt 为 2026-11-01T01:18:25.141Z（北京时间 09:18:25）。已核对包含 256 步预算、明确图预算错误、分类行计数、普通工具/协作识别及主回答过滤修正，前端为来源后置和输出时收起执行记录的修正版。

部署前保存当前运行镜像为 before-echarts-fix-20261101-020251，恢复点位于 deploy/backups/before-echarts-fix-20261101-020251。停止 Agent Server 后保存 PostgreSQL dump（19,138,844 字节）、附件/归档卷和私有配置快照，再更新三个平台应用。两个卷归档可读取且各仅有根目录项；未执行恢复演练。未修改实际批准、密钥、角色，未重启 PostgreSQL、MCP 或业务服务，未调用真实模型或业务工具。

实际检查于北京时间 10:04:59 完成：

- 三个应用运行正常，Agent Server/PostgreSQL healthy；两个前端无 HEALTHCHECK，以 HTTP 检查为准。
- deploy/verify-local.mjs 通过，Web/Embed/API 可访问，直接 API 和两个前端代理匿名会话请求均为 401。
- Web 3 个、Embed 4 个 JS/CSS 的 HTTP 哈希与发行包一致，服务端 5 个关键模块哈希一致。
- 容器模块核对：platform_present_chart 可装配，实际默认 recursionLimit=256、maxToolCallsPerRun=12、maxModelCallsPerRun=10、runTimeoutMs=120000。

| 服务 | 修正版镜像 SHA-256 |
| --- | --- |
| Agent Server | 90dac73e2e7584e56807ae1eaa352ab56b097e3df7c235fbfabbc0750d1e10a1 |
| Web | 2e40990fea1b8729dff29da29c8f4de318e39d154cd37a97d51edffde44147d7 |
| Embed | db08b44399215699a89092d2f01bf4ad9d8a2cedad560f9c10c74d0cfb83738b |

部署检查通过；需用户刷新并重新认证，重新发起只读图表请求，验证运行完成、分类计数、来源最后显示和执行步骤自动折叠。旧失败 Run 不改写，不以重新部署宣称旧执行已成功。
