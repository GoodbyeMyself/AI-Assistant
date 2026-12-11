# MCP 与 HTTP 接口

| 入口 | 归属 | 请求与约束 |
| --- | --- | --- |
| `GET /health` | 两个服务 | 进程健康检查。单独以真实凭据和业务请求验证网关 |
| `/mcp`（默认） | 两个服务 | Streamable HTTP 按各自 SDK 处理握手、工具、资源。业务调用携带对应系统有效 Bearer。配置独立发现凭证后可用于管理发现，工具执行拒绝该身份 |
| `POST /internal/platform-audit/events/query` | Governance | 请求 `afterSequence` 为非负安全整数，`limit` 为 1–100。接受配置的管理发现凭证或独立审计服务凭证。返回 `sourceInstanceId`、`events`、`nextSequence`、`backlog.count`、`backlog.oldestAt`。错误分别为 405 方法、401 凭据、400 参数、503 读取不可用，响应禁止缓存 |
| `/admin/protection-audit/query` | Governance 旧入口 | 返回 410，保留退役提示 |

MCP 的业务输入和结果以各产品的 YAML 与 SDK 实际声明为准。[Governance 工具](02、Governance工具与API映射.md) · [HQD 工具](03、HQD工具与API映射.md)

静态 Skills 经 Resources 发布。目录、正文和摘要采用产品启动快照，批准由平台完成。生产外部接入使用 TLS，stdio 用于开发或协议验证。源码见 [Governance HTTP 路由](../../mcp/governance/src/http/node-server.ts)、[Governance 审计入口](../../mcp/governance/src/http/platform-audit.ts)、[HQD HTTP 装配](../../mcp/high-quality-datasets/src/hqd_mcp/__main__.py)和 [HQD Server](../../mcp/high-quality-datasets/src/hqd_mcp/server.py)。
