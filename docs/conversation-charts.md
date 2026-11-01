# 对话 ECharts 图表（ADR-067）

状态：2026-11-01 用户确认 typecheck（含构建）、lint、test:charts、test 全部通过；Codex 未代跑，未收到详细日志或测试计数。专项使用 Mock 模型/MCP；已部署 2026-11-01 00:03:54Z 发行包，健康、资源哈希及匿名鉴权检查通过；真实模型、真实业务数据与双端页面验收仍待完成。详见 [部署记录](acceptance/evolution/echarts-deployment-2026-11-01.md)。

## 使用与边界

用户可以要求“以柱形图展示查询结果”“改成折线图/饼图/环形图”。模型通过已批准 MCP 查询获取当前数据，再调用内置纯展示工具 `platform_present_chart`。模型选择图形、字段映射与计数方式，服务端机械提取数值或按分类计数；无需为每个业务场景开发 React 图表组件。平台不维护产品字段表、业务统计口径或业务 API。

首期支持 bar、line、pie、donut，以及多数值系列、堆叠、标签和单位；不接受任意 ECharts option、JavaScript、回调、HTML、CSS、URL、远程数据集或自定义图元。React 只渲染一个通用 ECharts 容器，由固定转换器构造 Option。前端图表代码集中于 `packages/assistant-ui/src/view/charts/`：`EChartsView.tsx` 负责展示与生命周期，`chart-option.ts` 负责参数转换，`echarts-engine.ts` 负责引擎按需注册；外层 `AssistantViewRenderer` 仅分派视图。ECharts 6.1.0 按需注册三种图形与必要组件，Canvas 和 richText tooltip 避免 HTML tooltip；引擎动态导入，卸载释放实例/观察器，随容器和主题变化更新，加载失败仍可查看数据表。

## 工具输入

以下是参数形状示意；引用和字段必须来自本轮实际工具结果，不是可直接运行的业务样例：

```json
{
  "sourceReferenceId": "mcp_<本轮真实 UUID>",
  "chartType": "bar",
  "title": "各分类数量",
  "rowsPath": ["items"],
  "categoryField": "category",
  "aggregation": "count",
  "valueFields": [],
  "showLabels": true,
  "stacked": false
}
```

`rowsPath` 最多 12 层，访问对象自有属性，不解释表达式、不遍历原型。选中的数组需要 1–500 行对象，分类为字符串或数字，最多 6 个数值字段；不做字符串转数字、分页补全、排序、求和或自动截断。aggregation=none 直接绘制 1–6 个真实数值字段；aggregation=count 要求 valueFields=[]，由程序按分类统计本次返回的行数，系列名为“记录数”，不使用 ID 值冒充数量。行计数不等于全量或去重业务对象数。需要其他汇总时先使用当前 MCP 已批准且真实支持的业务查询；缺少合适结果时说明限制，不能伪造一份可画的数据。行/列/对象权限和业务统计语义由 MCP 与原系统负责。

显式 null 仅在线/柱图中保留为缺失值，折线不连接缺口；缺字段、非有限数字和超限拒绝。饼/环图只接受一个无缺失、非负、至少一个正数的系列，并禁止堆叠。模型填写的标题和单位属于展示描述，不自动变成经核实的业务统计口径。

## 来源、运行与保存

- 使用已安装官方 LangChain `tool` / 注入的 `ToolRuntime.state/context`，不修改 Deep Agents 循环，也不增加业务 MCP Tool。
- 绘图工具只读取本轮带平台 `MCP_QUERY_EVIDENCE_ARTIFACT` 的成功 ToolMessage；普通文本、模型自造引用、其他 Run 的历史来源或本轮尚未完成的并行查询均不能成为数据源。
- 当前工厂将已保护 structuredContent 的 JSON 放在消息最后一行。绘图工具解析后核对可信来源中的 SHA-256 摘要，不从提示文本或历史答案推导数值；格式不匹配失败关闭。工具成功仅表示图表构造成功，不增加业务 Evidence。
- 服务端使用保留工具名及 Run 绑定的私有 artifact 发布 `chart.echarts` View，重新校验字段、数据与当前 Run/主体的来源归属。其他 MCP 或平台 Tool 自报该字段不能发布图表。展示参数、标题及提取值继续经过通用敏感信息保护。
- View 使用原 `view.created` → AG-UI 自定义事件 → 共享 reducer 通道持久化和恢复；不新增表、HTTP 路由、权限、网络目标或跨仓依赖。独立 Web 与嵌入助手使用同一渲染器。
- 历史图表与已有表格/回答一样，是当前用户有权访问会话中的历史输出快照，不宣称为最新数据，也不在刷新页面时自动执行业务查询。卡片显示原获取时间、返回范围提示、单位与可展开数据。引用详情继续走现有当前用户重新查询、鉴权和摘要核对；查看历史图表不等于引用详情已再次核验。
- 后续对话换图重新执行当前用户已批准查询并生成新的图表，不直接复用历史来源；若数据发生变化，新图可以与旧图不同。首期不支持附件/用户粘贴数据、任意手写数据或仅返回一个标量的对象直接成图。
- 当前处于开发阶段，不提供旧图表兼容：删除旧折线图协议、独立折线包装组件及样式，只接受通用 ECharts 图表契约；移除 Runner 根据业务形状 `data.points` 自动创建 “Quality trend” 的旧分支，不迁移或回填旧数据。

