# Product B MCP

Product B 维护工单系统的独立 MCP Server。目前提供只读 Tool：

```text
list_open_work_orders
```

输入为站点、可选优先级和数量上限；输出为 Product B 自有的未关闭工单结构与 opaque Evidence
reference。当前业务数据、站点授权和 Evidence 均为明确 Mock，不代表真实业务系统已接入。

本项目不依赖 Product A MCP，也不共享 Product A 的 Tool、Schema、错误码或业务权限。

用户验证命令：

```powershell
pnpm --filter @business-mcp/product-b build
pnpm --filter @business-mcp/product-b typecheck
pnpm --filter @business-mcp/product-b test
pnpm --filter @business-mcp/product-b serve:stdio
```
