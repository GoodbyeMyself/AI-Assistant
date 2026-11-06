# Product A MCP

封装 Product A 网关：四个服务目录、22 个工具（10 read、8 write、4 destructive）、两项静态业务 Skills。业务认证、字段、错误与原 API 映射由本项目拥有；不实现 Agent、Session/Run 或 Web UI。

- [需求](../../docs/03、功能设计/01、ProductA/01、需求说明.md)
- [工具与 API 映射](../../docs/03、功能设计/01、ProductA/02、工具与API映射.md)
- [认证与调用](../../docs/03、功能设计/01、ProductA/03、认证与调用.md)
- [写入与幂等](../../docs/03、功能设计/01、ProductA/04、写入与幂等.md)
- [脱敏与审计](../../docs/03、功能设计/01、ProductA/05、脱敏与审计.md)
- [业务 Skills](../../docs/03、功能设计/01、ProductA/06、业务Skills.md)
- [部署与更新](../../docs/05、部署运维/01、部署与更新.md)

启动时固定 tools 和 skills 配置；更新后重新审核、打包、加载并核对平台批准。真实写入须业务授权，回执结果未知不自动重放。运行测试替身只在 tests，不作为部署业务来源。

管理发现可独立配置 `PRODUCT_A_MCP_DISCOVERY_TOKEN`（至少 32 字符、不含空白），仅允许工具定义和启动快照内静态 Skills。示例 Compose 从私有 `MCP_DISCOVERY_TOKEN` 透传；平台对应目标的发现凭证引用须匹配。不要使用个人业务 Token、审计索引秘密或旧委托密钥。发现权限不授予业务调用权限；新实现的验证/部署状态见[MCP-101](../../docs/05、MCP101独立发现需求设计.md)。
