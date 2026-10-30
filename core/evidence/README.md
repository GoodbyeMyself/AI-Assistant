# Evidence

定义 Evidence 元数据、内部查询记录与对外解析结果的 Zod Schema 和类型。本包不负责数据库存储、网络查询或业务授权。

## 主要能力

- 校验带 owner、tenant、run 和业务对象关联的 Evidence Record。
- `mcpEvidenceQuerySchema` 固定 MCP/Tool、Schema 摘要、重查参数、结果摘要和可选敏感策略版本。
- `resolveEvidence` 将内部记录投影为 `ResolvedEvidence`，不返回内部重查参数。
- Schema 在本包定义，不依赖已删除的标准业务 Capability 契约。

## 安全边界

证据引用不是永久访问凭证。`resolveEvidence` 仅做结构投影，本身不执行鉴权。Agent Server 负责当前用户、租户、会话归属检查，MCP Runtime 按当前批准与身份重新调用 read 工具并比对摘要；失败关闭。不能只调用本包纯函数就声称已完成业务二次鉴权。

## 验证

```bash
pnpm --filter @assistant/evidence build
pnpm --filter @assistant/evidence typecheck
pnpm test:mcp-1
```

命令由用户在主仓根目录执行。本包没有独立 test 脚本；MCP 来源回归由根目录专项覆盖。
