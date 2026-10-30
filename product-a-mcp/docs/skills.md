# Product A 业务 Skills

当前阶段：MCP 业务 Skill 首期，代码已补充，所有构建、类型检查、运行测试和真实模型验证待用户执行。

## 目录与职责

- `tools/<service>/*.yaml`：业务工具配置，与 skills 同级。
- `skills/<name>/SKILL.md`：业务工作流内容，name 与目录名一致；可增加 Markdown 参考文件。
- `src/skills`：加载、校验与 MCP Resource 注册，不执行模型或 Agent Loop。
- `src/configured-tools`：YAML 解析、Schema、工具注册和执行协调。
- `src/security`：脱敏和写治理；`src/audit`：审计存储和查询。
- `src/mcp`：协议上下文桥接与通用治理常量；`src/api` 和 `src/http` 保持原职责。

`platform-capabilities` 在用户询问平台功能时按当前同 Server 工具清单介绍能力，不调用业务接口，工具依赖为空；文档列举的实现范围不等于本轮全部开放。

`metadata-task-diagnosis` 使用 list_metadata_tasks 和 get_metadata_task 进行只读排查。业务步骤与名称只存在于本仓；主平台仅实现通用发布内容治理与加载。

## 发布协议

当前使用标准 MCP Resources 承载自有 `assistant-mcp-skills-v1` 配置，不声明实现官方 `io.modelcontextprotocol/skills` 扩展，也不调用尚未验证兼容的专用扩展 API。

- 清单 URI：`assistant-skill://catalog/v1`，包含协议版本、Skill 名称/描述、工具依赖以及每个文件的相对路径和 SHA-256。
- 文件 URI：`assistant-skill://<name>/<path>`，只允许已加载的静态 Markdown 文件。
- 清单摘要为实际清单 UTF-8 文本的 SHA-256；文件摘要为实际文件 UTF-8 文本的 SHA-256。换行变化也会改变摘要。
- MCP 启动时读取明确配置的 `PRODUCT_A_MCP_SKILLS_DIR`，未设置时不发布业务 Skill。HTTP 每请求的 Server 复用启动时加载的文档快照，修改文件后必须重新审核、打包、重启。
- 一次最多 32 个 Skill、128 个文件，每文件 32 KiB，总内容 512 KiB；拒绝符号链接、非法路径、脚本与异常文件类型。不得在 Skill 中存放敏感业务数据、凭据或模型 Key。
- 内容发现与读取沿用既有 HTTP 身份校验；发现身份只可读取静态文档，不可执行业务 Tools。平台实际装载使用当前用户的业务凭证，不使用发现凭证。

## 编写

```markdown
---
name: task-review
description: 当用户需要查看任务状态时使用。
metadata:
  tools:
    - list_metadata_tasks
---

使用 {{tool:list_metadata_tasks}} 查询本轮真实任务状态。
```

首期采用简单的单行 frontmatter 字段：name、description 和 metadata.tools。name 使用小写字母、数字和连字符；description 使用不带 YAML 引号、无换行的文字。工具依赖只允许本 MCP 已存在的 read 工具；不调用业务工具的说明型 Skill 使用 `metadata.tools: []`，不需要虚构工具依赖。正文使用 `{{tool:原始工具名}}`，由平台在摘要校验后绑定成当前 Server 的模型工具名。未知依赖、写工具依赖和缺失占位符绑定均拒绝；支持文件也可以使用相同占位符。

平台只将经核验的 name、description 交给官方 Skill 加载器，不转发任意 frontmatter 执行或工具授权配置。Skill 只指导方法，不代表原业务事实、Evidence、身份或权限；业务工具仍逐次鉴权，写操作仍由既有表单和审批链路控制。

## 审核与接入

以下命令仅由用户执行，在 MCP 仓根运行：

```sh
pnpm typecheck
pnpm test
pnpm build
pnpm skills:review
pnpm pack:product-a
```

`skills:review` 输出清单及内容摘要供人工审核，不写平台批准；打包的 `skills-review.json` 记录实际发行目录清单，仍不是批准授权。包中包含 skills 目录，Compose 已配置 `/opt/mcp/skills`；其他部署须显式添加 PRODUCT_A_MCP_SKILLS_DIR。

平台首期只支持受管理 HTTP MCP 的 current-user 认证路径，部署维护者审核内容后，在平台环境显式设置：

```json
MCP_SKILL_APPROVALS=[{"serverId":"当前获批Server标识","endpoint":"https://实际已批准地址/mcp","catalogDigest":"审核后的64位SHA256"}]
```

这是环境变量值的示意；不要把整个示例当 JSON 文件直接提交。endpoint 必须与当前批准连接完全一致，Server 需已启用，Skill 引用的工具及 Schema 必须在当前批准集合中。平台管理员现有工具批准不会隐式批准 Skill；首期没有 Skill 在线审批 UI。环境批准更新需重启平台。

平台按当前用户读取清单与文件，核验摘要和依赖后创建本 Run 私有快照，合并已有平台 Skill，仅允许 `/skills` 读取并禁止写入。官方 Deep Agents 使用名称与描述发现 Skill，按需读取正文。正文内业务事实仍来自正常 MCP 调用与来源核验。不同用户不共享业务 Skill 文件快照；同名 Skill 冲突拒绝，不静默覆盖。成功、失败、取消和审批暂停后回收当前执行的临时目录，恢复执行时重新读取并核验；MCP 配置版本变化拒绝恢复旧审批。暂停期间的内容变化会在重新装载时因摘要不匹配而拒绝。

主仓验证命令（仅由用户执行）：

```sh
pnpm test:mcp-skills
pnpm test:mcp-1
pnpm test:mcp-http
pnpm test:platform-extensions
pnpm lint
pnpm typecheck
pnpm build
```

专项包含协议/存储/凭证替身与官方 SDK 模拟模型测试，不代表真实业务或模型集成通过。真实验收需获批部署、新会话、任务排查请求，确认执行追踪中存在 Skill 文件读取及本轮真实只读 Tool 调用；仅看到 Skill 元数据不能算作正文已读取。未运行部署、未配置实际摘要或修改平台连接批准。
