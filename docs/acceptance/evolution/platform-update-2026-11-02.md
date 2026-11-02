# 主平台更新部署记录（2026-11-02）

## 助手欢迎页更新部署（2026-11-02 15:22）

用户确认打包并授权部署，核对 packedAt=2026-11-02T07:19:34.436Z 的 Embed 产物包含“把问题说清楚，更快得到答案”和“涉及数据修改时，会先请你确认”。仅构建并更新 assistant-web、assistant-embed（Compose up --no-deps），未重启后端、数据库、MCP 或业务服务；未运行 pnpm。发行包可能包含用户本地其他前端修改，本次部署不是仅替换单个组件。

旧前端镜像已保留 before-welcome-20261102-152136 标签，镜像 ID 与新发行信息保存在私有 deploy/backups/before-welcome-20261102-152136。新 Web 镜像为 e26df414bfb314ce2b242490873462261f05150f48ef70039927acf81a03e62b，Embed 为 699704cd573bd3783ff7766d757b815d68bca78ecfbbfb44a82936006ec5bb5e。无数据或配置迁移，未执行恢复演练。

实际 verify-local 通过；两个 Nginx 配置检查通过；Web/Embed HTML 及共 5 项入口 JS/CSS 的 HTTP SHA-256 与发行包一致，两端 sessions 代理匿名请求均 401。后端保持 healthy，两个前端 HTTP 可访问。未调用模型或业务工具，未使用 Mock；登录后视觉与点击交互待验收。用户未提供源码门禁完整输出，不能宣称 lint/typecheck/build 通过。本次无契约、权限、Context/Evidence 或架构变更，无新增 ADR。

用户确认主仓已打包并授权部署。使用 `deploy/out/release.json` 中 packedAt 为 `2026-11-02T01:01:33.872Z`（北京时间 09:01:33）的 server、web、embed 产物；未执行任何 pnpm 命令。用户尚未提供本次 lint/typecheck/build 完整通过输出，打包完成不代替源码门禁证明。

## 更新与恢复点

使用现有三个 Compose 文件和现有运行配置，构建并更新 agent-server、assistant-web、assistant-embed；部署命令未操作 PostgreSQL、MCP 或业务服务的生命周期。保留现有运行环境中的应用配置及凭据，不输出密钥、不改写 MCP 批准。

恢复点为 `deploy/backups/before-update-20261102-090625`（Git 忽略，含私有数据）。保留三个旧镜像的 `before-20261102-090625` 标签及 ID、环境/身份/附件配置、MCP/密钥/Skills 快照。确认数据库 queued/running Run 数量为零后停止后端，暂停写入期间取得数据库自定义格式 dump（1,702,257 字节）及附件/追踪归档卷压缩包。备份清单可读取，未执行恢复演练。未删除表、卷或历史记录。

首次脚本因提权 PATH 缺少 Docker、随后因容器 PATH 覆盖宿主凭据助手路径导致构建失败；修正运维脚本后成功。失败均发生在停止线上容器之前，无数据库回退。

最终镜像：

| 应用 | SHA-256 |
| --- | --- |
| Agent Server | 4d75bbf826df63923b69c847095f3f02b0b693dbcda7db8651791a139d930b4c |
| Web | 70bccac157558c6c772993156c256458cd5124af56bb24d51a2a279cdfc8cc00 |
| Embed | 90a10500e14a9e56f70055857fa596ade6e63307129ce237336838cd8831fff1 |

## 实际检查

- Docker Compose build/up 成功；后端 running/healthy，两个前端 running 且 HTTP 可访问。前端没有容器 HEALTHCHECK，不以 Compose 等待文案代替该检查。
- `node deploy/verify-local.mjs` 通过。
- Web/Embed HTML 与发行包一致；Web 2 项入口资源、Embed 4 项入口资源（含 Loader）HTTP SHA-256 匹配。
- 后端 server-main、create-application、security/service 三个模块哈希与发行包一致。
- sessions、sessions/page、security/configuration、security/status、mcp/connections 在直连 API、Web 代理、Embed 代理共 15 项匿名请求均返回 401。
- 两个 Nginx 的 `nginx -t` 通过，公开 OpenAPI 返回 200。

未使用 Mock 身份，未调用真实模型或业务工具。登录后浏览器交互、Context/Evidence 端到端及本次源码门禁仍需用户独立验证；此次部署检查通过不代表这些验证已完成。无架构、契约或权限变更，无新增 ADR。

## MCP 连接及脱敏审计配置修复（同日）

用户反馈 MCP 工具发现失败、脱敏审计来源不可用。实测平台到 MCP 的健康接口返回 200、共享网络存在，但平台 MCP_DELEGATION_SECRET 与 MCP 的 PRODUCT_A_MCP_DELEGATION_SECRET 不同，平台 MCP_AUDIT_SHARED_SECRET 与 MCP 的 PRODUCT_A_AUDIT_SHARED_SECRET 不同；审计 audience 一致。前述平台健康/匿名检查未覆盖这项真实认证边界，不能视为集成验收。

