# 一系统一 MCP 架构基线

> 状态：V2.2 S1 implemented / validation pending
> 日期：2026-10-22
> 主决策：主仓 ADR-027 与 `22-V2.2-一系统一MCP架构.md`

## 1. 定位

本目录是多个业务 MCP 项目的开发根，而不是共享业务能力平台。一个 MCP 只服务一个业务系统，并独立
拥有业务 Schema、语义、权限、Evidence、原系统 API Client、部署和测试。

## 2. 目录规则

```text
Deep-Agents-AI-Assistant-MCP/
├─ product-a-mcp/
├─ product-b-mcp/       # Product B 维护工单系统
└─ product-c-mcp/       # 需要时创建
```

禁止新建以下跨系统抽象：

- 共享 `domains/` 业务语义层；
- `servers/` 下的产品 Adapter/组合层；
- 统一 `capabilityId`、统一业务权限名或统一结果信封；
- Product A/B 共享 Provider 契约和业务结果等价测试；
- 一个 MCP 内动态路由多个业务系统。

纯技术代码只有在多个 MCP 出现真实复用、且确认不含业务语义后，才能通过新的架构决策抽取。

## 3. 单个 MCP 的职责

- 使用 MCP 原生 Tool 名称和严格输入/输出 Schema 描述当前系统能力。
- 从可信认证上下文恢复当前主体，拒绝 Tool 参数中的身份、权限、Token 和可信标记。
- 直接调用所属业务系统，由业务系统执行对象、行、列权限及脱敏。
- 定义当前系统自己的错误、partial 规则、Evidence 和 Prompt/Resource。
- 独立完成协议、Schema、安全、取消、超时、断连和部署测试。

不同 MCP 可以有完全不同的 Tool、参数、结果、单位和错误码。

当前示例正是如此：Product A 暴露质量趋势 Tool；Product B 暴露维护工单 Tool。二者仅共享 MCP
协议和平台治理元数据键，不共享任何业务 Schema 或实现代码。

## 4. 平台交互契约

主平台只读取和治理 MCP 原生信息：Server 身份、Tool 名、JSON Schema、annotations 和平台通用风险
元数据。批准快照绑定 Server、Tool、Schema 摘要和风险。平台不读取 `capabilityId`、业务权限名称或
统一业务版本，也不把一个 MCP 的结果转换为另一个系统的结果。

## 5. 安全边界

- 生产使用 TLS Streamable HTTP；stdio 仅用于本地开发测试。
- 平台传输短期、audience-bound 委托凭证；凭证不进入 Tool 参数、URL、Prompt 或日志。
- MCP Tool 描述、Prompt、Resource 和业务返回均为不可信内容，不能授予权限或改变平台 Policy。
- Evidence 使用 opaque reference，并由产生它的 MCP/业务系统在读取时重新鉴权。
- 平台限制 Host、端口、DNS、重定向、代理、超时、响应大小和调用预算。

## 6. 测试门禁

每个 MCP 单独覆盖：

- initialize、`tools/list`、`tools/call`、结构化输出、取消、超时、断连和关闭；
- 输入/输出 Schema、Tool 列表变化和协议版本；
- 无认证、错 audience、过期凭证、身份参数注入、对象越权和字段泄漏；
- Evidence 重新鉴权、错误/日志凭证泄漏和 Tool 输出 Prompt Injection；
- 当前系统真实 API 的契约与故障测试。

平台单独覆盖连接批准、Schema 漂移、SSRF/TLS、凭证传输、预算、审计和 Tool Factory。不存在跨
Product A/B 的业务契约一致性门禁。
