# Product A MCP

封装 Product A 真实治理业务网关；不再包含旧质量趋势、表样本和目录 Mock 实现。

| Tool | 真实接口 | 宿主动作键 |
| --- | --- | --- |
| list_data_sources | GET /data-source/sources | product-a.data-sources |
| get_data_source | GET /data-source/sources/{id} | product-a.data-sources |
| list_metadata_tasks | GET /data-metadata/tasks | product-a.metadata-tasks |
| get_metadata_task | GET /data-metadata/tasks/{id} | product-a.metadata-tasks |
| get_workbench_overview | GET /data-metadata/workbench/overview | product-a.workplace |
| list_devices | GET /iot-device/devices | product-a.devices |
| list_device_collection_tasks | GET /iot-collection/tasks | product-a.collection-tasks |

新增接口在 tools/ 下对应微服务的 YAML 声明，配置加载和受限Schema转换在 src/configured-tools。部署审核脚本 scripts/product-a-approvals.mjs 固定配置摘要和允许的工具清单；修改后需审核、重新打包MCP及刷新平台批准快照。

运行路径：http.ts → 可信业务身份内省 → YAML Tool → 原业务网关。PRODUCT_A_AUTH_MODE=business 时校验 /api/auth-center/me，拒绝禁用账户；JWT仅通过传输层转发，发现凭证不能执行业务。输出字段白名单移除连接配置、用户名和任务配置。

页面动作键只是产品语义；MCP不能生成可信导航视图。host-navigation扩展仅对宿主声明的动作生成按钮，由Product A自己的路由白名单执行跳转。

协议与HTTP本地测试在 tests/，其中Mock fetch只用于自动化测试，不是部署数据来源。

构建和部署、环境变量及更新步骤见 [MCP部署说明](../deploy/README.md)。

当前为四个微服务目录、22 个工具 YAML（含经审批 CRUD），具体字段、审批和持久回执边界见 [YAML 文档](docs/yaml-tools.md)。
# 返回数据保护（第一期，待验证）

配置化工具在业务鉴权及字段投影之后、MCP 返回和写回执保存之前，移除可识别的凭证和证件字段，并部分遮盖手机号、邮箱；缓存的写回执再次返回时也应用同一策略。脱敏结果必须满足原输出 Schema，否则请求失败。规则识别不能保证覆盖所有敏感信息，业务系统仍须执行自身权限与脱敏要求。

工具输出 Schema 包含策略版本及摘要，因此部署此变更后，平台管理员需要重新发现并批准变化的工具 Schema。策略规则或行为变化时须同步调整策略描述和版本，使摘要发生变化。旧会话无需迁移。构建、测试和真实环境验收结果以实际执行为准。

## 字段规则与处理审计（第二期）

工具 YAML 的 `response.protection` 可声明规则，例如：

```yaml
protection:
  - path: items.*.contactName
    action: mask
  - path: items.*.internalNote
    action: remove
```

路径必须匹配本工具的输出 Schema；`*` 只遍历数组，`mask` 仅支持字符串并替换为 `***`，`remove` 只能移除非必填属性。路径重复、未知字段或错误类型会在配置加载时拒绝。结果仍需通过原输出 Schema，若字段长度、枚举等约束与遮盖值冲突则调用失败。规则追加在第一期通用保护之前，不能关闭第一期规则。规则变更改变该工具的策略摘要，须重新发现和批准。

每次执行字段保护会输出 `data_protection` 结构化事件，并在配置审计目录时持久保存；记录包含工具名、策略摘要、处理状态、字段规则命中数量以及使用服务端密钥计算的主体/租户引用，不记录字段名、字段值、身份原文或凭据。该记录描述保护处理，不代表业务调用最终成功，也不包含第一期通用规则的命中数。

生产模式必须配置 `PRODUCT_A_PROTECTION_AUDIT_DIR` 和现有委派密钥。新记录写入该目录下 MCP 自有的 SQLite 数据库；schema version 1 只增新库，不导入或删除旧 JSON 文件。调用业务 API 前检查审计目录和数据库，记录落盘失败时拒绝返回结果；如果写入业务 API 成功后审计落盘失败，既有 pending 回执不会自动重试，必须人工核对。可用空间、备份、保留期和归档由部署方管理。委派密钥轮换后主体引用会变化。

审计查询仅供有容器或卷访问权限的部署管理员使用，不向 MCP 客户端或模型开放：

```sh
node dist/protection-audit-query.js --limit 50
node dist/protection-audit-query.js --limit 50 --tool list_data_sources
node dist/protection-audit-query.js --limit 50 --before '<上一页返回的 nextCursor>'
node dist/protection-audit-query.js --limit 50 --status blocked
node dist/protection-audit-query.js --limit 50 --storage legacy
```

查询单页最多 100 条；数据库支持 `--from`、`--to` UTC ISO 时间过滤；历史 JSON 文件使用 `--storage legacy` 单独查询，旧文件超过 100000 个时需先按制度备份归档，旧游标和新数据库游标不能混用。数据库位于单实例本地卷，使用 Node 22 的实验性 `node:sqlite`，不适用于跨主机多副本共享；备份需要一致性快照，包含 SQLite WAL 状态，不可只复制运行中的数据库文件。回滚保留整个卷和 SQLite 数据库，旧版本只查询旧文件，新记录不会自动回写旧文件。该实现不提供篡改证明或分布式采集。

平台管理员页面查询新数据库时，需在 MCP 部署中提供 `PRODUCT_A_AUDIT_AUDIENCE`（与平台批准的 Server ID 一致）和独立的 `PRODUCT_A_AUDIT_SHARED_SECRET`。密钥至少 64 字符，并且必须与现有委派密钥不同；两个服务通过各自部署环境配置相同审计密钥，不写入代码或日志。未配置时管理查询失败关闭，普通业务工具不受影响。只接受短时、绑定请求内容的签名；MCP 验签并限制到本部署租户，同时持久记录授权查询尝试。旧 JSON 文件仍仅供容器管理员使用 `--storage legacy` 查询，不能通过页面查询。

管理员查询会把数据库从 schema version 1 前向迁移至 version 2。回退到只支持 version 1 的旧程序时，该程序将拒绝 version 2 数据库并可能阻断业务调用；需要保留整个新卷和一致性备份，安排兼容版本或受控恢复，不自动降级数据库。

## 目录与业务 Skills（2026-10-31，待用户验证）

源码按 configured-tools（配置执行）、api（网关）、http（传输）、mcp（协议桥接）、security（脱敏/写治理）、audit（审计）划分。根 skills 维护业务方法，src/skills 负责加载与发布。当前增加只读元数据任务排查 Skill；发布、审核、环境配置、平台加载及验证步骤见 [业务 Skills](docs/skills.md)。未执行 pnpm、真实模型调用或部署。
