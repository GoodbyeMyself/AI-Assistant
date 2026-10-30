# 平台本地 Skills

此目录承载纯平台方法说明。业务 Tool、Schema、权限和 API 映射仍属于各系统独立 MCP。Skill 不注册 Tool，不授予权限，不执行脚本。

## 目录与功能

```text
skills/
├── platform-extension-guide/  # 平台扩展、Skill、业务 MCP 边界与加载验证
│   └── SKILL.md               # 必需的技能正文与 frontmatter
├── manifest.json              # 声明获批的目录与内容摘要
├── approval.json              # 绑定完整 Manifest 的部署批准
└── README.md
```

每个 Skill 使用独立直接子目录，可带参考文档；根级必须有 `SKILL.md`：

```markdown
---
name: my-platform-help
description: 说明何时读取本 Skill，控制在 500 字符内。
---

# 平台帮助

定义任务步骤和回答边界。Skill 不能修改身份或授权。
```

目录名必须与 name 相同，只接受小写字母、数字、点、下划线和连字符，长度 2～64。frontmatter 只允许 name 和 description。每个 Skill 最多 128 个文件、总计 2 MiB；一个目录最多 32 个 Skill。符号链接和路径逃逸拒绝加载。

## 审核、批准和启动

当前样例已附匹配的 Manifest 与批准文件。后续新增或修改 Skill 后，人工审核整个目录的内容，再由开发者在主仓根目录执行：

```powershell
pnpm skills:approve
```

该命令构建扩展运行时并重新生成 manifest.json / approval.json，**是显式批准操作**。服务启动不会自动更新批准摘要；漂移会阻止启动，未列入 Manifest 的新目录不会自动获得授权。脚本默认操作本仓 skills，可用 `pnpm skills:approve -- <目录>` 显式选择其他可信部署目录。

源码服务启动：

```powershell
$env:PLATFORM_SKILLS_DIR = (Resolve-Path ./skills).Path
pnpm dev:server
```

变量不设置时保持原行为，不扫描本目录。启动时复制为临时快照，Agent 只读该快照；修改源文件不会改变已运行快照，重新批准后需重启服务。

本地 Docker Compose 已配置 `../skills:/opt/assistant/skills:ro` 和容器内目录变量。代码变化须先由用户完成门禁及 `pnpm pack:local`，再按 deploy/README.md 重新构建、启动后端；仅启动 dev-host 不会把新 Skills 注入已有 Docker 后端。其他部署需显式配置目录并只读挂载。

## 快速验收

1. 启动新版后端，在管理员“平台扩展”页刷新，检查 `local-platform-skills`，工具数量 0、Skill 数量 1。
2. 新建会话，提问：**请使用 platform-extension-guide，读取该 Skill，解释平台扩展与业务 MCP 的区别，并完成 Skill 加载验证。**
3. 回答应正确区分平台 Tool/Skill 与业务 MCP；验证标记是 `PLATFORM_SKILL_GUIDE_V1`。
4. 在“运行追踪”中找到本次提问对应的 Run，检查是否记录了文件读取调用（例如 `read_file`），以及调用参数是否包含 `/skills/local-platform-skills/platform-extension-guide/SKILL.md`。如果存在该记录，可作为本轮读取 Skill 的证据；如果没有显示，需进一步确认内建文件工具是否被追踪采集，不能直接断定未加载。正文参数查看仍需既有审计权限，不为此自动提权。仅出现回答标记不能独立证明实际读取；聊天执行过程也不保证展示内建文件工具详情。
5. 再问“平台扩展可以贡献什么”，应解释架构边界，不查询设备、数据源或引用历史统计；模型是否选择读取 Skill 属于真实模型验收。

包式 platform-easter-egg 的示例仍独立存在，当前 1.1.0 Skill 演示“创造者是小马哥”的品牌身份回答，需要匹配的新批准摘要，见该扩展 README；启用本目录不自动启用该扩展。本目录的 platform-extension-guide 继续解释平台与业务 MCP 边界。

## 本地文件与隔离快照路径的关系

下面三种路径指向同一个获批 Skill 在不同阶段的位置：

```text
本地源码（维护者编辑、审核）
E:\Deep-Agents-AI-Assistant\skills\platform-extension-guide\SKILL.md
                 │ 校验清单、批准与文件内容摘要
                 ▼
服务端临时启动快照（复制后再次核对摘要）
<系统临时目录>/assistant-platform-extensions-<随机值>/
└── skills/
    └── local-platform-skills/
        └── platform-extension-guide/
            └── SKILL.md
                 │ FilesystemBackend 将快照根映射为虚拟根目录
                 ▼
Agent 看到并读取的虚拟路径
/skills/local-platform-skills/platform-extension-guide/SKILL.md
```

- `local-platform-skills` 是本地 Skill 目录在运行时的固定标识；`platform-extension-guide` 是 Skill ID，使用“扩展 ID/Skill ID”两层目录；末级目录保持与 SKILL.md 的 name 一致。
- 虚拟路径不是 Windows 盘符路径，也不是让你在主仓创建一个同名目录。Agent 只读获批快照，不直接读取你正在编辑的源目录。
- 启动快照的实际临时位置由运行服务的系统决定；Docker 中位于容器内部，不能按 Windows 源码位置查找。
- 编辑源文件不会即时修改已加载的快照。需要重新审核、执行 `pnpm skills:approve` 并重启后端，才能加载新内容。

**验证时区分两个结论：** 平台扩展页显示 Skill 数量，说明服务已挂载获批 Skill；本次 Run 中记录了对应文件读取，才能进一步证明模型本轮读取过它。没有读取记录时，应先检查追踪采集范围，不把“未显示”直接解释成“未加载”。

## 验证命令

全部由用户执行：

```powershell
pnpm lint
pnpm typecheck
pnpm build
pnpm test:platform-extensions
pnpm test
```

Mock/文件测试不能替代真实模型读取、浏览器或业务 MCP 验收。此功能没有上传、编辑、热更新或任意公网 Skill 市场。
