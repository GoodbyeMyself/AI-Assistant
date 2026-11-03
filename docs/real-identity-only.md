# 本地与部署环境只使用真实身份

状态：2026-11-03 源码已修正，待用户验证/打包，未部署。ADR-084。

## 检查结果

- 原 Web 配置内置 user-a/user-b/admin 和 mock-token-*，在未启用 external 模式、未提供 Token 回调时可显示模拟选择器；Vite 对部分 API 目标默认走此分支。
- 原 createAgentApplication 在未传 identity 且没有平台账号配置时自动 new MockIdentityProvider，导致缺少真实认证配置时仍接受测试 Token。
- 用户粘贴真实 Token 的 dev-host 路径本来就经过后端 /identity 验证，并通过 WebPreview 注入 getAccessCredential，没有自动换成模拟用户。其 MCP 菜单缺失是业务主体与平台账号分类的问题，不能据此推断用户正在使用 Mock，也不能靠切换模拟管理员解决。

## 修正

删除 Web 内置身份配置及模拟切换器；AppLayout 始终通过真实平台会话或后端 /identity 确定用户与角色，不根据前端 profile 授予管理员权限。旧 VITE_IDENTITY_MODE=mock 不再生效，不再给界面注入模拟业务对象。身份回调变化时旧身份不得继续展示或授权。

应用工厂默认 UnauthenticatedIdentityProvider：无认证配置时，包括旧 mock-token-user-a/user-b/admin 在内的所有凭证均拒绝，公共 OpenAPI 可保持健康可见。真实 HTTP 提供方与平台账号认证逻辑保留，缺少业务身份接口不妨碍平台自有账号登录。

MockIdentityProvider 与固定测试用户移入 tests/helpers/mock-identity.mjs，取消服务端公开 Mock 导出，既有依赖测试显式注入 fixture。测试双端数据隔离仍可使用 Mock，但正常源码与发行包不携带模拟用户。现有旧发行包尚未重建，因此线上/旧 dist 状态不能据此认为已清理。

新增身份回归验证无配置的匿名/旧 Mock Token/任意 Token 均401，临时票证不可签发，公共 OpenAPI 可访问。Codex 未运行 pnpm；用户需执行 typecheck、lint、test:identity-http、test:models、test:usage、test:mcp-1、test:platform-extensions、test:attachments、test:ag-ui-hitl、test:platform-accounts、build，全部通过后再 pack:local。真实 Token 仍须后端可信身份接口核验，未用真实凭证代替测试。

本阶段仅清理模拟身份。dev-host 的真实业务 Token 尚不等价于平台账号会话，个人 MCP 菜单需要后续统一交接，不能简单放宽服务端 owner/账号校验。部署仍按开发约定不创建备份。
