# 动态模型管理与会话切换验收（2026-10-25）

对应 ADR-046。用户确认方案并单独授权本次 pnpm 检查与部署；不修改仓库执行规则。

## 实现范围

- 模型管理：管理员新增、编辑、启停、默认模型、测试连接；普通用户仅可获取启用模型的安全元数据。
- DeepSeek 与阿里百炼通义千问，供应商参数隔离，固定官方 HTTPS 地址，不开放任意网络目标。
- AES-256-GCM 密钥加密，独立持久化部署主密钥，HTTP 不回传密钥；首次导入既有 DeepSeek 配置，之后页面配置为准。
- Web 与嵌入助手共享顶部模型选择器；会话持久化 modelId、Run 固定配置版本；活动/待确认期间禁止切换或编辑正在引用的模型，保留官方线程与历史。

## 自动验证

- pnpm typecheck：通过，包含构建。已知 Vite 大包提示保留，不属新增阻断。
- pnpm lint：通过。
- pnpm test：99 项通过，其中新增 8 项模型专项。Mock 提供商验证官方 Deep Agents 的两轮会话切换；不是两家厂商真实联网成功的证明。
- pnpm test:postgres：专用 _test 数据库 3 项通过，包含新模型表持久化、密钥不明文、审计和乐观并发。仅临时测试数据并恢复原测试注册表，不碰业务数据库。
- node --test tests/identity/http-profile-identity.test.mjs：3 项通过。最初并发构建遇 Windows EBUSY，等待打包结束后单独运行通过；不把失败尝试计为通过。
- pnpm pack:local：通过。

## 部署及真实验收

发布前已备份现有 PostgreSQL，备份属于敏感文件，不提交。initialize-local.ps1 为本机生成并保留加密主密钥，不输出其内容。

- ./deploy/local-compose.ps1 start：4 个平台容器健康，node deploy/verify-local.mjs 通过。MCP 和 Product A 容器未重建，MCP 配置及 22 个批准工具保留。
- 真实浏览器：现有管理员登录会话正常；模型管理页已显示导入的 DeepSeek / deepseek-flash，Key 仅显示“已加密配置”。供应商切换至千问时展示匹配的地域配置，未填写或伪造千问 Key。
- 真实页面点击测试连接：首次失败提示正确；复核后真实 DeepSeek 工具调用测试通过。独立诊断中一次官方 Agent 调用出现 Connection error，随后同客户端流式调用与官方 Agent 调用成功，未改写业务结果或用 Mock 掩盖失败。此类外部连接波动仍可能发生。
- 真实模型管理编辑：保持调用参数和 Key 不变保存成功，配置 revision=1、default@2；刷新页面仍保留。没有重新部署，证明页面修改持久化生效；未向页面回填 Key。
- Web 新会话顶部选择模型持久化到 Session.modelId=default；运行中选择器禁用。真实 Run 1ad9090c-f6e2-4d61-b213-237c3faa0971 使用数据库 default@1 完成 list_data_sources，返回现有 id 2、4。此前验收 Run 83116c53-5a01-4b2f-8461-3334e128bc25 失败记录如实保留。
- 来源 mcp_67afdee1-b55a-420c-8499-c1fc561fddf0 在页面打开后，当前身份重新查询与结果摘要匹配通过。
- Product A 管理端工作台嵌入助手已显示共享模型选择器，不改 Product A 工程。
- 实际生产注册表重新创建管理服务时只传加密主密钥、不传模型环境变量，成功加载 default@2，验证后续不依赖环境模型配置。
- 总计 105 项自动测试通过（99 全量 + 3 PostgreSQL + 3 身份），真实查询及来源核验额外验收通过。千问缺真实 API Key，仅完成代码、配置和 Mock 验证；需管理员在页面填写有效 Key 后测试。未做任何业务新增/修改/删除。

截图：dynamic-model-management.png、dynamic-model-embed.png，保存在本次 Codex 可视化目录。