## 用户验证

Codex 未运行任何 pnpm，也未绕过限制运行测试或编译。新增依赖仅写入 package.json，**需用户安装并生成 lockfile 后再构建/打包**：

```sh
pnpm install
pnpm typecheck
pnpm lint
pnpm test:charts
```

`typecheck` 已包含根 build，必须放在 lint 前：本仓 workspace 包通过 dist 导出类型，新增契约若尚未构建，会导致消费方出现连带的 error typed / no-unsafe-* 错误。安装依赖不会更新这些 dist。正式退出还需用户提供构建结果，并运行 `pnpm test` 验证现有 MCP、运行策略、AG-UI 与历史恢复回归（全量脚本包含新专项）。`test:charts` 包含字段与安全契约、真实官方 ToolNode/Deep Agents + 明确 Mock 模型/MCP、Run 来源隔离、Runner 持久化、AG-UI 去重和历史归属检查，2026-11-01 用户已确认上述专项及全量通过；此结果不替代真实模型和业务验收。

真实双端验收：使用获批只读查询依次请求四种图表，核对每个分类及数值与来源一致；多系列折线/堆叠柱形、缺失值、空结果、分页范围、窄侧栏、主题切换、刷新历史及引用重新鉴权；后续要求换图应执行新查询。真实模型、真实 MCP/原系统权限、浏览器布局均尚未验证，不使用 Mock 结果冒充业务集成成功。

官方参考：[ECharts 按需导入](https://echarts.apache.org/handbook/en/basics/import/)、[ECharts 安全指南](https://echarts.apache.org/handbook/en/best-practices/security/)。


## 真实验收修正（2026-11-01，待用户验证与重新部署）

用户反馈图表已显示但整轮失败。只读核对失败 Run fd8fce5b-40bc-4b44-b82a-64dbc0563ab0：绘图已发布，六次模型调用完成，Checkpoint 最新 step=50，与原默认图步骤上限 50 一致；官方 SDK 在 out_of_steps 时抛 GraphRecursionError。原图 series 为 id、值为 1，不能据此把标识值当数量。

本次默认图步数上限增至 256，为官方 Middleware 的多节点查询/绘图/回答留出收尾空间；原最多 10 次模型、12 次工具调用和 120 秒限制保持。显式 GraphRecursionError 映射为 GRAPH_RECURSION_LIMIT，失败不改成成功，也不重放业务操作。

普通 tools: 图命名空间不再猜测为协作任务，仅官方保留 task 工具的实际调用/成功返回生成协作开始/结束事件；子图草稿不拼入主回答。显示顺序改为正文→图表/审批→来源卡片，保留单一来源抽屉及内联引用的当前身份核验。正文到达或图表可见即自动收起执行过程，错误摘要仍可见且可手动展开，待确认交互仍保持可见。失败/取消时保留已生成图表并明确标注“部分结果”。

新增分类行计数、官方多轮图执行、错误分类/部分图表、协作识别、正文/图表/来源 SSR 排序与折叠策略测试代码。未运行 pnpm 或测试，未重打包/部署；上文已通过与已部署描述对应此前发行包，不覆盖本修正版。

执行图步数、模型/工具调用额度及修正版生效条件见 [智能体执行步骤上限与运行预算说明](智能体执行步骤上限与运行预算说明.md)。

布局排序回归为 Node 下的组件组合测试：浏览器专用 Markdown 叶组件以纯文本替身隔离（锁定依赖导入 CSS 且无 DOM 时不渲染正文），真实 MessageList、ECharts 卡片与来源组件保留。该测试不验证真实 Markdown/CSS/Canvas 交互，浏览器验收仍独立进行；生产 Markdown 处理和安全策略未替换。

当前修正版状态（2026-11-01）：用户确认 lint、test:charts、test 均通过并打包；01:18:25Z 发行包已于北京时间 10:04 部署，容器默认预算 256/12/10/120000 已核对，健康、资源哈希和匿名 401 检查通过。上文修正阶段“待验证/未部署”为历史状态，真实模型和双端页面重验仍待完成。详见同日部署记录的 ADR-068 修正版补充。
