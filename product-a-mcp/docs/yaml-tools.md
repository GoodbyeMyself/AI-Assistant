# Product A：按微服务配置 MCP

一个业务系统运行一个 `product-a-mcp`；每个业务微服务使用独立目录，每个工具维护一个 YAML：

| 配置 | 原业务接口 | 工具 |
|---|---|---|
| `config/tools/data-source/` | `/data-source/sources` | 数据源列表、详情、新增、修改、删除 |
| `config/tools/data-metadata/` | `/data-metadata/tasks`、`/data-metadata/workbench/overview` | 元数据任务 CRUD、工作台统计 |
| `config/tools/iot-device/` | `/iot-device/devices` | 设备 CRUD |
| `config/tools/iot-collection/` | `/iot-collection/tasks`、`/iot-collection/telemetry/overview` | 采集任务 CRUD、真实遥测数量 |

当前共 22 个工具：10 个 read、8 个 write、4 个 destructive。认证中心和网关用于身份和转发，不创建没有业务工具的空 YAML。旧 `product-a.yaml` 已移除，工具名称不加微服务前缀，保留已有查询名称。

## 配置结构

`version: 1`，`tools` 为数组。每个工具包含 name、description、risk、inputSchema、request、response。

- `risk: read`：GET 或经部署审核的只读 POST。
- `risk: write`：POST 新增或 PUT 修改。
- `risk: destructive`：DELETE 删除。
- `pathParams`、`query`、`body` 均为“原接口字段: Tool 输入字段”。GET、DELETE 不接受 body 映射。
- 修改使用 `request.mergeFrom.fields` 指定需要保留的原记录字段：以同一业务身份 GET 当前详情，仅在 MCP 内合并，再执行 PUT。模型只提供要修改的字段；不会读取连接凭据、内部 JSON 配置。无修改字段时拒绝请求。
- `response.successPath` 检查业务成功标记，写工具强制声明；`dataPath` 提取数据，`wrap` 包装列表，`project: true` 按输出 Schema 递归保留字段。DELETE 直接投影原接口的 success 标记。

Schema 只支持 object、array、string、number、integer、boolean。对象必须 additionalProperties:false；支持 required、enum、minLength/maxLength、minimum/maximum、maxItems。拒绝未知关键字、表达式、脚本、绝对 URL、身份字段映射及重复工具名。项目按每文件一个工具维护；加载器兼容旧根目录 YAML，允许一级服务目录，禁止更深目录和符号链接。每文件最多 64 工具、256 KiB，整个目录最多 128 个 YAML 文件和 128 工具。

## 写操作的审批与回执

1. 平台校验部署批准的工具、Schema 摘要和风险，写入前通过现有 LangGraph interrupt 展示工具名称及准确参数。
2. 当前用户通过审批卡片确认后恢复；普通聊天里的“已确认”或模型参数不能替代服务端审批。取消不会发送业务请求。
3. 平台在 MCP 传输元数据中签发短期断言，绑定工具、完整参数摘要、当前 JWT 和稳定工具调用标识；签名密钥来自已有环境配置，不进入模型上下文。
4. MCP 验签并重新使用原业务身份，发现凭证不能写入；原业务接口执行最终授权、校验和关联删除保护。
5. 执行前创建持久 pending 回执；成功后原子保存批准字段投影结果。相同主体、调用标识和参数重放返回已保存结果，不重复发送。参数冲突拒绝。
6. 断网、进程退出、响应无法确认或结果校验失败时保留 pending，禁止自动重发。需管理员核对原系统后人工处理，不能声称严格分布式 exactly-once。不要盲目让模型创建新调用来重试。

回执路径由 `PRODUCT_A_WRITE_RECEIPTS_DIR` 指定，本地 Compose 使用独立 `write-receipts` 命名卷。回执只存输入摘要、状态和脱敏结果，不存 Token、密码或原始请求。达到 10000 个目录条目后停止新写入，需人工核对并归档。保留业务数据时也应备份此卷；丢失回执会丢失对应去重历史。当前面向单实例文件系统部署，不支持多副本分布式锁。

密码、设备密钥和 configJson 不作为模型工具输入，相关配置仍在原业务页面维护。修改未提交的连接配置会在 MCP 内保留。新增、修改、删除都要求确认；删除不可恢复。原接口尚无版本号/ETag，读后合并不是并发更新事务，避免多人同时编辑同一记录。

## 更新流程

修改所属微服务目录下的接口 YAML → 核对真实 DTO 和输出字段 → 审核并更新 `scripts/product-a-approvals.mjs` 的固定文件摘要（新增文件需加入显式批准清单）→ 类型检查、测试、打包 → 核对平台批准快照 → 更新 MCP 服务。仅目录调整且工具 Schema 和风险不变时无需改变平台已批准契约；其他尚待部署的 Schema 变更仍须按各自要求审批。

目录在进程启动时加载，无热更新；新增 YAML 不会自动获得执行权限。详细命令见仓库 `deploy/README.md`。Mock 单测与真实 Docker CRUD 验收分开；`node scripts/verify-product-a-crud.mjs` 会创建并清理专属临时业务记录，使用本地测试身份在内存中签名，不替代浏览器审批验收。

2026-10-24 路径迁移：四个业务服务已改为服务名/资源名路径，原 /api 业务入口撤除；Controller、网关、前端和 YAML 同步发布。工具名称、输入输出 Schema 与风险不变，平台批准摘要继续匹配。网关仍强制验证新路径的业务身份。

2026-10-25（ADR-042）：已知数据源被元数据任务引用的 HTTP 409，经工具名、失败标记与固定错误格式核验后映射为安全中文提示，通过 MCP 错误元数据交给平台展示；不透传原始响应。未知失败保持通用提示。原写入审批、引用保护和 pending 回执不重发规则不变。
## A2UI 表单声明（主仓 ADR-049）

`create_data_source` 的 inputSchema 已显式加入 `x-a2ui-form: { version: 1, title: 新建数据源 }`，
并为名称、类型、描述设置中文 title；字段约束、业务 API 和 required 不变。
Schema 编译器把 title、description 和根级声明作为 Zod metadata 交给实际 MCP SDK 序列化，
不将展示提示作为参数，也不把表单提交视为写入批准。

主平台的固定 A2UI Catalog 将该声明展示为对话表单；字段收集使用平台持久化中断，
没有启用 MCP 标准 Elicitation，也不在本仓实现 Session/Run/AG-UI/Agent Loop。
业务实际执行仍要求完整字段、当前主体权限与原有可信签名写证明；密码和连接凭证继续在业务页面配置。

新增展示声明会改变 tools/list 的输入 Schema 摘要。构建和发布 MCP 后，须在平台重新发现并由管理员批准
变化的工具；本次没有改动生产批准。只支持非敏感、扁平简单字段，其他操作需在各自 MCP 显式声明，
不能通过给描述添加文字来自动获得平台 UI 或执行权限。

新增 SDK tools/list 和编译器校验测试尚未执行；请由用户在本项目运行 `pnpm build`、`pnpm typecheck`、
`pnpm test`，再配合主平台工程门禁与真实双端验收。测试中的业务调用是 Mock，不能替代真实接口验收。
