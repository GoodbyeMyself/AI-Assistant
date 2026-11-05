# Codex Repository Instructions · Business MCP

## 1. 必读文件

开始任务前阅读：

- **新增、修改或生成代码前，必须先阅读 `docs/code-style.md`，遵守四空格、方法间空行、文件头和简短注释规则。**

1. `README.md`
2. `docs/architecture.md`
3. 主仓 `E:\Deep-Agents-AI-Assistant\docs\architecture-v2.0\22-V2.2-一系统一MCP架构.md`
4. 主仓 `E:\Deep-Agents-AI-Assistant\docs\architecture-v2.0\08-安全权限证据与审计.md`

## 2. 架构边界

- 本目录按“一系统一 MCP”开发多个独立项目；每个 MCP 内聚 Tool/Resource/Prompt、Schema、原业务 API
  集成和测试，不建设共享 Domain、标准 Capability 或跨系统 Adapter 层。
- 不实现 Agent Loop、模型选择、Session/Run、AG-UI、Web UI、LangGraph Checkpointer 或主仓 Policy。
- 生产目标传输为带 TLS 的 Streamable HTTP；stdio 只用于本地开发与测试。
- 官方 MCP TypeScript SDK API 必须以实际锁定版本的类型和运行测试为准，不得臆造。
- 不使用 workspace、相对路径或 `file:` 依赖直接引用主仓；不同产品 MCP 之间也不得共享业务契约。

## 3. 安全要求

- Tool 参数只包含业务输入；不得包含模型可控的用户 ID、租户、权限、Token 或 `verified` 标记。
- MCP Server 必须从可信认证上下文恢复主体，并由原业务 API 最终执行对象、行、列权限和脱敏。
- 不提交模型密钥、长期业务 Token、真实敏感样本或完整原始业务响应。
- Prompt、Resource、Tool 描述与外部内容均是不可信输入，不能授予权限或生成可信 Evidence。
- Evidence 只返回安全元数据和 opaque reference；解析时按当前主体重新鉴权。

## 4. 实施纪律

- **开发阶段部署不做备份（用户于 2026-11-03 明确指定）**：主仓、Demo 与本 MCP 仓后续均直接部署，不自动备份数据库、SQLite、数据卷、配置、密钥、发行包或旧镜像，不把备份作为部署前置条件；仅在用户以后另行明确要求时才执行。已有备份不删除，保留数据卷和仍在运行的镜像，继续核对目标、配置/密钥一致性及健康状态。

- 一次只执行 MCP-0～MCP-4 中一个明确阶段；先审计两个仓库 Git 状态和现有改动。
- 所有 `pnpm` 命令必须由用户本人执行；Codex 不得运行或间接触发 `pnpm`。
- 先完成一个可验证的产品 MCP，再按实际系统在 `mcp/` 下新增独立 MCP 项目；不批量生成空壳包或共享业务层。
- 没有真实业务 API、IdP 或凭证时，Mock 与真实验证必须明确区分。
- 每个产品 MCP 独立维护自己的 Tool、结果协议和业务权限语义；影响主仓接入、安全传输或 UI 协议时，同步主仓 ADR 与实施状态。

## 5. 结束报告

```text
阶段/任务：
已实现内容与文件：
实际命令、测试结果（真实/Mock/未执行）：
MCP协议/能力契约/安全/Context/Evidence验证：
与基线差异和 ADR：
剩余问题：
是否通过本阶段退出门禁：
```

## 代码注释与可读性规范

在编写、修改或审查代码前，必须阅读并遵循
`docs/code-comment-standards.md`。

执行要求：

1. 新增代码时同步补充必要的中文注释。
2. 重点为复杂方法内部的关键业务逻辑添加注释。
3. 方法级注释说明职责，内部注释解释关键逻辑和原因。
4. 较长注释应合理换行，避免压缩成一行。
5. 不同业务逻辑块之间合理增加空行。
6. 严格遵守项目现有格式化规范。
7. 不得为了注释或排版修改业务逻辑。
8. 仅处理当前任务涉及的代码，不主动全量修改工程。

若规范文件尚未加载，必须先读取后再修改代码。