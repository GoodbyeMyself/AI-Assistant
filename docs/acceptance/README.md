# 验收记录索引

本目录保存已完成阶段的历史验收证据，包括实际执行命令、测试结果、Mock 边界、安全校验和退出门禁。当前实施状态以 [implementation-status.md](../implementation-status.md) 为准；验收报告用于追溯“当时如何验证”，不代表生产环境已上线。

## 目录结构

```text
acceptance/
├── evolution/  # 后续演进及部署证据
├── milestones/  # M0～M5 历史验收
└── README.md  # 模块使用与职责说明
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** 验收证据导航：milestones 保存 M0～M5 阶段记录，evolution 保存后续演进与部署证据；当前状态以实施状态文档为准。

## M0～M5：架构基线实施

- [M0：工程初始化与框架验证](milestones/m0-acceptance-report.md)
- [M1：插件自动发现与双 Adapter POC](milestones/m1-acceptance-report.md)
- [M2：企业可信执行闭环](milestones/m2-acceptance-report.md)
- [M3：React 独立 Web 与共享聊天](milestones/m3-acceptance-report.md)
- [M4：嵌入式助手与多宿主 SDK](milestones/m4-acceptance-report.md)
- [M5：独立部署与系统验收](milestones/m5-acceptance-report.md)

## E0～E5：插件化扩展演进

- [E0：决策固化与回归基线](evolution/e0-acceptance-report.md)
- [E1：Capability SDK 与动态 Catalog](evolution/e1-acceptance-report.md)
- [E2：Plugin Bundle V2 与事务式装载](evolution/e2-acceptance-report.md)
- [E3：Plugin Skill 自动发现](evolution/e3-acceptance-report.md)
- [E4：标准能力包拆分与 Adapter 迁移](evolution/e4-acceptance-report.md)
- [E5：系统验收、发布流程与文档收口](evolution/e5-acceptance-report.md)

## AG-UI 协议与前端演进

- [Ant Design X Shared Chat Core 默认切换 AG-UI](evolution/ag-ui-shared-chat-core-acceptance-report.md)
- [AG-UI Human-in-the-loop](evolution/ag-ui-hitl-acceptance-report.md)
- [AG-UI 命令入口](evolution/ag-ui-command-acceptance-report.md)
- [AG-UI 事件端点](evolution/ag-ui-endpoint-acceptance-report.md)
- [取消与恢复边界](evolution/ag-ui-cancel-acceptance-report.md)
- [宿主导航动作](evolution/ag-ui-host-action-acceptance-report.md)
- [CopilotKit 可选 Shell](evolution/copilotkit-shell-spike-acceptance-report.md)
- [CopilotKit 浏览器验收](evolution/copilotkit-shell-browser-acceptance-report.md)

## V2.2 与当前平台演进

- [安全与额度页面布局优化及部署](evolution/security-layout-deployment-2026-11-01.md)

- [Web 安全与额度保护：验证及部署](evolution/security-budgets-deployment-2026-11-01.md)

M0～M5、E0～E5 中的 Adapter/Capability/Plugin 为当时架构证据，不是当前可用目录或部署入口。当前以一系统一 MCP 和平台扩展边界为准。

- [V2.2 S1 结构纠偏](evolution/v2.2-s1-acceptance-report.md)
- [MCP 首期接入](evolution/mcp-1-acceptance-report.md)
- [平台扩展 PEX-1](evolution/platform-extension-pex-1-acceptance-report.md)
- [运行策略](evolution/runtime-policy-acceptance-report.md)
- [Product A 真实导航](evolution/product-a-real-navigation-2026-10-24.md)
- [业务/MCP/平台独立部署](evolution/mcp-independent-deployment-2026-10-25.md)
- [MCP 连接管理](evolution/mcp-connection-management-2026-10-25.md)
- [动态模型管理](evolution/dynamic-model-management-2026-10-25.md)
- [Token 用量](evolution/token-usage-2026-10-26.md)
- [附件部署](evolution/attachments-deployment-2026-10-27.md)
- [内联来源部署](evolution/inline-citations-deployment-2026-10-28.md)
- [本地 Docker 初期验收](evolution/local-docker-acceptance-report.md)
- [2026-10-29 本地 Docker 部署](evolution/local-docker-deployment-2026-10-29.md)

## 维护规则

- 新的阶段验收报告应放入对应分类，不再平铺到 `docs/` 根目录。
- 报告保留当时的真实命令与结果，不使用后续结果覆盖历史证据。
- 实现状态、上线边界或能力契约变化时，同步更新 `implementation-status.md` 及相关 ADR。
