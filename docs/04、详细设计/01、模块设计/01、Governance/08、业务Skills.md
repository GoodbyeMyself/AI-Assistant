# 业务 Skills

## 当前内容与协议

platform-capabilities 按当前同 Server 工具介绍能力，依赖为空，不提供当前业务事实；metadata-task-diagnosis 依赖 list_metadata_tasks 和 get_metadata_task，指导只读排查。实际开放范围以当前工具及批准为准。

标准 MCP Resources 承载自有 assistant-mcp-skills-v1 协议，不宣称已实现官方 Skills 扩展。目录 URI 为 assistant-skill://catalog/v1，文件 URI 为 assistant-skill://技能名/相对路径；目录文本和文件分别按实际 UTF-8 字节计算 SHA-256，换行也影响摘要。

GOVERNANCE_MCP_SKILLS_DIR 明确设置时启动加载静态快照，未设置发布空目录。最多 32 技能、128 文件、单文件 32 KiB、总计 512 KiB；拒绝符号链接、非法路径、脚本和非 Markdown 文件。

## 编写约束

skills/技能名/SKILL.md 必含 YAML frontmatter：name、description、metadata.tools。目录名与 name 相同；依赖必须是当前 MCP 存在的 read 工具。支持 Markdown 参考文件，正文以 {{tool:原始工具名}} 占位，平台核验后绑定真实模型工具名。

Skills 不保存敏感数据、凭据、动态事实或授权声明；读取内容不代表执行业务成功，事实仍来自本轮授权工具。平台只接收经核验字段，不执行任意 frontmatter 配置。

## 审阅、批准与加载

MCP-101 下，平台管理员可使用专用发现身份读取目录与已加载的静态 Markdown，无须个人业务授权。handler 使用启动快照的精确 URI 集合限制读取，不向发现身份开放其他 Resource 或任何 Tool。正常业务调用仍使用用户业务凭证；静态方法资料不构成业务授权。本机及真实平台验证见[验收状态](../../../08、测试与验收/03、历史验证基线.md)。

用户执行 pnpm skills:review 生成审阅信息，pack 的 skills-review.json 描述实际发行内容；两者均不写入平台批准。部署更新后，平台管理员分别发现与批准 Skills，核对 endpoint、catalogDigest 和只读工具依赖。当前主仓支持 current-user 与 bearer 受控认证及管理审批，不要求把目录配置手工复制到业务源码。

平台为每轮生成私有只读快照，官方 Deep Agents 按需读取；业务内容不能授予工具权限，同名冲突拒绝。内容变化需重新审阅、打包、加载及批准，不热更新。

依据：[加载器](../../../../mcp/governance/src/skills/load.ts)、[Resource 注册](../../../../mcp/governance/src/skills/register.ts)、[工具依赖检查](../../../../mcp/governance/src/server.ts)、[审阅脚本](../../../../scripts/governance/review-governance-skills.mjs)。
