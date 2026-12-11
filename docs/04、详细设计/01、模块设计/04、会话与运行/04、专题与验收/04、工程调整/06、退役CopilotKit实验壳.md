# 退役 CopilotKit 实验壳

> 本文记录当时的实施范围和验证结果。当前实现与未关闭事项见所属模块设计及[当前工作](../../../../../当前工作.md)。

保留实验目录供查阅。将实验包移出 workspace、根脚本与常规门禁，更新锁文件与导航。验收核对活动包清单、架构门禁和正式 AG-UI 端点回归。

## 验收记录

2026-11-10，实验目录保留源码和历史测试。活动 workspace、根开发与测试脚本、架构扫描、Lint 和格式检查已排除实验。锁文件移除了实验项目条目，保留无活动项目引用的历史依赖记录。

pnpm -r list --depth -1 --json 确认 17 个活动项目。pnpm install --lockfile-only --frozen-lockfile --offline --ignore-scripts 通过。pnpm lint、架构测试 3 项、正式 AG-UI 端点测试 5 项及其依赖构建通过。正式端点测试使用本地设施，根全量测试、浏览器和部署未执行。权限、Context、Evidence 和 ADR 沿用现有设计。