以当前运行 MCP 的两项共享值为准，保存至 Git 忽略的主仓 `deploy/.env.local`；从已跟踪的根 `.env` 移除这两项，避免后加载的根文件覆盖私有配置，也避免新密钥进入跟踪文件。原文件保存在私有恢复点 `deploy/backups/before-mcp-auth-20261102-091359`。仅重建平台 agent-server，未修改 MCP 配置、工具审批、业务授权、Schema 或风险策略。未输出或提交密钥；没有新增凭据或放宽校验。因属于既有认证配置值修复，不新增 ADR。

实际验证：两端认证值一致；通过平台正式 discoverHttpMcpConnection 与已部署数据库连接配置发现 22 个工具，不执行工具；审计使用明确的 deployment-auth-diagnostic 运维诊断主体和 MCP 配置租户，合法 30 秒签名查询返回 200、匿名查询返回 403。不打印审计响应记录，诊断查询会留下 MCP 审计访问记录。verify-local 再次通过。最初诊断脚本将认证配置的展示字段合入严格 Server Schema 而被拒绝，修正字段投影后验证通过；未更改生产源码或 Schema。

登录后的页面操作待用户刷新并重试“测试连接/刷新工具”及审计查询；业务工具执行、当前用户业务凭证及 Evidence 的端到端验证不包含在上述检查中。未运行 pnpm，未调用模型，未改变业务数据。

## MCP Skills 新发行部署（同日）

用户确认 MCP 已完成打包后，核对独立发行包包含 registerProductASkills 及 skills-review.json，再部署 Product A MCP。只更新 assistant-mcp 的 product-a-mcp，不重启平台、数据库或业务服务，不运行 pnpm。沿用 MCP 原实际认证配置，不再生成或改变共享密钥。

新镜像为 sha256:23798d93db1121cfd9dcecd132fbb3659c6e45bc486249fdb954e5718b6b355d，容器 running/healthy。恢复点 deploy/backups/before-mcp-skills-20261102-092034 保存旧镜像 ID、before-skills-20261102-092034 标签、MCP 环境与 Compose 配置、新包审核清单，以及停止 MCP 后取得的完整回执/审计卷归档（覆盖 SQLite 和 WAL 文件）。切换前平台 queued/running Run 为零；归档清单含 12 项并可读取，未执行恢复演练。

实际验证：

- 工具发现返回 22 项；Skills 发现返回 metadata-task-diagnosis 与 platform-capabilities，固定清单和所有文件通过平台正式资源/摘要/frontmatter/只读工具依赖校验。
- 清单摘要为 87138707ffd2d53e996770fcb27c2b089f5f12a815c0bbb13055823ba10c994c，与发行包 skills-review.json 一致。
- 已部署 dist/server.js 与 dist/skills/register.js 的 SHA-256 分别与本地包一致。
- 独立签名审计诊断请求 200、匿名 403，平台 verify-local 再次通过；未打印审计记录。

无工具或 Skills 批准变更、业务权限/契约或平台协议变更，无新增 ADR。用户构建与测试完整输出未提供，不能将打包确认视为测试通过证据。未调用模型或业务工具；页面发现/人工审批、新 Run 当前用户读取及模型实际读取 Skill 正文待验证，不自动批准新 Skills。

## 额度概览与审计界面更新部署（2026-11-02）

用户确认打包后，部署 packedAt=2026-11-02T03:27:18.520Z（北京时间11:27:18）主平台发行包，核对含“未知用量说明”等最新界面。用户提供过 typecheck 失败输出，Codex 修复两处 TS2367 后用户反馈已打包，未提供重跑门禁完整输出，不将打包确认视为全部测试通过。

保留旧镜像标签和私有恢复点 deploy/backups/before-ui-20261102-112938，含原环境/配置、数据库 dump（1945655字节）及后端停止期间复制的附件/追踪归档目录；切换前 queued/running 为0。只构建更新 agent-server/web/embed，未执行 pnpm，未重启数据库/MCP/业务，未改工具批准或业务数据。未执行恢复演练。

实际 verify-local 通过；两端 HTML 和5项入口资源 HTTP SHA256 与发行包匹配；两个前端代理 security/status、usage/tokens?scope=platform、mcp/protection-audit 共6项匿名请求均401。后端 healthy，两个前端HTTP可访问（无容器健康检查，不把Compose文案视为健康证据）。未调用模型或业务工具，真实登录后页面交互待用户验收。

新镜像：server c3cad8f23154cdbf99d3ea4f2f765ea04dcb3ce35984a83df5e496442b815c42；web 317196f4381ca5d3c71bb5077ab4afc0690e9af5ce90b4ee3eae21587be38440；embed 15b3b0e0a44142ab910de95b4e8b52e94a287888dae81decd477dfe8433ec7b1。沿用ADR-072/073，无本轮新增权限或协议。
