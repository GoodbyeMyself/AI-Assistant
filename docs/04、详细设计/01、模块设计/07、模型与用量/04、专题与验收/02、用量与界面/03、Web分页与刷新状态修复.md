# Web 分页与刷新状态修复

> 本文记录当时的实施范围和验证结果。当前实现与未关闭事项见所属模块设计及[当前工作](../../../../../当前工作.md)。

2026-11-13，用户反馈额度概览的调用明细翻页后回到按模型统计，并要求检查整个 Web 的同类问题。

## 需求、定位与方案

调用明细请求期间，useTokenUsageQuery 隐藏原报表，TokenUsagePage 用骨架屏替换 UsageBreakdown，造成 Tabs 卸载及默认项恢复。修改查询 Hook 仅在同 transport、scope 和筛选条件下的分页期间保留报表，在明细表显示 loading 并禁用翻页。首次加载和筛选范围改变继续显示加载态。其他主体和范围不复用数据，过期请求继续按原生命周期隔离。

检查 Web 全部页面中的 Tabs、loading/busy 条件替换、Skeleton、动态 key 和共享分页调用方。发现平台扩展使用的 ResourcePanel 刷新时也会卸载表格，改为保留同 transport/resource 的结果并使用局部 Spin。MCP 管理、运维管理、安全防护、系统配置及反馈页签宿主未发现相同的分页卸载路径。评测列表会清空加载中的结果，但页签由 URL 持有。会话及审计列表保留表格宿主。检查针对分页和刷新状态，未进行所有 Web 业务功能的完整验收。

修改文件为 useTokenUsageQuery.ts、TokenUsagePage.tsx、UsageBreakdown.tsx、UsageDetails.tsx 和 ResourcePanel.tsx。复用现有表格 loading、分页禁用和认证机制。接口、Context、Evidence 与业务授权契约沿用已有实现。

## 施工与验收

先定位共享查询和表格消费者，再实现保留报表与明细加载，随后处理资源刷新并验证。实际命令与结果如下。

- Web typecheck、上述文件局部 ESLint 及 git diff --check 通过。
- pnpm test:usage 通过 10 项，零失败、零跳过。包含测试框架提供的合成数据，未产生新的真实模型调用。
- Web build、pack:web 和 local-compose.ps1 的 web 更新通过，构建仍有超过 500 kB 的分块警告。
- 真实平台管理员浏览器验证明细从第 1 页依次到第 2、3 页，再返回第 2 页，页签始终为调用明细。
- 平台扩展刷新后表格可见且数据回显。当前仅 3 条扩展，第二页保持未做真实数据验证。

本次修复验收通过。其余页面结论来自源码检查，未冒充所有页面的浏览器回归。
