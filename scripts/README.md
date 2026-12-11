# 维护者脚本

```text
scripts/
├── approve-platform-skills.mjs  # 审核后生成本地 Skill 清单和批准摘要
└── README.md
```

脚本由维护者显式执行，不在服务启动或模型 Tool 调用中运行。`pnpm skills:approve` 先构建所需运行时再运行批准脚本，默认处理主仓 `skills/`；执行前须审核全部 Skill 正文和参考资料。命令支持显式目录参数，拒绝多余参数。

## 执行命令

新增或修改 Skill 后，先审核正文及参考资料，再由用户本人在主仓根目录执行：

```powershell
cd E:\Deep-Agents-AI-Assistant
pnpm skills:approve
```

命令会校验 `skills/` 下的 Skill，并更新 `skills/manifest.json` 与 `skills/approval.json`。成功后需重启启用了该目录的后端，才能加载新快照；命令不会自动重启服务。

脚本只更新目标目录中的 manifest.json 和 approval.json，不启停服务、不修改密钥或用户权限。文件变化需重新批准并重启，路径/内容校验失败时不生成新批准。操作及验证步骤见 [平台 Skills](../skills/README.md)。所有 pnpm 命令由用户执行。
