# 运行追踪部署准备（2026-10-30）

状态：已完成平台三应用更新与只读部署检查；登录后页面及真实模型验收待完成。

## 实际部署结果（北京时间 2026-10-30 12:27 后核验）

- 用户明确要求打包通过后直接部署；typecheck（含 build）、lint、test:run-traces、pack:local 按用户反馈通过。身份专项与完整 pnpm test 未收到明确反馈，不补记为通过。本轮未运行任何 pnpm，也未间接调用打包脚本。
- 核验发行包 packedAt=2026-10-30T03:54:45.825Z，server 中 service.js、retention.js 与当前构建的 SHA-256 相同。实际使用三份既有本地 Compose，只更新 agent-server、assistant-web、assistant-embed，PostgreSQL 数据卷、业务和 MCP 容器保留。
- 先为旧三应用镜像创建 rollback-run-traces-20261030-122548 标签并备份配置，再构建新镜像。346 条服务端发布链接校验通过。
- 停止 Agent Server 写入后完成新的 pg_dump 和附件卷只读归档；一致性恢复点位于 .data/deployment-backups/run-traces-20261030-122548，包含 database.sql、attachments.tar.gz、配置、既有/新增密钥备份及 deployment.json。记录数据库和附件归档 SHA-256，不打印秘密内容；未删除数据卷。新的在线备份原件为 deploy/backups/assistant-2026-10-30T04-27-03-664Z.sql。
- 初始化只补缺失的 RUN_TRACE_ENCRYPTION_KEY，既有数据库密码、模型主密钥和业务委派配置未覆盖。实际容器核验新追踪密钥格式正确，正文保留期为 30 天，未输出密钥值。
- Docker Compose up --no-build --wait 成功，三应用及 PostgreSQL 健康。node deploy/verify-local.mjs 通过：页面/API 可访问、匿名会话接口 401。
- 新运行追踪 OpenAPI 路由存在；匿名追踪列表、策略、导出和清理预览均 401。数据库 schema_migrations 包含 3/4，trace_runs、trace_spans、trace_cleanup_jobs 均存在。
- Web 的 /run-traces 页面与 Embed HTTP 200，实际下载的入口 JS 与新发行包 SHA-256 相同。未声称完成浏览器交互验收。
- 实际身份配置 traceContentRoles、traceExportRoles、traceRetentionRoles 数量均为 0，保持部署方原有授权，不自动升级管理员。管理员元数据页面可按原身份访问，正文查看、导出和保留清理须部署方另行批准并配置相应角色；未伪造管理员身份或调用业务工具验证。
- 未触发真实模型调用、业务写入或过期正文清理；托管归档、告警、性能聚合、密钥轮换未推进。新追踪仅针对部署后新 Run，未回填旧数据。

以下为本轮部署前的历史准备过程，不代表当前仍未部署。

最新专项结果：用户确认修复后的 pnpm test:run-traces 通过，未提供完整计数及可选 PostgreSQL 是否执行的信息；不将专项命令成功等同真实数据库验收。全量测试、身份专项和发行打包仍待用户反馈，尚未切换容器。

最新验证：用户确认修复后的 pnpm typecheck、pnpm lint 均通过；typecheck 包含构建。本记录依据用户实际反馈，未独立复跑。测试与 pnpm pack:local 结果仍待提供，尚未切换容器。

测试补充：用户运行追踪专项 23 项中 19 通过、1 失败、3 跳过；失败源于测试把同一 interrupted Run 当作可再次完成的 Run。已拆分暂停与独立完成运行，保留生产状态保护和软删除后清理数量断言，补可选 PostgreSQL 覆盖；重跑结果待用户提供，尚未打包或部署。

用户验证补充：首次 pnpm lint 返回 220 个错误，尚未通过。源码新增追踪导出而依赖包 dist 声明仍旧，导致多处类型无法解析的连带错误；另有 import() 类型注解、仅类型导入和 unknown 字符串化问题，已修正源码并调整部署命令顺序。须先由用户执行 pnpm typecheck（包含构建），再执行 lint；修复后的门禁和打包尚未收到结果，不进入容器切换。

- 用户要求先更新部署，本轮不推进托管归档、告警、性能聚合或密钥轮换。
- Docker 确认当前 assistant-agents 的 PostgreSQL、Agent Server、Web、Embed 正在运行；Agent Server 和 PostgreSQL 健康。Web 8080、Embed 5511、API 3411 的 OpenAPI 均 HTTP 200。
- 当前使用 deploy/docker-compose.postgres.yml、docker-compose.yml 和 docker-compose.local.yml；附件卷为 assistant-agents_attachment-data。未修改业务系统或 MCP 容器。
- 已执行 node deploy/backup-local.mjs，生成 deploy/backups/assistant-2026-10-30T03-15-14-095Z.sql。已将现有环境、身份、附件策略、MCP 初始配置、发行信息及镜像标识备份至被 Git 忽略的 .data/deployment-backups/pre-run-traces-*，没有输出秘密内容。
- 此数据库备份为在线 pg_dump；附件卷的一致性备份尚待实际更新窗口中暂停 Agent Server 写入后执行，不能将当前准备视为完整一致性恢复点。
- deploy/out/server/dist/modules/traces/service.js 和 apps/agent-server/dist/modules/traces/service.js 均不存在。现有发行包不包含新增追踪模块，不能直接切换容器冒充部署成功。
- 本轮变更的 pnpm lint/typecheck/build/test 及 pack:local 尚未收到用户执行结果。按根 AGENTS.md，所有 pnpm 命令须由用户本人执行，Codex 不调用打包脚本间接触发 pnpm。
- 因等待用户门禁与新发行包，未停止服务、构建镜像、更新容器、初始化追踪密钥、改变角色配置或执行追踪数据清理。当前旧服务继续运行。

下一步：用户执行门禁和 pnpm pack:local，提供真实结果；随后核验新产物、准备一致性备份和回退镜像，再更新平台三应用并验证健康、schema 3/4、追踪接口鉴权及页面资源。新的正文/导出/保留治理权限仍须按部署方批准的角色配置，不因部署自动授予管理员。
