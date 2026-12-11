# HTTP 接口参考

以下路径均以 `/api/v1` 为前缀。已经发布的 OpenAPI 可通过 `GET /api/v1/openapi.json` 获取。接口可用性取决于账号、存储、模块和部署配置。完整分派以各处理器为准。

## 登录、平台身份和宿主

| 方法与资源 | 主要输入与成功结果 |
| --- | --- |
| GET `/auth/config` | 登录方式与公开配置 |
| POST `/auth/login`、`/auth/logout` | 账号密码创建会话，退出撤销会话 |
| GET `/auth/session`、`/identity` | 当前账号会话或已验证主体的安全摘要 |
| POST `/auth/password` | 本人改密 |
| GET/POST `/auth/users`、PATCH `/auth/users/{id}`、POST `/auth/users/{id}/password` | 管理员查询、创建、启停及重置账号 |
| POST `/embed/tickets`、`/embed/web-tickets`、`/embed/exchange`、`/auth/host-handoff` | 目标 Origin、短期交接票据及选择的账号动作，返回短期嵌入授权或平台会话 |
| GET/DELETE `/auth/host-identity` | 查询本人宿主关联或解除 |
| GET `/auth/mcp-connections`、POST/DELETE `/auth/mcp-connections/{id}` | 查询、保存或解除本人 MCP 业务凭据 |
| GET/PUT `/auth/mcp-connections/{id}/provider` | 退役接口，返回 410 |

源码见[身份路由](../../apps/agent-server/src/http/auth-routes.ts)、[统一入口](../../apps/agent-server/src/http/api.ts)及[权限架构](<../03、架构设计/04、安全与权限.md>)。

## 对话、运行与附件

| 方法与资源 | 主要输入与成功结果 |
| --- | --- |
| GET/POST `/sessions`、GET `/sessions/page` | 列举或创建会话，分页接受 `limit`、`before` 和归属范围 |
| GET/PATCH/DELETE `/sessions/{id}` | 查询、重命名及软删除 |
| GET `/sessions/{id}/messages`、`/context-usage` | 消息可按完整 Run 分页，另可读上下文用量 |
| POST `/context/snapshots` | 原始页面上下文，返回快照 ID、版本与采集时间 |
| POST `/sessions/{id}/runs`、`/ag-ui` | 会话、用户消息、幂等请求标识及可选上下文和附件。前者返回 Run，后者返回 AG-UI SSE |
| GET `/runs/{id}`、`/runs/{id}/events`、`/runs/{id}/ag-ui/events` | Run 状态、平台事件或 AG-UI 事件补读 |
| POST `/runs/{id}/cancel`、`/runs/{id}/resume` | 取消或上传带中断标识的恢复决策 |
| GET `/evidence/{referenceId}` | 按当前授权重新打开来源 |
| GET `/attachments/policy`、POST `/sessions/{id}/attachments` | 附件规则与上传 |
| GET/DELETE `/sessions/{id}/attachments/{attachmentId}` | 读取私有元数据或删除 |
| GET 同一附件的 `/content`、`/text`、`/csv-source` | 下载原件、读取授权解析内容或 CSV 来源 |
| PATCH/POST 同一附件的 `/csv-draft` | 按契约保存草稿或提交指定草稿操作 |

会话资源校验当前用户、租户、引用归属和资源状态。分页游标由服务端生成。源码见[会话路由](../../apps/agent-server/src/http/session-routes.ts)、[附件路由](../../apps/agent-server/src/http/attachment-routes.ts)及[会话契约](../../packages/contracts/src/http/sessions-runs.ts)。

## 本人记忆与历史检索

| 路径 | 用途 |
| --- | --- |
| GET / PATCH `/api/v1/me/memory-settings` | 读取或完整保存本人的自动学习及召回设置 |
| GET / POST `/api/v1/me/memories` | 列出或新增本人记忆 |
| PATCH / DELETE `/api/v1/me/memories/{id}` | 编辑或删除本人记忆 |
| GET `/api/v1/me/history-search` | 按 `q` 搜索旧提问，支持 `cursor` 及 UTC 日期 `from`、`to` |
| GET `/api/v1/me/history-search/{id}` | 重新授权后读取本人旧提问来源 |

记忆和历史接口按已认证租户及本人过滤，响应禁止缓存。详情见[用户级记忆](../04、详细设计/01、模块设计/04、会话与运行/04、专题与验收/09、用户级记忆.md)。

## 配置、治理和审计

