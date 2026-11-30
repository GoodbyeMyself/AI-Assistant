# ENG-01 UI 资源归目录

> 本文记录当时的实施范围和验证结果。当前实现与未关闭事项见所属模块设计及[当前工作](../../../../../当前工作.md)。

## 需求与设计

按用户确认方案，将 AssistantBrandIcon.tsx 放入 components，将 ai-elements.css、scrollbars.css 和具体工作区样式归入 styles。src/index.ts 保留公共导出，src/styles.css 保留公开样式聚合入口，外部 @assistant/assistant-ui/styles.css 与图标符号不变。

## 施工步骤

1. 移动图标、Tailwind 入口和滚动条样式；styles/workspace.css 保存原工作区规则，根 styles.css 按原顺序导入生成的 Tailwind CSS、滚动条和工作区样式。
2. 修复内部图标路径、Tailwind 相对 @source、包构建/监听脚本、dev-host 监听脚本及 components.json。同步包 README 和工程文档，不修改既有未提交的 components/README.md 删除。
3. 核对图标及 CSS 规则与基线一致，比较构建前后 Tailwind 与双端 CSS 的 SHA256。执行 UI/Web/Embed/dev-host 构建、类型、Lint、架构及 Chat Core 回归。
4. 归档验收、更新进度并本地提交。不新增依赖或机械测试，不 push、不部署。

## 退出与边界

旧内部引用清零、原公开入口保留、扫描目标正确、产物样式一致、相关门禁通过。权限、Context、Evidence、业务接口、样式选择器与主题色不变，无新 ADR。真实浏览器另记。

## 验证记录

迁移前 SHA256：Tailwind ADCF24B94BC5F3AD671DD5780F10BF86E31BF0F6F69B22853FF9ABDDCFA95A6D；Web CSS 387A5ED6FB432253C1174BC18F7D089F10FB2C5F4EAD2E7E0626FB136C937CCD；Embed CSS 5D77A3AFA461257A196CD6613AF28B30C05B1AE4F2ED0ED800D28A677F02B47A。迁移后上述三份产物 SHA256 全部一致，字节级核对通过。

## 实现与验证

图标移入 components，Tailwind 与滚动条样式移入 styles，原工作区规则归 styles/workspace.css；src/index.ts 和 src/styles.css 保留为公共入口。内部图标引用、Tailwind @source、build/dev:styles、dev-host 监听输入及 components.json 均已更新。包 README 同步当前目录。

实际命令：

- `pnpm --filter @assistant/assistant-ui... build`：通过。
- `pnpm --filter @assistant/assistant-web... --filter @assistant/assistant-embed... --filter @assistant/dev-host... build`：三应用及共享依赖构建通过；存在大于 500 kB chunk 提示，未调整分包。
- `pnpm --filter @assistant/assistant-ui --filter @assistant/assistant-web --filter @assistant/assistant-embed --filter @assistant/dev-host typecheck`：四包通过。
- `pnpm lint`：通过。
- `pnpm test:ag-ui-chat-core`：73 通过，零失败/跳过。
- 下列专项：38 通过，零失败/跳过。

```powershell
node --experimental-strip-types --test tests/architecture/boundaries.test.mjs tests/charts/message-layout.test.mjs tests/run-traces/trajectory-ui.test.mjs tests/run-traces/trajectory-feed.test.mjs tests/dev-host/credential.test.mjs tests/dev-host/context.test.mjs
```

两组回归合计 111 通过、零失败/跳过。使用现有 Mock/静态展示与本地测试设施，不代表真实模型、业务账号或 MCP 集成。本次不新增机械测试。

额外核对：图标及滚动条文件与 Git 基线内容一致；工作区 CSS 规则在去除注释与导入后格式化比对一致；Tailwind 扫描目标绝对路径、包 exports 均保持，shadcn CSS 指向存在的新文件；dev-host 启动脚本通过 `node --check apps/dev-host/dev.mjs`。生产旧内部引用检索清零。修改源码/配置 Prettier、git diff --check 与文档本地链接检查通过。

浏览器与 dev-host watch 启动未执行；根全量 pnpm test、真实业务、打包部署未执行。产物样式一致和相关门禁满足本轮退出条件；权限、Context、Evidence 和 ADR 不变。既有 components/README.md 删除不纳入提交。
