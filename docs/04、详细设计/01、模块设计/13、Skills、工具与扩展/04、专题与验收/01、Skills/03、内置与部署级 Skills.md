# 内置与部署级 Skills

Skills 为 Agent 提供平台方法。主仓工具包可以随部署贡献已声明的 Skills，部署方也可以通过 `PLATFORM_SKILLS_DIR` 加载审核过的本地 Skills。两种入口均在后端启动时生成只读快照。

## 写作与接入

编写 `SKILL.md`，通过前置元数据声明名称和说明。写清适用场景、步骤和需要读取的同目录参考资料。包内 Skills 由工具包 Manifest 声明和发布，参见[内置工具](../02、工具/03、内置工具.md)。本地 Skills 按下列流程审核、批准及加载。

## 本地 Skill 的目录与批准

```text
<部署方配置的 PLATFORM_SKILLS_DIR>/
├── manifest.json
├── approval.json
└── <skill-id>/
    ├── SKILL.md
    └── <可选参考文档>
```

直接子目录与 Skill name 一致，使用允许的小写标识，长度 2～64；SKILL.md 的 frontmatter 仅 name/description，description 最多 500 字符。最多 32 个 Skill，每个最多 128 文件和 2 MiB。文件、根及祖先路径拒绝符号链接，受限路径与摘要检查防止目录逃逸和审核后漂移。

维护者先审阅全部文件，再在主仓执行 `pnpm skills:approve`。可用 `pnpm skills:approve -- <目录>` 指定可信目录。命令构建相关运行时并写入 manifest/approval，记录本次显式批准。启动不会自动重算批准，内容漂移拒绝加载，未声明的新目录不会自动获准。

设置 PLATFORM_SKILLS_DIR 并只读挂载至服务后，Loader 复制到临时启动快照，再核验摘要；Agent 看到 `/skills/local-platform-skills/<skill-id>/SKILL.md`，不是宿主盘符路径。修改源文件不会改变已运行快照，重新审核、批准并重启后端才生效。只重启 dev-host 不会更新 Docker 后端内容。

## 验证是否生效

在「集成 → 工具」查看随包加载的能力。发起新对话，明确请求使用该 Skill，再在运行轨迹核对 `read_file` 和对应的 `/skills/…/SKILL.md` 路径。卡片数量只反映加载状态，实际读取需要对应的运行记录。追踪缺少读取事件时，先核对模型路由、用户意图和内建工具采集范围。

## MCP Skills

业务系统的方法与依赖由对应 MCP 发布，经平台批准后按当前身份生成 Run 私有快照。加载时拒绝重名覆盖。Skills 只提供方法，工具授权、Evidence 和写入确认由平台执行。

- [本地 Skills 批准脚本](../../../../../../scripts/approve-platform-skills.mjs)
- [MCP Skills 快照](../../../../../../apps/agent-server/src/composition/mcp-skill-snapshot.ts)
