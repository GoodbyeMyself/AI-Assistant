# MCP 项目目录

每个业务系统在本目录拥有独立项目，例如 `governance/`、后续的 `product-b/`。
目录名称使用系统名；包名保留 `@business-mcp/<系统名>`，各自维护工具、Schema、认证与测试。

根目录 workspace 只用于本仓构建和依赖管理，不引入共享业务契约，不与主仓或 Demo 建立 workspace、相对路径或 file 依赖。