| 方法与资源 | 主要输入与成功结果 |
| --- | --- |
| GET `/models`、GET/POST `/models/configuration`、PUT `/models/configuration/{id}`、POST `/models/configuration/{id}/test` | 可用模型、平台配置、更新及连通性测试 |
| POST `/models/provider-credentials`、POST `/models/personal/provider-credentials` | 按供应商和地域保存平台或本人的加密 API Key。提交 `revision`、`provider`、`region`、`apiKey` 和可选 `name`。返回配置及凭据元数据，不返回 Key。在用或版本冲突返回 409 |
| GET `/models/providers` | 获取已安装供应商，平台管理员额外获取可安装与升级制品及修订号。可选 `description` 为签名清单提供的纯文本说明 |
| POST `/models/providers` | 平台管理员提交 `action`、`id`、`digest`、`revision`，成功 204，在用或版本冲突 409 |
| GET/POST `/models/personal/configuration`、PUT `/models/personal/configuration/{id}`、POST `/models/personal/configuration/{id}/test` | 本人模型配置、更新及测试 |
| GET `/usage/tokens` | 按请求作用域和过滤条件返回用量汇总 |
| GET/PUT `/security/configuration`、GET `/security/status` | 平台安全与预算配置及当前状态 |
| GET/PUT/DELETE `/me/expression-preferences` | 查看、保存及清除本人表达偏好 |
| GET `/mcp/servers`、`/mcp/tools`、`/platform/extensions` | 可展示的连接、工具和平台扩展摘要 |
| GET/POST `/mcp/connections`、PUT/DELETE `/mcp/connections/{id}` | 连接创建、查看、更新和移除 |
| POST 连接的 `/test`、`/state`、`/skills-test`，POST/DELETE 其 `/approval`、`/skills-approval` | 发现、启停、批准与撤销 |
| `/mcp/personal/connections` 资源族 | 个人自定义连接已退役，返回 410（`MCP_PERSONAL_RETIRED`） |
| GET `/mcp/protection-audit`、`/mcp/protection-audit/sources`、POST `/mcp/protection-audit/sources/{id}/retry` | 已授权同步的业务审计列表、来源状态及受控重采 |
| `/run-traces`、`/trace-operations` 资源族 | 可见追踪元数据、受控正文、保留、导出、归档、指标、告警和密钥治理 |
| `/run-feedback`、`/runs/{id}/feedback`、`/sessions/{id}/feedback` | 已授权用户反馈的读取和维护 |
| GET/POST `/run-evaluation`、`/run-evaluation/sets`、`/run-evaluation/experiments` | 管理员读取、创建或提交评测动作。创建实验返回 202 |

治理与运维参数以修订号、资源标识、预览或操作 Schema 为准。不同操作的角色和可见范围由处理器及服务共同校验。见[模型](../../apps/agent-server/src/http/model-routes.ts)、[MCP](../../apps/agent-server/src/http/mcp-routes.ts)、[追踪](../../apps/agent-server/src/http/trace-routes.ts)、[运维](../../apps/agent-server/src/http/trace-operations.ts)、[OpenAPI](../../packages/contracts/src/http/openapi.ts)。

## 追踪与运维操作

| 方法与路径 | 输入与结果 |
| --- | --- |
| GET `/run-traces`、`/run-traces/{id}` | 可见 Run 列表与分页步骤。列表支持筛选、游标及可选总数 |
| GET `/run-traces/{id}/spans/{spanId}/input`、`/output` | 校验正文权限及保留状态后读取单侧内容 |
| GET `/run-traces/policy`、POST `/run-traces/retention/preview` | 查询留存策略和准备清理 |
| POST `/run-traces/retention/{id}/execute`、`/run-traces/{id}/export` | 按预览及实际授权执行清理或导出 |
| GET `/trace-operations/policy`、`/metrics`、`/alerts`、`/keys`、`/archives` | 策略、时间范围内指标、告警、密钥清单与归档列表 |
| POST `/trace-operations/evaluate`、`/alerts/{id}/ack` | 触发经授权的告警评估或确认 |
| POST `/trace-operations/archives`、GET `/trace-operations/archives/{id}/document` | 建立归档并在校验后下载文档 |
| POST `/trace-operations/archives/{id}/purge`、`/rotate` | 对指定归档执行清理或轮换 |
| POST `/trace-operations/keys/preview`、`/keys/{id}/execute` | 查看轮换预览并执行获准操作 |

普通用户的本人 Run 访问与平台管理员治理权限各有条件。正文、管理和批量动作需按处理分支核查资源、租户和审计规则。源代码见[追踪路由](../../apps/agent-server/src/http/trace-routes.ts)、[运维路由](../../apps/agent-server/src/http/trace-operations.ts)、[追踪服务](../../apps/agent-server/src/modules/traces/service.ts)及[运维服务](../../apps/agent-server/src/modules/traces/operations/service.ts)。

## OpenAPI 与错误

当前 OpenAPI 已列核心会话、模型、账号、连接及追踪操作。源码另有表达偏好、会话上下文用量、CSV 审阅和批量评测路由，在 OpenAPI 中缺少对应路径。排查时按处理器实际分支确认参数和状态码。

统一错误体为 `{ code, message, traceId }`。400 表示请求不满足校验，401 表示身份无效，403 表示权限条件不满足，404 表示路由或资源不可用，409 用于部分状态及并发冲突，410 用于退役接口，413 用于请求超限，429 表示限流或特定准入拒绝。HTTP 入口返回 429 时附 `Retry-After`。业务拒绝、未确认和结果未知还可能出现在已建立的 Run 事件中，需检查执行状态与来源。参阅[错误契约](../../packages/contracts/src/http/errors.ts)。
