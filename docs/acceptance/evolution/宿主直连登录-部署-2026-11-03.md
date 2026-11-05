# 宿主直接登录与登录页部署 · 2026-11-03

## 本次发行与部署

- 用户确认此前列出的八项自动化命令全部通过，并完成 pack:local；发行包 packedAt=2026-11-03T02:51:06.460Z（北京时间 10:51:06）。按用户反馈归档，未收到详细日志/跳过信息，不单独认定专用 PostgreSQL 分支已执行。Codex 未执行任何 pnpm。
- 按用户本次明确要求直接部署，未新建数据库、卷、配置、密钥、发行包或旧镜像备份，未删除已有备份。此开发规则已记录于主仓/Demo/MCP 的 AGENTS.md、入口及部署说明，主仓 ADR-079；保留历史备份记录原貌。
- 部署前只读比较现有容器与新 Compose 的模型/追踪加密密钥、数据库 URL、MCP 委派/审计密钥、账号配置路径，全部一致，不输出值。新交接模块源码构建产物与发行包 SHA-256 一致，当时 active Run=0。
- 使用 assistant-agents 项目，按 postgres/base/local/accounts 四份 Compose 及原 env 优先级构建镜像，再 up --no-build --no-deps --wait 更新 agent-server、assistant-web、assistant-embed。三个应用健康等待成功；PostgreSQL、Demo、MCP 未更新或重启。未改变真实 MCP 批准或绑定。

## 实际检查

- node deploy/verify-local.mjs 通过；原数据数量保持 sessions=55、runs=61、models=1、mcp_configuration=1、token_usage=104、platform_accounts=1。
- 增量迁移 account_type、home_account_id 已存在，真实平台登录返回 accountType=local/isAdmin=true；账号列表具有正确类型且不含密码哈希。真实登录/退出通过，退出后的同一 Cookie 返回 401，验证会话已退出。
- 匿名 Web/后端/宿主代理接口拒绝；无效交接码 exchange 返回 401/INVALID_HANDOFF。配置实际启用 platformAccounts/hostHandoff。
- Web/Embed index.html 与发行包一致，入口 JS/CSS 及 Loader 共六项资源哈希一致。浏览器实际打开已部署页面，确认左上角 Logo/产品名、新登录布局、账号/密码输入及显隐按钮已出现。
- 未伪造宿主身份、调用真实模型/业务 Tool、创建业务 MCP 绑定或合并旧数据；真实宿主首次自动进入/复用/冲突/可选关联流程仍待用户验收。

## 用户即时反馈与后续颜色修正（未打包/未部署）

- 用户指出主按钮应为平台主题色。浏览器实际样式为背景 rgb(24,24,27)、文字 rgb(31,41,55)，--primary=#18181b、--assistant-brand=#1677ff，证明黑色默认值及文字级联覆盖问题。
- 已修改源码：登录页 --primary/--ring 继承 --assistant-brand，--primary-foreground 为白色；共享 Button 增加 data-variant，登录页仅对 default 变体用语义变量修正背景/文字，保留 outline/ghost 风格及禁用、悬停边界。
- 颜色修正在本次用户打包之后，因此不属于以上线上资源，未手改 deploy/out 或容器静态产物。仅格式整理与差异检查通过；用户需再次执行 typecheck、lint、build、pack:local 后直接部署，无需再次备份。线上黑色按钮不能视为已修复，修正后的浏览器对比度待重新发布验证。
