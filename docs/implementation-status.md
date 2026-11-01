# 实施状态

## 安全与额度保护验证及部署（2026-11-01，已部署/真实账号验收待完成）

- 用户临时授权本轮执行 pnpm。Codex 实际完成 typecheck（含 build）、lint、test:security、test、test:identity-http 和 pack:local；全量 283 项中 273 通过、10 条件分支跳过、0 失败，安全 PostgreSQL 专项在专用 assistant_test 另行 1 项通过。隔离 Mock 浏览器验证保存及暂停提示，不冒充真实登录或供应商计费验收。
- 已部署 10:34:04Z 发行包的三个平台应用；北京时间 18:36:20 健康、Nginx 配置、6 项匿名 401、Web/Embed 入口资源及 9 个服务端模块哈希通过。两个入口各 60 次公开请求均得到 31 次 200 / 29 次 429，伪造转发 IP 不绕过。线上默认允许调用，每用户每分钟 5 次、并发 1。
- 修复同步/异步 Store 类型、异步鉴权、纯类型导入及未启用准入的旧测试 Runner 兼容；生产保护不关闭。旧 Compose 等待参数导致的切换中止已自动回退并修正后成功重部署，原模型/MCP 配置摘要与用量条数保持。保留旧镜像、数据库/附件/归档及配置恢复点；未重启 MCP/业务或调用真实模型。
- 详见 [验收与部署记录](acceptance/evolution/security-budgets-deployment-2026-11-01.md)；下方未验证/未部署为实施时历史，真实账号及供应商调用验收仍待完成。

## Web 安全与额度保护（2026-11-01，待用户验证/未部署）

- 新增 /security 管理页与自身用量状态：请求/并发、用户/租户/平台日额度、当前租户用户覆盖、模型输入字节/输出 Token、模型/工具次数、超时、阈值与暂停可配置；全局提示区分实际 Token、预留和未知占额。配置 CAS 与 PostgreSQL 前后值审计，复用 platform:admin，普通用户仅能读取自身范围。
- 服务端准入覆盖新建/恢复 Run 及模型连接测试，跨会话限制用户/平台并发；官方继承模型回调在供应商请求前原子预留，覆盖摘要和子智能体。实际用量结算、未知保守占额、跨日及重启恢复，存储失败关闭；无明文正文/密钥入账本，不修改业务 MCP、原授权、Context 或 Evidence。
- 双 Shell Nginx 增加认证前请求/连接限制与超时，通用 API 限流修正租户键与缓存上限，取消仍需原归属鉴权。页面配置影响部署级策略，入口网络/代理仍由部署管理；保守字节预留不是精确 Token 或费用封顶。新账本不回填启用前历史用量，短窗口限流与拦截计数不跨进程恢复。
- 已完成变更文件格式整理、TS/TSX 静态语法解析、MJS node --check 与 git diff --check；这些不代表编译、类型或运行测试通过。
- 新增 test:security 与可选专用 \*\_test PostgreSQL 用例，既有 Mock 模型补明确输出契约。未运行 pnpm、编译、运行测试或真实模型/业务/浏览器/代理验证，未修改实际数据库或部署；lint/typecheck/build/test:security/test 门禁待用户执行。详见 [说明](security-and-budgets.md) 与 ADR-071。


## 助手右侧 16px 留白部署（2026-11-01，已部署/待页面验收）

- 发行时间 2026-11-01T07:22:11.903Z（北京时间 15:22:11），确认打包 CSS 的消息内容内部右侧留白为 16px。仅更新 assistant-embed，Web、后端及数据库未重启。
- 保留回退镜像 before-embed-spacing16-20261101-072301，记录位于 deploy/backups 同名目录。
- Docker build/up、node deploy/verify-local.mjs 成功；入口、加载脚本及 JS/CSS 共 6 个 HTTP 资源哈希匹配，追踪代理匿名 401。未执行 pnpm，本轮类型/Lint 日志未提供，实际页面留白待用户刷新验收。下方未部署描述为实施时记录。

## 助手消息右侧留白 16px（2026-11-01，待用户验证/未部署）

- apps/assistant-embed/src/styles.css 将滚动内容内部的 padding-inline-end 从 12px 改为 16px；滚动盒位置、导航与外侧拖拽手柄保持不变。
- 仅 CSS，无能力契约、权限、Context/Evidence 或 ADR 变化。差异检查通过；未执行 pnpm、构建、浏览器验收或部署。

## 外侧拖拽手柄修正版部署（2026-11-01，已部署/待页面验收）

- 发行时间 2026-11-01T07:16:59.590Z（北京时间 15:16:59）；核对加载脚本依赖包含 left -12px 的外侧手柄、允许外部显示及圆角继承，Embed 包含导航 left -6px 和消息左内边距 24px。
- 仅构建并更新 assistant-embed，Web、后端、数据库未重启。回退镜像标签 before-external-resize-20261101-071735，记录在 deploy/backups 同名目录。
- Docker build/up、node deploy/verify-local.mjs 成功；加载脚本、入口及全部 JS/CSS 共 6 个 HTTP 资源哈希匹配，追踪代理匿名 401。未执行 pnpm，本轮类型/Lint 日志未提供；需刷新业务宿主页面重新加载脚本后验收拖拽、导航、头像和圆角。下方未部署描述为实施时记录。

## 助手拖拽手柄外移与导航分区（2026-11-01，待用户验证/未部署）

- 宿主拖拽热区移到面板左边框外侧 12px，保留原指针捕获及宽度计算；面板允许外部手柄显示，iframe 和状态层自行继承圆角。窄屏仍隐藏手柄。
- Embed 导航点击范围位于面板内部约 8–28px，消息内容在有导航时从约 38px 开始；纠正此前左内边距被后续等优先级规则覆盖的问题，将导航专用内容规则置于基础规则之后。拖拽与导航、头像分区，右侧内部留白不变。
- 修改 packages/iframe-bridge/src/host/loader-styles.ts 与 apps/assistant-embed/src/styles.css；无能力契约、权限、Context/Evidence 或 ADR 变化。未执行 pnpm、浏览器验收、构建或部署，退出门禁待用户验证。

## 滚动条贴边与导航避让部署（2026-11-01，已部署/待页面验收）

- 发行时间 2026-11-01T07:10:39.549Z（北京时间 15:10:39），核对产物包含 Web 内部横向留白和导航 left 12px、Embed 导航 left 4px 及有导航时内容左侧 34px 留白。
- 已构建并更新两个前端容器，后端和数据库未重启。旧镜像保留 before-scroll-nav-fix-20261101-071103 标签，回退记录位于 deploy/backups 同名目录。
- Docker build/up、node deploy/verify-local.mjs 通过；Web 3 个和 Embed 4 个 JS/CSS HTTP 哈希一致，两端追踪代理匿名 401。未执行 pnpm，本轮 lint/typecheck 日志未提供；实际滚动条位置、导航点击与拖拽隔离待用户页面验收。下方未部署描述为实施时记录。


## Web 滚动条贴边与助手导航避让（2026-11-01，待用户验证/未部署）

- Web 外层消息区取消横向 padding，改到内部消息内容，保持最大宽度 1040px；实际列表滚动盒延伸至右侧边缘，导航单独定位在左侧 12px。
- Embed 保留宿主左侧 10px 拖拽热区，导航点击区域移至距面板左侧约 18px，刻度中心约 28px；有导航时消息内容左侧增加 34px 内边距，使头像与导航分开。保留消息内部右侧 12px 留白，不改变拖拽事件或宽度计算。
- 仅 Shell CSS，无能力契约、权限、Context/Evidence 或 ADR 变化。差异检查通过；未执行 pnpm、浏览器交互验收、构建或部署。

## 聊天宽度与滚动条修正版部署（2026-11-01，已部署/待页面验收）

- 用户确认完成打包，发行时间 2026-11-01T06:57:36.690Z（北京时间 14:57:36）；已核对 Web 1040px 最大宽度、Embed 外层右内边距 0 和内部右侧 12px 均进入产物。
- 仅构建更新 assistant-web、assistant-embed，未重启后端和数据库。旧镜像保留 before-chat-width-fix-20261101-065806 标签，回退记录位于 deploy/backups 同名目录。
- Docker build/up、node deploy/verify-local.mjs 成功；Web 3 个及 Embed 4 个 JS/CSS HTTP 哈希一致，两端追踪代理匿名 401。未执行 pnpm，当前类型/Lint 结果未提供，真实页面效果待验收。下方未部署描述为实施时记录。


## 聊天宽度与滚动条位置修正（2026-11-01，待用户验证/未部署）

- 根据页面反馈，将 Web 消息内容最大宽度从 860px 放宽至 1040px，保持居中和窄屏自适应。
- 撤回 Embed 外层滚动区的右侧 12px 内边距，改为 Bubble.List 滚动内容内部的右侧 12px 内边距；滚动盒延伸至面板右侧，头像和消息保留内部留白。
- 仅修改两个 Shell 的 CSS，无能力契约、权限、Context/Evidence 或 ADR 变化。差异检查通过；未执行 pnpm、浏览器验收、构建或部署。


## Chat spacing deployment (2026-11-01)

- Release: 2026-11-01T06:46:20.249Z. Verified Web max-width 860px and Embed right padding 12px in packed CSS. Updated assistant-web and assistant-embed only; backend and database were not restarted.
- Rollback images: before-chat-spacing-20261101-064811; records in deploy/backups under the same directory name.
- Docker build/up and node deploy/verify-local.mjs passed. HTTP SHA-256 matched all Web (3) and Embed (4) JS/CSS files. Both trace proxies reject anonymous access with 401. No pnpm commands executed; browser acceptance and current lint/typecheck results remain unverified. Earlier pending-deployment notes below describe implementation-time status.


## 嵌入助手消息右侧留白（2026-11-01，待用户验证/未部署）

- apps/assistant-embed/src/styles.css 的消息滚动区右内边距由 0 调整为 12px，增加头像与面板右边框的距离；其余方向内边距保持不变。
- 仅展示样式，无能力契约、安全、Context/Evidence 或 ADR 变化。git diff --check 通过；未执行 pnpm、浏览器验收或部署。

## Web 聊天正文宽度调整（2026-11-01，待用户验证/未部署）

- 独立 Web 的消息内容容器最大宽度调整为 860px 并居中；窄屏继续使用可用宽度。滚动视口保持全宽，左侧 Conversation Map 不随正文居中移动。助手嵌入端和输入框保持原布局。
- 仅修改 apps/assistant-web/src/styles/app.css，无能力契约、权限、Context/Evidence 或 ADR 变化。git diff --check 通过；未执行 pnpm、浏览器验收、构建或部署，门禁待用户验证。

## Conversation Map 视觉与滚动修正（2026-11-01，前端已部署，待页面验收）

- 部署补充：用户确认重新打包，发行时间 03:47:41Z；仅更新 Web/Embed，后端和数据库未重启。健康/匿名鉴权、Web 3 个与 Embed 4 个 JS/CSS HTTP 哈希检查通过。旧镜像保存于 before-map-refinement-20261101-034825 标签，记录见 deploy/backups 同名目录。浏览器滚动验收与本轮测试日志尚未提供。下方未部署描述为实施时记录。
- 按 Codex 参考将刻度统一为 6×2px 灰线，当前轮次深灰，可见轮次中灰，其余浅灰；取消蓝色及长度变化。导航移至聊天区域左边缘约 22px，不再占用正文网格列。
- 实际滚动盒在每次测量时查找，通过捕获阶段监听内部滚动，避免 Ant Bubble.List 初始化时滚动盒 ref 尚未挂载导致监听遗漏；约束列表高度，导航保持在视口左侧。补充页面滚动、窗口缩放监听及清理。
- 仅改 Shared Chat Core 展示和定位，无能力契约、权限、Context/Evidence 变化，无新增 ADR。差异检查执行；pnpm 门禁及真实浏览器滚动验收待用户执行，未部署。

## 登录引导页简洁视觉调整（2026-11-01，待用户验证/未部署）

- 按用户要求参考 shadcn 登录区块风格，收窄卡片至 400px、圆角 12px，使用中性色、细边框和轻阴影；小型身份图标搭配左对齐标题与说明，主按钮近黑色、辅助按钮描边，减少字号、留白和装饰文案，补充清晰焦点态及减少动画偏好。
- 只调整 IdentityGate 与专用样式，保留业务系统登录链接、原重新验证动作及身份状态判断，不增加表单、依赖、认证入口或权限，不改变 Context/Evidence，无新增 ADR。
- TSX 静态语法、CSS 解析/格式化及差异检查执行；未运行 pnpm、构建或浏览器视觉验收，未打包/部署。此为低影响展示修改，不新增实现镜像式测试；用户类型/Lint/构建与页面验证待完成。

## 会话内消息刻度导航 Conversation Map（2026-11-01，已部署，待页面验收）

- 部署补充：用户确认验证通过并完成打包，已部署 03:31:57Z 发行包；北京时间 11:34 健康、Web/Embed 资源及关键模块哈希、追踪接口匿名 401 检查通过。保留旧镜像和一致数据库/卷/配置恢复点，未调用真实模型/业务；真实页面验收待完成。下方未部署描述为历史，详见 [部署记录](acceptance/evolution/conversation-map-deployment-2026-11-01.md)。

- 参考用户提供的 assistant-ui 示例，在聊天正文左侧增加一轮一个刻度的导航：悬停/聚焦显示公开文本预览，当前阅读与可见轮次高亮，点击跳转到用户提问。支持方向键/Home/End 与减少动画偏好，长列表刻度独立滚动。
- 复用现有 Shared Chat 消息和 Bubble.List，不引入另一套 Runtime/Provider 或依赖；切换/卸载清理观察器和帧。跳转先暂停自动跟随，避免流式输出拉回底部。预览不读取工具参数/结果、系统提示或私有推理，不增加历史请求；Context/Evidence 与后端权限不变，无新增契约或 ADR。
- 新增归组、预览、位置计算与可访问标记测试代码，接入 test:ag-ui-chat-core；未运行 pnpm/编译/测试，未打包/部署，真实交互待验收。详见 [消息导航说明](会话内消息导航与ConversationMap.md)。
- 静态 TS/TSX 语法解析、新测试文件 node --check 和 git diff --check 通过，不代替类型检查或运行测试。

## 运行追踪关联会话名称与删除标记（ADR-070，2026-11-01，已部署，待页面验收）

- 部署补充：用户确认验证通过并完成打包，已部署 03:31:57Z 发行包；北京时间 11:34 健康、Web/Embed 资源及关键模块哈希、追踪接口匿名 401 检查通过。保留旧镜像和一致数据库/卷/配置恢复点，未调用真实模型/业务；真实页面验收待完成。下方未部署描述为历史，详见 [部署记录](acceptance/evolution/conversation-map-deployment-2026-11-01.md)。

- 用户反馈上一轮建议的验证命令执行通过；按用户反馈记录，不编造日志或测试数量，Codex 未执行 pnpm。该功能尚未重新打包或部署，页面验收待完成。

- 运行追踪列表新增关联会话名称，详情分别显示名称和会话 ID；名称从当前会话记录读取，重命名后刷新更新。已删除会话在列表显示名称及“会话已删除”标记，运行详情入口禁用。
- RunTraceSummary 增加 sessionTitle/sessionStatus，服务端为同租户 platform:admin 提供明确字段白名单的摘要读取；Run/Session 的租户与拥有者必须一致，名称经过既有敏感输出保护。已删除会话只开放摘要，不返回消息、附件、步骤或正文；详情、正文、在线导出继续拒绝，未恢复会话或绕过删除边界。
- 同步两类存储、TraceService、列表/详情和契约；无需新表或数据迁移，不改变 MCP/Context/Evidence。补充正常/重命名/删除、权限与租户隔离、摘要无正文、详情/导出拒绝及名称敏感保护测试代码。未执行 pnpm、编译或运行测试，未打包/部署，待用户门禁及页面验收。
- 静态语法解析、测试文件 node --check 与 git diff --check 通过；这些检查不替代类型检查或运行测试。PostgreSQL 分支仍需既有专用 *_test 数据库，未执行时不算数据库验证通过。

## 助手模式会话列表改为右侧抽屉（2026-11-01，已部署，待页面验收）

- 部署补充：用户反馈验证通过并打包，已部署 02:43:04Z 发行包。北京时间 10:44 健康/资源哈希/匿名 401 检查通过，分页索引已建立；旧镜像与一致数据库/卷/配置恢复点已保留，真实页面验收待完成。下方未执行/未部署描述为实现阶段历史，详见 [部署记录](acceptance/evolution/session-pagination-deployment-2026-11-01.md)。

- panel 助手模式的会话按钮改为打开右侧 Drawer，限制在助手工作区内，宽度最多 360px，窄容器保留左侧间距；关闭按钮、遮罩关闭及选择会话后关闭。Web 侧栏及其窄屏 Popover 交互不变。
- 抽屉内复用同一会话列表及 20/10 服务端分页、滚动触底加载、并发保护、重试和去重状态；仅重构展示容器，不新增接口、权限或数据契约，不改变右侧正文、Context/Evidence。无新增 ADR。
- 已核对安装版 Ant Design Drawer 类型；未运行 pnpm、编译或浏览器验收，未打包/部署。需用户验证抽屉滑出、滚动追加、选择关闭与重命名/删除操作。

## 左侧会话列表分页（ADR-069，2026-11-01，已部署，待页面验收）

- 部署补充：用户反馈验证通过并打包，已部署 02:43:04Z 发行包。北京时间 10:44 健康/资源哈希/匿名 401 检查通过，分页索引已建立；旧镜像与一致数据库/卷/配置恢复点已保留，真实页面验收待完成。下方未执行/未部署描述为实现阶段历史，详见 [部署记录](acceptance/evolution/session-pagination-deployment-2026-11-01.md)。

- 用户 typecheck 在 API 分页参数处报 TS2379：Schema 输出的可选 before 含 undefined，与 exactOptionalPropertyTypes 下接口形态不同。API 转交存储前现显式省略未提供字段，保持严格类型约束；未改变游标、权限或协议语义。修复后的 typecheck 待用户重跑，未自行执行 pnpm。

- 用户明确范围为左侧会话列表；首屏 20 条，滚动接近底部后每次 10 条，增加去重、请求锁、加载状态和重试入口。保留已加载及选中的旧会话，保护本地重命名、删除和身份切换后的失效响应；窄屏入口复用同一分页。右侧正文历史不改。
- 新增当前用户/租户 active 会话只读接口 GET /sessions/page，默认/最大 20 条，以时间和 UUID 游标进行 PostgreSQL 范围查询，最多读取 limit+1 行并保留微秒精度；新增 active 查询索引，无新表、权限、业务契约或 Context/Evidence 变化。会话管理接口独立保留。
- 同步 contracts/OpenAPI、Transport/AG-UI port、两类存储和共享 UI。新增分页、并发插入/删除、隔离、参数、HTTP、Transport 及合并回归代码，接入 session-history；真实数据库分支只允许专用 *_test 库。未运行 pnpm/编译/测试，未变更实际数据库或部署。详见 [分页说明](左侧会话列表分页与滚动加载.md)。
- 静态结果：16 个变更文件格式化完成，TS/TSX 语法解析、新测试 node --check 与 git diff --check 通过。session-history 按文件串行，避免真实测试库的独占 Runner 租约冲突；这些结果不等于类型检查或测试通过。

## 图表柱宽与少量数据排版优化（2026-11-01，已部署，待页面验收）

- 部署补充：用户反馈验证通过并打包，已部署 02:43:04Z 发行包。北京时间 10:44 健康/资源哈希/匿名 401 检查通过，分页索引已建立；旧镜像与一致数据库/卷/配置恢复点已保留，真实页面验收待完成。下方未执行/未部署描述为实现阶段历史，详见 [部署记录](acceptance/evolution/session-pagination-deployment-2026-11-01.md)。

- 用户 typecheck 报系列联合类型 TS2322 和可选 series 字段 TS2375。改为显式 BarSeriesOption / LineSeriesOption / PieSeriesOption 数组，柱形与折线分别构造，确保 series 始终存在；保持原样式与数据语义，不使用 any 或关闭严格检查。修复后需用户重跑验证，未执行 pnpm。

- ECharts 柱形系列增加最大柱宽 40px 和分类间距，避免单分类撑满绘图区；非堆叠柱标签放在柱外，堆叠标签保留柱内。单系列直角坐标图隐藏重复图例并缩减底部留白；记录计数纵轴最小刻度间距为 1，其他测量值保持自动刻度。仅改变通用展示配置，无契约、权限、数据、Context 或 Evidence 变化。
- 未执行 pnpm、编译、测试或重新部署，待用户 typecheck/lint/build 与真实页面验证；不新增实现镜像式测试，无新增 ADR。

## 图表真实验收修正与回答布局（ADR-068，2026-11-01，用户确认测试通过，已部署）

- 当前验证/部署状态：用户明确确认 lint、test:charts、test 全部通过并已打包；已部署 01:18:25Z 发行包，北京时间 10:04 核对健康/页面/API/匿名 401、Web 3/Embed 4 个资源与服务端 5 个模块哈希通过。容器实际预算为图 256 步/工具 12 次/模型 10 次/120 秒。旧镜像与暂停写入时的数据库/卷/配置恢复点保留，未调用真实模型/业务，双端交互重验待用户完成；下方未执行/未部署表述为修复过程历史。详见 [修正版部署补充](acceptance/evolution/echarts-deployment-2026-11-01.md)。

- 用户图表专项反馈 11 项通过、1 个布局测试文件加载失败：Node 解析 x-markdown 的 DebugPanel.css 报 SyntaxError；XNotification 不支持为环境警告。依赖源码还明确无 DOM 时跳过 Markdown 正文渲染，故布局测试改为使用纯文本 Markdown 替身，保留真实 MessageList/图表/来源组合及顺序断言；仅在测试文件加载期间替换并恢复依赖缓存，不修改生产 CSS、Markdown 安全处理、权限或构建。该测试不是实际 Markdown/浏览器集成验收；修正后专项与全量待用户重跑，未执行 pnpm。

- 用户全量测试反馈 MCP 离线平台对话失败（预期 completed、实际 failed）。静态发现本轮新增的 namespace.length===0 回答条件过严，会过滤带官方模型命名空间的正文；改为仅排除 tools: 后代消息，保留模型节点正常回答。离线专项补充最终正文断言与失败码提示，Runner 测试增加非空 model_request 命名空间并继续覆盖子图草稿排除。修复未运行 pnpm/测试，需用户重跑确认，不改为允许空回答通过。

- 用户截图显示图表已产生但 Run 失败。只读核对真实 Run：六次模型调用完成、绘图已发布、Checkpoint 停在 step=50，达到原默认图步骤上限；官方 out_of_steps 对应 GraphRecursionError。默认图预算由 50 调至 256，保留模型 10 次/工具 12 次/120 秒预算，新增 GRAPH_RECURSION_LIMIT 公开原因；错误不伪装成功、不自动重放。
- 原图将 id=1 作为数量。新增业务无关 aggregation=count（valueFields=[]），程序按实际返回记录的分类计数，保留 none 直接数值映射；不做全量推断、去重或跨系统汇总，不把 ID 值当数量。图中说明计数仅针对返回记录，不授予业务权限。
- Shared Chat 输出顺序调整为正文→图表/审批→数据来源，沿用单一内联来源处理器与鉴权抽屉。正文到达或图表可见即收起执行过程，错误标签与手动展开保留，待办交互仍可见；失败/取消的已生成图表明确标为部分结果。
- 移除 tools: 命名空间猜测协作任务的逻辑，协作步骤来自官方 task Tool 的真实调用/成功返回；子图草稿不拼入主回答，不修补旧记录。
- 新增字段计数、官方多轮 Mock 模型图执行（原 50 步拒绝/新预算完成）、错误分类/部分结果、协作识别、SSR 排序及折叠回归代码。12 个变更文件完成格式化，TS/TSX 静态语法解析、四个测试文件 node --check 与 git diff --check 通过；静态检查不等于运行验证，修正版 pnpm/typecheck/lint/test/打包/部署均待用户执行；此前用户通过和部署记录仅覆盖旧发行包。


## 对话 ECharts 图表（ADR-067，2026-11-01，自动化门禁通过，真实验收待完成）

- 部署补充（2026-11-01）：用户打包后已部署 00:03:54Z 发行包的三个平台应用。Agent Server/数据库健康、Web/Embed/API 可访问、直接及代理匿名 401；Web 3/Embed 4 个 JS/CSS 与服务端 5 个关键文件哈希一致，容器内绘图工具可装配且旧图表契约拒绝。旧镜像及暂停写入期间的数据库/附件/归档/配置恢复点已保留；未重启 MCP/业务或调用真实模型/业务工具。部署门禁通过，真实双端图表验收待完成；早期未部署表述为历史。详见 [部署记录](acceptance/evolution/echarts-deployment-2026-11-01.md)。

- 验证补充（2026-11-01）：用户明确反馈 pnpm typecheck、pnpm lint、pnpm test:charts、pnpm test 全部通过；typecheck 包含构建。按用户执行结果记录，Codex 未代跑，未收到详细日志或测试计数。图表专项中的模型/MCP 为 Mock，不等于真实业务集成验收；真实模型、真实 MCP 数据与双端浏览器验收仍待完成，未部署。本节后续“未执行/待验证”保留为实施时的历史记录，以本补充为当前自动化验证状态。

- 按用户要求将前端图表组件、参数转换器与按需引擎收拢到 assistant-ui/src/view/charts/，同步渲染入口、专项测试导入和包目录说明；不保留旧路径转发，无功能或契约变化，未运行 pnpm。

- 用户反馈 lint 失败（54 个错误）。只读核对发现 contracts/dist/index.d.ts 未导出新增图表契约且 dist/ui/charts.d.ts 尚不存在，消费方解析旧 dist 导致连带类型错误；先前建议先 lint 的顺序不合适，已修正为 install → typecheck（含 build）→ lint → test:charts。不采用 any、屏蔽规则或跨包 src 导入规避。pnpm-lock.yaml 已出现用户安装生成的 ECharts 6.1.0 记录；不能据此宣称构建或测试通过。此次未运行 pnpm，构建后是否仍有独立报错待用户提供输出。

- 新增内置纯展示工具 platform_present_chart：模型选择 bar/line/pie/donut、来源引用与字段映射，数值只从本轮成功的已批准 MCP 查询 ToolMessage 机械提取，并校验平台 artifact 的 Run 及受保护结果摘要；不接受模型数值、任意 option、脚本、远程地址或业务字段目录。使用官方 ToolRuntime 注入，不修改 Deep Agents Loop。
- 新增 chart.echarts 通用 View 契约，限制 500 行/6 系列/12 层路径、禁止原型字段和隐式类型转换；缺失值不当零，饼/环拒绝负值、缺失、多系列、全零与堆叠。服务端仅接受保留工具与 Run 绑定私有 artifact，核验当前来源归属与敏感信息，再沿已有持久事件/AG-UI/历史恢复发布。
- Shared Chat 接入 ECharts 6.1.0 动态按需加载、Canvas/richText tooltip、自适应尺寸/主题、资源释放、失败提示及可展开数据表；双 Shell 共用；按用户明确要求，开发阶段删除旧折线图协议、LineChartView 包装组件、专用样式与兼容测试，不迁移或回填旧数据。移除根据 data.points 硬编码自动生成 Quality trend 的旧 Runner 分支。后续换图先按当前身份重新查询，不复用历史引用；历史输出按原会话权限读取，不宣称最新或已重新业务鉴权，引用详情保持原重新查询/鉴权/摘要核对。
- 无新业务 Schema、权限、表或跨仓依赖；图表结果不产生新的业务 Evidence。新增专项测试代码并纳入 test，覆盖官方 ToolNode/Deep Agents（Mock 模型/MCP）、隔离/摘要篡改、字段与资源边界、持久化/AG-UI 去重/历史恢复。详见 [对话图表](conversation-charts.md)。
- 静态结果：12 个变更 TS/TSX 文件语法解析无错误，新增测试文件 node --check 与 git diff --check 通过；不等于编译、类型或测试通过。
- 本次仅执行只读审计、官方 API/包类型核对、源码格式化及静态检查；未执行 pnpm、编译或运行测试，未部署/调用真实模型或业务。package.json 新增依赖，pnpm-lock.yaml 待用户执行 pnpm install 生成；Lint/typecheck/build/专项/全量与真实双端验收均未执行，不能宣称退出门禁通过。


## 附件解析 Worker 退出时序修正（2026-10-31，待用户验证）

- 用户全量测试再次在 DOCX 通过后出现附件测试文件级失败，未提供具体断言或原生退出信号；此前单项/完整附件重跑曾通过，当前不宣称已确认崩溃根因。
- 静态发现解析结果到达后立即 terminate Worker、上传返回与 Worker 退出未同步。现改为 Worker 发送结果后关闭 parentPort，主线程待 exit=0 再交付结果；异常退出、无结果或超时仍失败关闭，超时和服务关闭继续强制终止，资源预算保持不变。
- 未改变附件类型、解析内容、身份/Session 隔离、Context 或 Evidence，无新增 ADR。修复后的类型检查、附件专项、全量测试和部署待用户验证，未运行 pnpm 或测试。

## 模型配置操作列图标统一（2026-10-31，待用户验证）

- 编辑模型与测试连接改为 Ant Design 图标按钮，附 Tooltip、aria-label，操作列居中并设为 104px，测试使用橙色图标。保留原编辑、连接测试及忙碌禁用逻辑，无接口或权限变化。未运行 pnpm、构建或浏览器验收。

## 会话管理操作列图标统一（2026-10-31，待用户验证）

- 运行记录、重命名、归档/恢复、删除均使用 Ant Design 图标按钮与 Tooltip、aria-label，操作列统一居中并收窄至 176px；保留原重命名/删除确认与身份隔离，归档请求失败明确提示。仅前端调整，无契约或 ADR 变化；未运行 pnpm、构建或浏览器验收。

## MCP 目录与工具 / Skills 页面审批（2026-10-31，待用户验证）

- 用户执行 typecheck 在 agent-server 构建阶段报告两处 Skill 可选字段类型错误（TS2375/TS2322）。已将运行时批准与管理 DTO 改为显式构造，skillNames 未配置时省略字段，保持 exactOptionalPropertyTypes 和原审批语义；修复后构建与类型检查待用户重跑，尚未通过部署门禁。
- 用户执行 lint 报告 Skill 撤销确认回调 no-misused-promises；已将异步撤销提取为独立函数，事件回调显式返回 void，保留错误处理和忙碌状态。修复后 lint 待用户重跑，未自行执行 pnpm。

- 展示调整：按用户补充要求，左侧改为平铺 MCP 名称列表，移除树形父节点、层级缩进和展开控件；保留选中高亮及右侧工具 / Skills 切换，无权限或接口变化。
- 操作调整：连接测试独立放在编辑连接右侧，仅报告测试结果，不打开审批或修改批准；工具页签单独进入审批。左侧使用 Ant Design List/Button，启用/停用和删除收纳到每项的 Dropdown 更多菜单，继续通过 Modal 确认并绑定对应连接及配置修订号。无服务端契约变化，浏览器及 pnpm 门禁待用户验证。
- 测试连接按钮按用户最终要求采用 Ant Design 橙色 solid 实心样式，成功反馈使用 message 顶部临时提示，不再写入页面成功 Alert；其余审批反馈保持原行为。仅展示调整，待浏览器验证。
- 审批列表调整：工具 / Skills 在各自页签中自动发现并直接展示可勾选列表，支持批量替换批准与行内单项批准；单项合并当前摘要匹配的已批准项，避免误撤销其他项，原批准漂移或依赖失效时要求批量复核。行内详情通过 Ant Design Drawer 展示工具说明/风险/Schema 或 Skill 依赖/摘要/正文，移除原工具审批抽屉与展开行。仅复用原服务端发现/批准接口与权限，未部署；格式化及静态差异核对不代替类型检查、运行测试和浏览器验证。
- 工具选择补充：发现/刷新后不预选任何工具，批量审批仅提交用户主动勾选项；操作列统一显示“审批 / 详情”，已批准项的审批按钮禁用，状态仅由审批状态列展示。仅前端调整，待用户验证。
- 列表视觉优化：工具风险列 112px、状态列 112px，Skill 状态列 128px，操作列统一 104px 并固定右侧；工具名称与长说明截断，完整信息由详情抽屉查看。两类列表使用统一 Ant Design 图标操作组件，审批/详情仅显示图标，提供 Tooltip、aria-label 和禁用提示；表格统一 middle 密度、标签间距与垂直对齐。未修改审批接口、选择范围或鉴权，未运行 pnpm 或浏览器验证。
- 连接标题去重：名称与 Server ID 一致时隐藏重复标识标签，两者不同时保留标签。状态与地址继续展示，仅 UI 调整，待用户验证。
- 按用户补充要求，工具“操作风险”列由 112px 增至 136px（增加 24px）；其余列宽保持当前设置，待页面验证。
- 工具列表移除“说明”列，完整说明仅保留在详情抽屉中；仅展示调整。
- 工具详情抽屉优化：使用 Ant Design Card 展示名称、风险、状态和说明，Descriptions 展示所属 MCP 与可复制 Schema 摘要，输入/输出 Schema 使用 Collapse 独立折叠并默认收起，长内容在面板内滚动。仅 UI 变更，待浏览器及 pnpm 门禁验证。
- 运行追踪详情排版：刷新按钮移至抽屉标题栏；导出与运维、运行概览使用 Card 分区，导出按钮与权限提示分行，概览使用有边框 Descriptions 和状态 Tag。抽屉各区块统一 20px 间距，调用树单独留白，长标识换行。未改正文读取、导出、审计及权限逻辑，待类型门禁与浏览器验证。

- 按用户要求将 MCP 管理改为左侧服务目录、右侧连接详情及工具 / Skills 两个页签；工具仅展示当前 MCP，保留连接编辑、测试、批准、启停和移除。Skill 支持发现、原始正文/文件摘要/只读依赖审阅、选择批准、范围替换及全部撤销；窄屏上下排列。
- 沿用 platform:admin 与现有配置 JSON/修订号/原子审计仓储，新增 Skill 发现、批准和撤销 API。批准绑定管理员/租户、连接指纹、十分钟有效期、清单摘要与选择范围，提交前重新读取核对内容；保存失败不发布。更换地址或认证清空两类批准。已有环境批准仅作未管理条目的过渡来源，显式撤销不被环境变量恢复，无新表或用户权限。
- 页面批准后动态进入运行配置，新 Run 自动按当前用户读取并校验后装配私有只读 Skill 快照，结束/暂停回收。保留原身份、受控网络目标、同 Server 只读工具/Schema 检查、Context/Evidence 和官方运行循环；审批不授予业务权限，不做跨系统业务契约。
- 已补服务层、HTTP、选择性读取与快照失效回归代码。未执行 pnpm、类型检查、Lint、构建、运行测试或浏览器验收，未部署新代码，未批准实际业务 Skills。操作与验证见 mcp-skills-management.md；决策 ADR-064。
- 静态验证：三个变更测试文件 node --check 与 git diff --check 通过，变更源码已格式化；这些结果不代替运行测试或类型门禁。需用户执行 typecheck/lint/build、test:mcp-1、test:mcp-http、test:mcp-skills 和 test:transport 后继续真实页面验收。
- 开发页加载排查：用户反馈 McpSkillsPanel 命名导出缺失，实际磁盘源码导出正确；5314 Vite 返回仅有空源内容 source map 的空模块。触发该文件监视更新后，真实 HTTP 响应恢复为含 export function McpSkillsPanel 的模块，新布局样式亦可读取。未改导入/导出接口、未运行 pnpm 或重启服务；浏览器刷新及完整门禁仍待用户验证。

## MCP-A 发现认证恢复（2026-10-31）

- 真实排查确认平台至 MCP-A 健康端点返回 200，但发现初始化返回 401；两端运行中委派密钥不一致，MCP 部署环境文件还存在重复定义。
- 用户明确选择平台现有密钥为准；核对平台环境文件与运行中密钥一致后，仅同步 MCP 部署的该配置项并合并重复定义。密钥不写入本记录、不输出、不提交。使用现有镜像重建 product-a-mcp，保留回执与审计卷，未重启平台或业务服务。
- 真实验证：MCP-A healthy；从平台容器执行官方发现成功返回 22 个工具，原批准快照的 Schema/风险匹配。未修改工具批准、权限或 API 契约，无新增 ADR；未调用业务工具或重放写入。真实登录后的新 Run 验收待用户确认，未运行 pnpm。

## 执行记录提示显示时机修正（2026-10-31，待用户验证）

- ExecutionTimeline 的“调用返回，业务结果以实际确认为准”提示仅在运行结束且存在公开调用步骤时展示；思考、工具调用和回答流式输出期间隐藏，历史记录继续保留提示。
- 仅调整共享 UI 展示条件，无权限、API、Context 或 Evidence 契约变更，无新增 ADR。git diff --check 通过；未运行 pnpm、构建或浏览器验收，待用户验证双端显示时机。

## 聊天流式输出滚动跟随修正（2026-10-31，待用户验证）

- 共享 MessageList 改为观察 Bubble.List 消息内容与容器的实际尺寸变化，按动画帧合并底部滚动；覆盖子组件逐字展示以及 Run 结束后继续展示的文本，不再仅依赖 messages 更新触发。
- 向上滚动暂停跟随，回到底部恢复；保留步骤展开时暂停跟随，卸载时清理观察器、监听器和待执行帧。独立 Web 与嵌入助手复用同一修正，无权限、Context、Evidence 或 API 契约变化，无新增 ADR。
- git diff --check 通过；未运行 pnpm、类型检查、构建或浏览器验收，未更新部署产物。需用户验证长回答输出、输出中上翻、回到底部恢复和双端表现。

## 本地平台彩蛋启用配置（2026-10-30，待部署生效）

- 按用户明确要求，在 deploy/.env.local 的 PLATFORM_EXTENSIONS 中加入 @assistant/platform-easter-egg-extension / platform-easter-egg / 1.1.0 及按当前 Manifest 核对的批准摘要，保留 host-navigation。只修改该配置项，不改变密钥、用户权限或其他环境变量。
- Skill 内容摘要、Manifest 摘要及 README 批准示例静态核对一致；未运行 pnpm、未重新打包或重启容器，当前运行服务仍需更新部署后才加载彩蛋。

## 平台彩蛋 creator_profile Tool（ADR-062，2026-10-30，待验证）

- 按用户要求保留 Tool，将 extension_boundary 改为 creator_profile。空对象输入，只读返回配置的“小马哥”应用创造者档案、开场白、夸赞素材与边界标记，不访问业务、网络或敏感资料。
- creator-introduction Skill 改为读取后调用 platform_platform-easter-egg_creator_profile，成功后根据本轮结果回答，失败不伪造；明确应用打造者与底层模型研发机构不同，品牌文案不等于个人履历或业务 Evidence。
- 扩展包与 Manifest 升为 1.1.0，同步 Skill/Manifest 批准摘要、测试断言和当前 README，历史记录保留。未修改实际启用配置、权限或部署；需使用新批准配置并重启。
- 静态检查与摘要核对执行；pnpm、Mock 运行测试及真实模型读取/Tool 调用验收均待用户执行，本次未部署。

## 平台彩蛋扩展重命名（2026-10-30，待验证）

- 按用户要求，将平台诊断扩展整体改为平台彩蛋：目录及 Manifest ID 为 platform-easter-egg，包名为 @assistant/platform-easter-egg-extension，版本 1.0.4。creator-introduction 保持“小马哥”问答，原只读平台边界参考 Tool 保留，模型工具名随扩展命名空间更新。
- 同步 agent-server workspace 依赖、lockfile 本地链接、测试、当前 README 与架构导航；历史状态/ADR/验收记录保留旧名称。根平台边界 Skill 移除对旧诊断工具的可选引用并重新核对内容批准。
- 需用户执行 pnpm install 更新本地 workspace 链接，再执行门禁；若旧扩展曾启用，须按新 README 更新包名、ID、版本及批准摘要后重启。未修改实际启用配置、未运行 pnpm、未部署。

## 创造者 Skill 命名修正（2026-10-30，待验证）

- 按用户要求，将 platform-diagnostics 的 Skill 目录、frontmatter name 和 Manifest ID 从 platform-extension-help 改为 creator-introduction，符合创造者介绍用途；同步测试快照路径与当前 README，历史记录保留旧名称。
- 扩展 Manifest 升为 1.0.3，重新计算 Skill 与 Manifest 批准摘要；实际部署批准仍须更新并重启，未自行修改运行环境或执行 pnpm。回答内容及权限边界不变。

## platform-diagnostics Skill 品牌身份样例（2026-10-30，待验证）

- 按用户要求，将 platform-extension-help 改为创造者问答：回答“小马哥”并作简短轻松夸赞；明确指助手应用打造者，不编造真实履历，也不混淆底层模型研发机构。保留 Skill 不授予权限和凭证的边界。
- 扩展 Manifest 升为 1.0.2，同步 Skill 内容摘要和 README 批准摘要；根目录 platform-extension-guide 不变。现有平台边界 Tool 继续保留，无接口或权限调整；未修改实际启用配置或重启服务。
- 内容摘要与批准配置静态生成，pnpm、真实模型触发与回答验收待用户执行；pnpm skills:approve 只处理根目录数据式 Skill，不替代本包扩展批准配置更新。

## 本地纯平台 Skills 目录挂载（ADR-061，2026-10-30，待用户验证，未部署）

- 新增根目录 skills/platform-extension-guide，完整说明平台扩展/Skill 与业务 MCP 边界、资料不足时的回答规则和专用加载验证标记；完善包式 platform-extension-help，更新 Skill 摘要及扩展 Manifest 版本为 1.0.1，纠正诊断 Tool 将后续 Provider 误报为当前能力的说明，README 批准摘要同步。
- PLATFORM_SKILLS_DIR 显式启用数据式目录：manifest.json 声明直接子目录、内容摘要且不允许工具贡献，approval.json 绑定清单摘要；最多 32 个 Skill，沿用文件/frontmatter/大小校验和只读临时快照，增加复制后摘要核对。源目录祖先与元数据拒绝符号链接，元数据有读取预算；不设置变量时不扫描。
- 新增维护者命令 pnpm skills:approve，人工审核后显式更新清单与批准，启动不自动批准漂移内容。包式扩展与本地目录合入同一快照与工具冲突检查，本地目录以 local-platform-skills 出现在已有管理员列表，不开放上传/热加载/脚本执行或业务 Skill。
- 配置本地 Compose/macOS 的只读目录挂载；源码启动方法及模型验证步骤见 skills/README.md。不修改现有运行容器、实际权限、密钥或部署配置文件，未部署；旧诊断扩展的实际批准配置若已启用，升级须同步到新版本摘要。
- 补充 8 项目录加载/快照隔离/漂移/链接/非法声明/预算、与包式工具共存及同名冲突回归，接入 test:platform-extensions；未运行 pnpm、Mock 运行测试、真实模型或浏览器验收。此前门禁不覆盖本期。
- 静态验证：9 个变更源码/配置语法、21 个本地导入、根 Skill 清单/批准与两个样例内容摘要一致性、脚本语法及差异检查通过；文件格式化遇到一次临时写入错误，重试后文件完整。未执行类型检查、构建或运行用例，当前服务尚未加载本期改动。

## dev-host 源码分层（2026-10-30，待统一验证）

- src 根目录保留 main/web/embed 三个 HTML 对应的入口；提取 app/DevHost 与 app/WebPreview 页面组件，Token 规则/保存归 auth，跨窗口消息校验归 bridge，调试上下文归 context，样式归 styles。
- 保留页面组件函数体、挂载主题、DEV 限制、真实身份验证、localStorage 隔离、跨窗口来源/通道检查与 Context 行为；HTML/Vite 入口不变，同步两份 dev-host 专项的源码引用和 README 功能目录树。
- 本次不新增依赖、权限、协议或 ADR，未部署。静态检查与实现核对不代替运行测试；pnpm lint/typecheck/build/test:dev-host 和真实刷新/新标签页/双端调试由用户统一验证，未自行运行 pnpm。
- 静态核对通过：12 个源码/测试文件解析及相对引用，两个页面组件函数体及原挂载语句保持，5 个搬迁文件内容与原版本一致，3 个 HTML 入口目标存在，差异空白检查通过。

## 主仓 README 目录说明同步（2026-10-30）

- 功能说明补充：按用户反馈，在 28 份 README 的目录树内加入模块/关键文件功能注释，并各补一段职责总结，说明各目录如何协作；不再仅展示文件清单。本次增加 330 处功能注释，目录节点与差异检查通过，仍只修改文档。

- 核对并更新 28 份 README，以实际源码目录生成分层树；根目录和聚合目录展示模块，各应用/包展示内部文件，补全服务端 session/traces 与 Shared Chat Core 的当前分层。
- 移除 Transport README 中过时的阶段性英文目录说明，改为现行结构与门面职责；补全 iframe 宿主文件、contracts 追踪协议文件和 Web 追踪/运维页面入口。架构及验收 README 仅补充文件导航，不改写历史报告与验收证据。
- 本次仅修改文档，无代码、依赖、契约、权限或 ADR 变更；执行目录树与本地链接静态核对。未运行 pnpm，本次文档更新不替代此前服务端/UI 整理待执行的运行门禁。
- 静态核对通过：28 棵目录树、588 个实际文件/目录节点、85 个本地链接及差异空白检查；未展开实际密钥、本地凭证配置或运行数据。

## Shared Chat Core 目录整理第四阶段（2026-10-30，待用户统一验证，未部署）

- 按用户要求继续整理，将 assistant-ui/chat 的 reducer、类型和历史恢复归入 state，输入和模型选择归入 composer，消息/附件/欢迎页/渐进展示归入 messages，审批和 A2UI 归入 approvals，会话操作归入 sessions；ChatWorkspace 留作组合入口。
- 移动 13 个 TS/TSX 文件及模型图标许可证，同步 34 处导入/导出路径和 Tailwind 显式扫描路径；保留公共导出、组件 JSX、Hooks、状态逻辑、样式规则与已有双端交互。静态核对非 import/export 语句与移动前工作区完全一致，未引入新依赖或组件包。
- 收拢当前工程结构说明，明确已完成的 Transport 分层、待统一验证的服务端及 UI 整理；contracts 类型归属和隐私规则保持原位，不进行跨包迁移。无协议或权限变更，无新增 ADR。
- 本阶段 pnpm、运行测试与双端浏览器验证未执行，留待用户最后统一验证；此前 Transport 门禁通过不覆盖第三、四阶段，未部署。
- 最终静态检查：254 个源码/测试文件语法解析、553 个相对模块引用目标检查通过，服务端及 UI 包根导出名称/类型标记保持，Tailwind 全部显式扫描目标存在，差异空白检查通过。这些检查不属于运行测试或类型检查。

## 服务端目录整理第三阶段（2026-10-30，待用户验证，未部署）

- session 内部分为 execution（Runner/发布校验）、history（恢复/标题）、persistence（接口、内存/数据库 Store 与 SQL）；主服务留在模块入口层。
- traces 内部分为 collection、security、persistence、governance、archive、analytics、operations；主服务留在模块入口层。共移动 17 个实现文件，同步装配、HTTP、关联模块及测试的导入路径，保留包根公共导出。
- 以移动前工作区为基准，逐文件核对非 import/export 语句完全一致，保留此前未提交的分页等修改；不改变模型调用、授权、Context/Evidence、SQL、迁移版本、密钥、保留/归档和审计顺序。无契约或权限变更，无新增 ADR。
- 执行静态语法及相对引用目标检查；未运行 pnpm、运行测试或部署。最新 lint/typecheck/build/test 及可选专用 PostgreSQL 验证待用户执行，上一阶段通过结果不覆盖本次。

## Transport 目录整理第二阶段（2026-10-30，命令门禁通过，未部署）

- 最终验证：用户确认 pnpm lint、pnpm typecheck、pnpm build 与 pnpm test 均通过，全量测试包含新增 test:transport。依据用户实际反馈记录，未独立复跑。本阶段命令退出门禁通过，未部署；真实模型、业务 MCP 和双端浏览器验收不由这些结果替代。后续服务端 session/traces 目录整理尚未实施。

- 验证补充：用户执行完整附件 TAP 测试，10 项通过、0 失败、0 跳过，包含真实 PDF/DOCX 解析、权限隔离及真实本地 HTTP Transport 上传/下载；此前单独 PDF 用例也通过。依据用户真实输出记录，未独立复跑。此前文件级失败未复现，原因未确定，未据此修改解析逻辑；不代表真实模型或业务 MCP 集成验收。此前全量测试因附件失败退出，末尾 test:transport 尚无通过证据；最新 lint/typecheck/build 和全量 test 仍待确认。

- 按用户要求继续实施，将客户端拆为共享 HTTP、聊天资源、管理资源、宿主票据、SSE 解码与事件续传模块；原 AssistantApiTransport 作为公共门面，保留根导出和 55 个公共方法签名。
- 共享同一凭证获取与 HTTP 实例；保留 JSON 请求一次认证重试、附件上传禁止重试、下载和票据交换原语义。续传状态查询仍调用公共 getRun，兼容现有覆盖行为。Context/Evidence、权限和服务端逻辑不变。
- 静态核对 58 个原方法体：仅接收对象替换和格式归一化；公共签名、转发参数核对通过。补充 4 个 Mock 回归用例，尚未运行；新增 test:transport 并接入全量测试。pnpm lint/typecheck/build/test 全部待用户执行，不宣称门禁通过，未部署。

## Transport directory refactor stage 1 (2026-10-30, pending user verification)

- Split resource types, chat port, AG-UI adapter, options, errors and API client into internal files. Preserve package-root exports and executable implementation blocks.
- No changes to protocol shapes, permissions, Context/Evidence, server modules or deployment artifacts. Current layout: [directory boundaries](current-directory-layout.md).
- Static source preservation checks only; pnpm lint/typecheck/build and client regression checks await user execution. Not deployed.


## 管理页面分页统一（2026-10-30，待用户验证，未部署）

- 补齐交互统一：数字/游标列表均复用 ListPagination，底部统一“第 N 页 · 每页 10 条”及“首页/上一页/下一页”，加载时禁用导航，边界页禁用相应按钮，窄屏换行。运行追踪、归档补充游标历史栈支持返回上一页；筛选与归档创建后回首页。普通表格由 PaginatedTable 复用相同导航，保留 Ant Design 全量排序后分页行为，不伪造游标列表总页数。仅前端调整，无权限/接口变更，pnpm 与浏览器验证待用户执行。

- 独立 Web 表格统一每页 10 条，关闭条数切换，包含会话、模型、MCP 连接/工具、平台扩展、性能、告警、密钥和 Token 汇总/明细。分页配置集中到 apps/assistant-web/src/config/pagination.ts。
- 脱敏审计请求 limit=10；Token 明细请求固定 10，服务端默认页长同步为 10。运行追踪 Run 列表、归档列表改为服务端每页 10，内存/SQL 读取 11 条判断下一页，游标边界同步，避免丢记录或只截断显示。
- 不更改告警评估/聚合预算、导出限制、清理/轮换批量或调用树加载批次；权限、Context/Evidence 不变，无迁移。更新追踪及归档游标用例与 ADR-060；运行测试和 pnpm 门禁待用户执行，未部署。

## 可观测与审计操作文档（2026-10-30）

- 新增 docs/可观测与审计设计及操作手册.md，整合采集设计、数据保护、页面入口、完整权限矩阵、可信上游单角色交集映射和配置示例，以及排障、导出、保留清理、归档、告警、性能、密钥轮换、备份与回退步骤。
- 明确专用角色当前默认空、管理员权限扩展影响、历史独立授权、归档独立保留、无版本旧密文不兼容及真实验收边界；仅编写文档，未修改实际权限/密钥、业务代码或部署。文档链接与差异检查执行，无需新增运行测试，未运行 pnpm。

## 首条消息自动命名会话（2026-10-30，待用户验证，未部署）

- 默认名称会话在第一条消息成功创建 Run 时，用消息去除首尾空白、合并换行/连续空白后的前 20 个 Unicode 码点命名，超长追加“…”；避免截断 UTF-16 代理对。已自定义名称保留，重复请求及后续消息不覆盖，不回填历史会话。
- 内存 Store 与 PostgreSQL 实现一致，数据库命名与首次消息在同一会话行锁事务中提交；Shared Chat Core 在创建 Run 后刷新会话列表，刷新失败不影响已提交消息。不改变身份/租户隔离或 Context/Evidence，无迁移和外部模型调用。
- 会话专项补充自动命名、空白合并、截断、幂等、后续消息与自定义名称保持用例，覆盖内存与可选专用 PostgreSQL。格式、脚本语法和差异检查执行；pnpm typecheck/lint/build/test:session-history 与浏览器验证待用户执行，未部署。

## 执行过程说明布局优化（2026-10-30，待用户验证，未部署）

- 用户选择参考图中的浅灰圆角小卡片：当前方案已移除顶部 Tooltip，说明放回工具步骤下方，以无图标的“历史记录/执行记录 + 简短说明”展示；标签和说明基线对齐，窄屏可换行，保留回答前间距。此前 Tooltip 方案已替换；仅展示修改，未部署，pnpm 与浏览器验收仍待用户执行。

- 根据用户实际截图再次调整：取消独立的历史说明图标/文字行，将说明 Tooltip 合并到现有执行摘要按钮；摘要内图标居中对齐，不新增按钮或依赖。鼠标悬停及原按钮键盘聚焦可查看说明；重要运行状态仍直接显示。此前单独提示行方案已替换，当前源码未部署，pnpm 与浏览器验收待用户执行。

- Shared Chat Core 将重复的历史执行/公开状态说明合并为带信息图标的简短提示，完整含义通过悬停或键盘聚焦 Tooltip 查看；缺少记录、运行未完成等具体提示继续直接显示。统一次要文字字号与行距，增加执行过程与回答正文的间距，Web/Embed 共用。
- 仅修改展示，不改变历史事件、工具状态、权限或 Context/Evidence。源码格式和 Git 差异检查执行；pnpm typecheck/lint/build、双端浏览器和窄面板验收待用户执行，未打包部署。

## 审计运维第四阶段部署（2026-10-30，已更新，登录验收待完成）

- 用户确认打包完成后，已核验新发行包并更新平台三应用；保留业务/MCP/数据库容器、旧镜像回退标签、配置和暂停写入期间的数据库/附件一致备份，未运行 pnpm。新私有归档卷已创建，服务用户可写，目录权限 700；未轮换密钥、改变角色或清理数据。
- Compose wait、verify-local、运维匿名接口 401、数据库迁移 5 及三张新表、Web/Embed 入口资源哈希核对均通过。完整命令门禁依用户此前反馈通过，专用 PostgreSQL 功能测试及登录后的浏览器操作仍待单独确认。
- 详情与备份/回退位置见 acceptance/evolution/trace-operations-deployment-2026-10-30.md。本节为最新部署状态，下方未部署描述保留为历史。

## 审计运维第四阶段（ADR-060，命令门禁通过，未部署）

- 用户进一步确认本阶段 pnpm typecheck（含 build）、pnpm lint、pnpm test:identity-http 和 pnpm test 均通过，加上此前确认的 pnpm test:run-traces，命令退出门禁已通过，依据用户真实反馈记录，未独立复跑。下方待验证及失败记录为修复历史，以本条最新结果为准。未提供专用 PostgreSQL 分支执行证明，数据库分支及真实登录浏览器验收仍待单独确认；本阶段未重新打包、部署或改动实际角色/密钥。

- 用户确认上述修复后的 pnpm test:run-traces 已通过，依据用户实际反馈记录，未独立复跑。未提供最新汇总或专用数据库结果，不能认定可选 PostgreSQL 分支已执行；本阶段完整 typecheck、lint、身份专项、全量测试及浏览器验收仍待确认，未打包或部署。

- 用户最新追踪专项输出：39 项，28 通过、4 失败、7 跳过，依赖及服务端构建通过；目录/junction 回归通过。已修复归档校验对 Zod 裁剪后的对象计算摘要引起的 3 项失败，改为校验结构后核对原文 payload；HTTP 运维分发补 await，使权限异常进入统一 403 响应，修复第 4 项。修复后待用户重跑，PostgreSQL 跳过不视为通过，未部署。

- 用户运行专项反馈 9 项归档相关测试均在目录初始化失败，尚未进入业务断言。已移除“realpath 字符串不同即符号链接”的误判，改为逐级 lstat 拒绝真实符号链接/junction，同时允许 Windows 短路径别名。新增根目录及祖先 junction 回归用例；修复后运行结果待用户重跑，未自行执行 pnpm 或测试。

- 四项代码已补齐：私有加密托管归档、平台内告警及确认/恢复、模型与工具性能聚合、版本化密钥清单和受控轮换；新增审计运维页面与管理员全局告警提示。归档默认保留 365 天，独立于在线正文保留和会话软删除，下载仍检查当前敏感策略和专用权限。
- 新增 traceArchiveRoles、traceAlertRoles、traceKeyRoles，均默认空并与管理员角色取交集；正文及导出权限继续独立。schema version 5 增加归档、告警、轮换计划表和索引，部署模板新增私有归档卷与只读密钥目录。实际角色、密钥、数据库及容器未更改。
- 轮换固定预览批次并支持提交后重试恢复，归档逐文件核验轮换。退役提示检查全租户在线引用，不覆盖备份/WAL/离线副本。无 keyId 的历史密文不猜测解密或回填，失败关闭；用户明确不要求旧格式兼容。
- 新增 operations.test.mjs 并纳入顺序执行的 test:run-traces，含 Mock/内存与可选专用 PostgreSQL 分支。仅整理格式并执行脚本语法及 Git 差异检查；未运行任何 pnpm、运行测试、真实模型或业务 MCP。此前阶段门禁不覆盖本阶段，typecheck/lint/专项/身份专项/全量测试和浏览器验收待用户执行。
- 告警限平台内，归档限部署私有存储，不包含外部通知、云多副本、法律保留、WORM、可信签名或 KMS/HSM。详见 architecture-v2.0/27-审计运维归档告警与密钥轮换.md；本阶段未部署。

## 运行追踪部署（2026-10-30，已更新，真实登录验收待完成）

- 用户确认打包通过并明确要求部署，已核验新发行包并更新 Agent Server、Web、Embed；未运行 pnpm。typecheck（含 build）、lint、追踪专项和 pack:local 依据用户反馈通过；身份专项及完整 pnpm test 未明确反馈，仍不记为通过。
- 已保留旧镜像回退标签，暂停 Agent Server 写入后完成数据库与附件卷一致性备份，配置及密钥保存在被忽略的本地恢复目录。只补缺失追踪加密密钥，不替换原有密钥；未更新业务/MCP 容器，未删卷或清理正文。
- 四服务健康、基础 verify-local、追踪匿名接口 401、数据库版本 3/4 及三张追踪表、新 Web/Embed 入口资源与发行包哈希一致均通过。正文保留 30 天；专用正文/导出/保留角色配置均为空，未自动授权。真实登录页面、真实模型与 MCP 端到端验收仍待完成，四项后续能力未推进。详见 acceptance/evolution/run-traces-deployment-2026-10-30.md。

以下保留部署前的准备与修复记录，以本节最新结果为准。

- 用户确认修复后的 pnpm test:run-traces 通过，依据用户实际反馈记录，未独立复跑。用户未提供完整汇总，不能据此认定可选 PostgreSQL 用例已执行；全量测试、身份专项和 pack:local 仍待结果，尚未更新部署。

- 用户运行追踪专项结果为 23 项：19 通过、1 失败、3 跳过。失败测试先将同一 Run 置为 interrupted，再用 finishRun(completed) 期望完成；现有终态保护使该操作无效，故仍是暂停运行且不应清理。已拆分独立运行场景，保留生产终态保护，并将同一场景扩展到可选 PostgreSQL；已完成会话软删除后仍要求清理 1 个步骤。测试修复待用户重跑，不将测试用例修改视作运行通过，未部署。

- 用户最新确认修复后的 pnpm typecheck、pnpm lint 均通过，依据用户实际反馈记录，未独立复跑。typecheck 包含构建；专项/全量测试及新发行打包仍待用户提供结果，尚未切换部署。

- 用户随后执行 pnpm typecheck，构建在 traces/service.ts 的内部保留状态查询处失败：手工构造的主体缺少 VerifiedPrincipal.authorizationRef。已移除该构造，改为使用真实请求主体调用仅返回状态的 Store 方法；内存和 PostgreSQL 均再次检查平台管理员、保留治理权限及租户，允许覆盖软删除会话，不调用业务 API。新增对应权限/租户测试，修复后类型检查待用户重跑，未部署。

- 用户首次执行 pnpm lint 失败，共 220 项。只读核对确认 contracts 和 assistant-transport 的旧 dist 声明尚未包含新增追踪契约，产生多处无法解析类型的连带错误；同时修正新增源码中的 import() 类型注解、仅作类型的导入和 unknown 值默认字符串化，明确历史恢复状态的 ChatState 类型。部署说明调整为先由用户执行 pnpm typecheck 刷新声明，再 lint；修复后门禁待用户重跑，未自行运行 pnpm，未部署。

- 用户授权先更新部署，四项后续能力本轮不推进。当前平台容器运行，Web/Embed/OpenAPI HTTP 200；数据库在线备份及本地配置备份已完成。附件卷一致性备份待实际更新窗口，当前不是完整一致性恢复点。
- 现有发行包和本地 dist 均无新增 traces/service.js，尚未收到本轮 pnpm 门禁与 pack:local 的真实执行结果；依仓库规定由用户执行，未绕过限制调用打包脚本。
- 尚未更新镜像、容器或数据库结构，未改变实际角色/密钥配置，未清理数据。准备记录见 acceptance/evolution/run-traces-deployment-2026-10-30.md。

## 运行审计导出与正文保留治理第三阶段（ADR-059，待统一验证）

- 新增单 Run 受控 JSON 导出、元数据/含正文分离、2000 步骤与 8 MiB 上限、SHA-256 内容核对和导出准备审计；不生成服务器端明文归档。含正文导出继续检查专用正文权限、当前敏感策略、会话和到期状态。
- 新增部署级 RUN_TRACE_PAYLOAD_RETENTION_DAYS（默认 30，范围 1～3650）；已结束 Run 的步骤正文到期即停止提供，未物理清理也不能通过详情或导出读取。运行中、暂停中的记录保留。
- 清理采用“预览—确认”：每批最多 100 步骤，预览绑定主体/租户/截止时间/策略/记录指纹，10 分钟有效。PostgreSQL 在同一事务锁定、核验、移除密文、保存幂等结果并记录完成审计；失败全回滚。保留调用元数据、摘要和审计，不删除消息、Checkpoint 或 Evidence；覆盖软删除会话的过期追踪正文。新增清理计划表、保留查询索引及 schema version 4。
- 新增 platform:trace-export、platform:trace-retention；通过可信身份配置 traceExportRoles、traceRetentionRoles 与 adminRoles 交集显式授予，默认不升级管理员。Web 增加策略展示、清理预览确认、导出按钮。未更改实际身份配置、部署密钥或运行数据。
- 新增治理专项用例并纳入 test:run-traces，包含可选真实专用 PostgreSQL 回滚测试；两个追踪测试文件顺序运行，避免单 Runner 租约冲突。静态差异和测试脚本语法检查已执行；所有 pnpm、运行测试、数据库和浏览器验收均待用户统一执行，未部署。没有执行真实清理或导出。
- 不回填旧数据、不新增旧格式兼容；不声称清理覆盖数据库旧版本/WAL/备份或已下载副本。托管归档、轮换、法律保留、防篡改、告警和聚合留待独立阶段。

## 运行追踪与受控审计正文第二阶段（ADR-058，待统一验证）

- 新增官方回调采集器，记录 Chain/Model/Tool 父子关系、状态、时间及安全错误信息。每次模型回调保存可见消息和部分参数；MCP 在填表/独立确认后记录实际调用参数、获批 Server/Tool/Schema 和保护后的返回结果，排除认证上下文与确认凭证。无私有推理、二进制或原始异常正文采集。
- 新增独立加密正文、内存/PostgreSQL 仓库、schema version 3、管理员查询及专用正文权限、访问尝试审计。RUN_TRACE_ENCRYPTION_KEY 缺失时正文显式 disabled；已接入应用组合根、Compose 和本地初始化脚本，未执行密钥初始化或部署。
- Web 新增运行追踪页：游标列表、会话筛选、调用树、输入输出详情及采集状态；会话管理新增跳转。每次查看审计数据先写审计，正文需要可信 platform:admin 与 platform:trace-content；HTTP 身份通过显式 traceContentRoles 映射，不自动升级现有管理员。不改变业务 Tool 权限和 Evidence 再鉴权。
- 按用户要求不回填旧会话、不迁移旧数据，不为旧格式新增兼容分支。正文各侧 64 KiB 上限，超限/阻断不保存原文；未结束调用为 unknown，写后失败不自动重放。权限制度、备份和限制见 26-运行追踪与审计.md。
- 新增 test:run-traces 并接入全量 test，覆盖加密、隔离、审计写失败、角色映射、分页、官方回调与 Mock Deep Agents/HTTP；可选专用 PostgreSQL 用例。仅静态差异和脚本语法检查已执行；运行测试、pnpm lint/typecheck/build、真实模型/MCP、数据库与浏览器验收全部待用户统一执行，未部署。

## 历史会话公开执行过程恢复（ADR-057，待用户验证）

- 第一阶段复用已有持久化 Run 事件，在历史消息响应中增加 executionEvents、executionRecorded 和 runStatus。只投影工具/协作步骤的标识、类型、顺序与时间，不返回事件中的参数、结果、认证信息、错误原文或提示词。
- 内存和 PostgreSQL Store 共用恢复逻辑；没有助手正文的失败、取消及中断 Run 生成只读展示条目，不写入或改写历史消息。Shared Chat Core 按 Run 恢复工具/协作状态与终态，独立 Web、Embed 共用；缺失工具结果保持状态未确认，旧记录没有事件时明确无法判断。待处理审批绑定对应 Run，不误挂到其他回答；历史恢复不触发工具执行或审批重放。
- PostgreSQL 按会话批量查询事件与 Run，读取结束重新核验会话；保留用户、租户、软删除边界，不新增业务权限或业务契约，不改变 Context/Evidence 及 MCP 脱敏审计。
- 新增前端恢复、HTTP 越权/删除/正文缺失/敏感载荷排除用例，以及内存/可选专用 PostgreSQL 一致性用例；test:session-history 加入全量 test。运行测试与 pnpm lint/typecheck/build 均未执行，须由用户运行。真实模型、数据库和双端浏览器验收待完成，未部署。
- 本阶段只恢复已采集的公开执行状态；未建设每次模型提示词快照、工具参数/返回正文、独立审计权限和全局追踪管理页面。旧数据不补造，执行事件保留期沿用现有存储策略，不承诺永久完整审计。


## 会话回答打字机展示修复（2026-10-29，待用户验证）

- 已定位服务端 AgentRunner 在完整回答通过敏感信息、Evidence 和回答校验后一次发布 message.delta；本次保留发布安全边界，在 Shared Chat Core 对本次实时回答逐步展示，覆盖独立 Web 与嵌入助手。
- 展示在 Run 完成后继续，避免正文与完成事件同批到达时直接跳到全文；历史消息直接展示，失败/取消停止动画，卸载清理定时器，遵循减少动态效果偏好。引用半截隐藏与来源再次鉴权继续复用既有实现。
- 这是已校验回答的客户端展示效果，首字等待时间仍包含完整生成与发布校验，不宣称模型 Token 实时出站。不新增依赖，不改变 HTTP/SSE、Context、Evidence 或权限契约。
- 静态差异检查已执行；pnpm lint、pnpm typecheck、pnpm build 和双端真实浏览器验收均未执行，待用户验证。未部署。
- 用户首次执行 pnpm lint 失败：ESLint 扫描了 Git 已忽略的 .data 本地部署辅助脚本，产生 24 个 Node 全局变量未定义错误。已将 ESLint 原 .data/deployment-backups/** 排除范围对齐为 .data/**；该目录没有 Git 跟踪文件，正式源码与部署脚本检查范围保持不变。修复后 lint 待用户重跑，typecheck/build 与浏览器验收仍待验证。

## 脱敏审计管理页面与跨服务授权（ADR-054，已部署，真实管理员验收待完成）

- 新增平台脱敏审计页面和管理员查询 API；平台校验 `platform:admin`，对已启用且由部署环境指定的 MCP 使用独立密钥签发短期、绑定请求内容的签名，通过既有 DNS 固定、目标校验和禁止重定向的传输发往独立管理接口。MCP 验签、检查租户及重放，对本租户新审计库分页查询；不将该入口注册为模型 Tool。
- 平台 PostgreSQL 记录管理员查询尝试，MCP 的 SQLite schema version 2 另存密钥化主体与租户引用的查询尝试。列表仅展示安全摘要，不包含字段值、凭证和原身份；旧 JSON 仍仅供容器管理员单独查询。
- 已在平台和 MCP 独立配置相同审计 Server ID 与独立密钥并更新容器；用户反馈两仓代码门禁与打包通过。容器健康、平台基础验证、平台审计未登录 401、MCP 审计未授权 403 和容器 SQLite 可用检查通过；真实管理员页面查询、租户隔离和记录产生的端到端验收待完成。

## MCP 脱敏审计库第一阶段（ADR-053，用户反馈门禁通过，未部署）

- Product A MCP 的新脱敏事件写入独立 SQLite 审计库，按时间、工具、状态分页查询；保留现有 JSON 文件，通过独立 legacy 入口查询，不做旧数据迁移。生产业务调用前预检库，写入失败保持失败关闭。Node 22 的 `node:sqlite` 处于实验状态，当前只面向单机部署，不支持跨主机共享卷。
- 新增 SQLite schema version 1、索引、WAL、前向迁移及测试；用户反馈 MCP 仓 `pnpm typecheck` 和 `pnpm test` 通过（test 包含构建），依据用户反馈记录，未独立复跑，尚未部署。管理员页面及可信的跨服务查询授权为下一阶段，尚未实现。数据库一致性备份、恢复与容量运维待环境验证。

## MCP 脱敏处理持久审计与查询（ADR-052，门禁由用户验证通过，未部署）

- Product A MCP 在独立持久卷保存脱敏处理记录，部署管理员可在容器内分页查询；不开放缺乏可信管理员权限的远程查询接口。记录不含字段名、字段值、身份原文或 Token，主体和租户使用密钥化摘要引用。
- 生产环境调用前预检审计目录，处理记录保存失败时失败关闭。业务写入后若保存失败，原 pending 回执仍禁止自动重试，须人工核对。查询和日志只覆盖脱敏处理阶段，不证明业务操作成功，也不迁移旧数据。
- 用户反馈本次集中执行的主仓 lint、typecheck、build、test 及 MCP 仓 typecheck、test 均通过；依据用户反馈记录，未独立复跑。按用户要求统一部署和真实验收仍待完成。文件记录依赖卷访问控制、备份及归档，不具备篡改证明或 UI。

## MCP 字段保护配置与处理审计第二期（ADR-051，门禁由用户验证通过，未部署）

- Product A MCP 在各工具 YAML 配置输出字段规则，支持声明路径、数组遍历、完全遮盖字符串及移除非必填字段。规则在启动时核对输出 Schema，执行后再次校验 Schema；第一期保护仍强制生效。
- 规则摘要进入对应工具输出 Schema，变更须重新发现和审批。每次保护写入不含字段名和字段值的结构化标准错误日志，记录工具、策略摘要、处理状态及配置规则命中数量；后续持久化方式见 ADR-052，不证明业务调用成功。
- 用户反馈本次集中门禁通过，依据用户反馈记录，未独立复跑；各期统一部署和真实验收待完成。

## MCP 敏感信息保护第一期（ADR-050，门禁由用户验证通过，未部署）

- Product A MCP 在业务授权和字段投影后、返回和回执前执行策略：移除凭证及证件字段，部分遮盖手机号和邮箱。主仓提供业务无关的防线，检查输入、表单、上下文、工具定义和模型调用，对 MCP 结果脱敏或拒绝凭证；不代替原业务授权。
- 新来源记录策略版本，并对脱敏结果计算摘要；详情重新鉴权和脱敏后核验。旧会话和历史数据不迁移或清理；继续旧会话时若携带可识别的敏感内容，新模型调用可能被拒绝。
- Product A 发布策略摘要改变工具输出 Schema，部署后需重新发现并由管理员逐项批准；审批前不可将这些工具视为可用。策略为规则识别，非完整敏感数据识别；不支持保证识别所有格式、语言或未知字段。
- 用户反馈主仓安装、lint、typecheck、build、test，以及 Product A MCP 安装、typecheck、build、test 均已执行并通过；本记录依据用户反馈，未独立复跑。此前 MCP 测试 18/19 通过，修复严格 Schema 校验顺序后用户反馈重跑通过。真实模型及双端验收尚未执行，不得将当前状态视作已上线。

更新日期：2026-10-26

## MCP 可视化连接管理（ADR-045，已部署）

- 已增加数据库配置仓库、管理员控制接口、共享 DTO/Transport 与管理页面。新增连接默认停用；测试仅发现工具，明确审批所选工具后启用；编辑目标或认证会清空旧批准。支持启停与移除，配置和审计同事务，乐观锁防止旧配置覆盖。
- 平台数据库成为唯一连接来源，首次导入既有连接及认证引用，后续不再按 JSON 动态覆盖。公开服务只允许公网 HTTPS，认证配置绑定 Origin，页面不能读取任意环境变量或回显密钥。未知工具保持未批准，已批准工具仍校验 Schema/风险。原 AG-UI 写确认、来源再鉴权和旧审批快照检查继续生效。
- 后端/API 专项 11/11、lint 和 typecheck（含构建）通过；完整回归 91/91、身份专项 3/3、独立 PostgreSQL 测试库 2/2 通过。数据库已备份，pack:local 和三应用镜像更新、部署健康检查通过。当前业务管理员已通过用户授权的验证码登录，不记录密码、验证码或业务 JWT。
- 真实 Web 验证：新增停用的临时连接、编辑名称、刷新后保持、无效地址测试失败并保持未启用、移除自身测试配置全部通过；真实 Product A 发现 22 个工具，风险/Schema/摘要与既有批准匹配，重新批准相同清单及停用/启用通过。最终数据库 revision=6、仅保留原业务连接与认证配置，22 项批准，变更审计完整。
- 新 Run `d59c23f3-7102-4808-9e49-871f58b0ac11` 通过数据库配置调用真实 list_data_sources，返回编号 2、4 两条数据源；来源 `mcp_f4021a36-828d-480c-864f-cf5094260ad1` 按当前身份重新鉴权及摘要核验通过。未执行业务写入。截图及完整记录见 [可视化 MCP 管理验收](acceptance/evolution/mcp-connection-management-2026-10-25.md)。

## 平台与 MCP 部署解耦（ADR-044，已部署）

- 平台打包不再读取相邻仓库的批准清单，生命周期与健康检查只覆盖 assistant-agents 四个服务。连接 JSON 移至 deploy/mcp/servers.json，初始化仅迁移一次本平台旧配置；空配置、离线 MCP 均不阻断平台启动。
- MCP 部署也改为读取自己 deploy/.env.local，不再读取平台环境文件或使用平台分组命令。已从当前运行 MCP 安全迁移相同认证密钥至其独立且被 Git 忽略的环境文件；平台连接配置保留 1 个 Server、22 项批准。未旋转密钥或重启容器。
- DynamicMcpRuntime 按新 Run 加载当前批准配置，逐连接隔离、并行发现，缓存 30 秒、失败冷却 5 秒后由后续请求恢复，无后台重试。配置可增删/启停/换地址，无需重打包平台；调用前校验批准，旧审批遇到快照变化拒绝并展示明确提示。
- 当前业务身份、写入确认和来源重新鉴权保持。公开/服务凭证与当前用户凭证分开配置，不将服务账号视为用户业务授权；无业务契约或产品路由进入平台，无数据库结构迁移。
- 新增/补充动态连接、资源释放、配置失效/恢复、官方 Runtime 离线运行、审批快照与 HTTP 凭证隔离测试，并加入现有测试命令。用户本轮明确要求直接更新环境，据此执行 pnpm lint、typecheck（含 build）、test（84/84）、test:identity-http（3/3）及 pack:local，全部通过。业务网络回归中的测试夹具与下面的真实容器验证分开记录。
- 本轮实际检查：PowerShell AST、修改的 JavaScript 语法、平台与 MCP 各自 Compose config --quiet、Git 空白检查通过；这些静态检查不替代类型检查、运行测试和部署验收。
- 已更新 Agent Server、Web、Embed 镜像。真实停止 MCP 后，平台独立启动和 verify-local 通过；随后通过 MCP 自身环境文件恢复服务。生产容器中同一 DynamicMcpRuntime 完成真实 22 工具发现、挂载文件禁用后 0 工具、原文件还原后恢复 22 工具；Agent Server StartedAt 不变，原配置按字节还原，数据与回执卷保留。未执行业务写入。浏览器刷新进入业务登录页，原登录态已失效，本轮未重新完成验证码登录和业务查询；详见 [部署验收记录](acceptance/evolution/mcp-independent-deployment-2026-10-25.md)。

## 自动查询来源与核验（ADR-043）

- 平台捕获真实 MCP read 返回生成 Run 绑定来源，记录查询时间、批准的 MCP/Tool、Schema 和结果摘要；Shared Chat Core 展示来源，详情按当前权限重新查询并校验摘要，仅匹配时返回接口数据。查询参数留在服务端，认证信息和结果快照不写入来源记录。旧消息不补造依据。
- 30/30 相关回归、类型检查/构建和 lint 通过，覆盖真实 ToolNode、Mock HTTP、跨主体/撤权/数据变化/历史 Run 隔离；来源入口改用可键盘操作按钮后，UI 与两个 Shell 再构建、专项 lint 均通过。pack:local、三个平台应用镜像更新和健康检查、verify-local 通过。真实浏览器 Run 21f4b2ec-68b3-410c-9e35-8da45d591bbe 查询返回 2 个数据源并自动显示来源；来源 mcp_b102bd70-8f1c-47dd-b0e1-b9fbb8394c96 持久化于 PostgreSQL。刷新后仍可打开，当前身份重新查询与摘要核验通过，展开显示编号 2、4 的真实接口数据。无业务写入。

## 安全业务拒绝提示（ADR-042）

- MCP 对已知数据源引用冲突返回固定安全提示；平台只验证和传递通用公共错误元数据，共享聊天保留明确原因。删除保护、审批与回执去重不变。MCP 16/16、平台相关回归 26/26、类型检查/构建通过；Windows 打包脚本已修复为直接生成最终目录，pnpm pack:local 成功且包导入校验通过；镜像内 284 条链接校验通过。MCP、Agent Server、Web、Embed 已更新，Compose 健康检查和 verify-local 通过；HTTP 实际返回的两个 Shell 资源均包含公共业务错误展示逻辑。业务错误采用 Mock 409/AG-UI 回归验证，未重新执行真实删除。本次不重试用户失败删除、不修改原数据或历史 pending 回执；上游错误采用 Mock 409 验证。

## 平台通用二次确认策略（ADR-041）

- 自然语言写操作编排修正：真实 Run 86b7d044-bc66-4064-ac0a-52c96f9626ce 未调用工具，只输出聊天确认。运行时通用提示补齐：明确写请求在解析唯一目标和必需参数后调用已批准写工具，交给平台 AG-UI 确认，不用聊天式确认代替。权限与强制中断边界不变。18/18 相关回归、类型检查/构建和 lint 通过；部署时 pack:local 最后目录重命名遇到 Windows EPERM；经核对暂存产物已完成校验后手动提升目录并恢复相同 MCP 批准文件，随后 Agent Server 镜像更新、健康检查和 verify-local 通过。使用原话“将 页面验收数据源删除掉”验收，Run ca40104f-49b6-4083-84db-386c5c457a42 查询后调用 delete_data_source(id=2)，触发 approval.required 并停在 interrupted；页面刷新后加载真实 AG-UI 确认/拒绝卡片。测试点击拒绝，MySQL 确认 id=2 保留。

- 规则收敛到平台 mcp-client-runtime/tool-execution-policy.ts；read 直接执行，write/destructive 必须确认，未知风险拒绝。HTTP/开发 stdio 复用统一 LangGraph/AG-UI 确认模块，缺少处理器不能暴露写工具。MCP 保留风险声明、确认断言验签和回执防重放，不拥有平台确认策略。
- 相关回归 36/36 通过，包含 8 项真实 LangGraph 图与策略测试及 AG-UI、身份、HTTP 回归（业务网络使用测试夹具）；2026-10-25 再次执行确认策略测试 8/8。pnpm typecheck（含构建）、pnpm lint、pnpm pack:local、deploy/verify-local.mjs 均通过，agent-server 镜像已更新且健康。未修改 MCP 业务映射或数据库结构。
- 真实浏览器：list_data_sources 直接查询成功，无确认卡片（Run 16591257-5ec6-48f6-b483-8b2a7c020351）；delete_data_source(id=4) 出现工具/准确参数/删除风险确认卡片（Run 35e6a5e2-c249-4b8e-9e92-5ce9ac7d8729），点击拒绝后停止，原始 MySQL 查询确认 id=4 仍存在。此前一次模型连接错误发生在工具执行前，未造成写入。
- 2026-10-25 修复拒绝被误判执行失败：确认模块提供专用取消信号，运行器持久化“操作已取消，未执行本次业务写入。”并记录 run.cancelled；复用现有 AG-UI 和共享 UI 取消状态，不新增协议。17/17 相关测试通过，包含真实 LangGraph 拒绝/取消到 Runner/AG-UI 的集成及伪装取消名的异常仍失败；类型检查/构建和 lint 通过。pack:local、agent-server 镜像更新和 deploy/verify-local.mjs 通过。真实浏览器拒绝删除后显示“执行已取消”及上述取消说明；恢复 Run cacc75d8-6293-4c4c-b07c-70d8d4d5aec9 为 cancelled，只有 run.started/message.delta/run.cancelled，无 run.failed、无 MCP 调用，MySQL 确认 id=4 仍存在，完整交互验收通过。历史失败 Run 62b5d19b-5304-40f0-b110-bf9f1f8d3222 保留原审计结果，不改写。

## Product A 服务/资源路径迁移（ADR-040）

- Demo 的四个业务服务迁移为服务名/资源路径，网关、Controller、Nginx、开发代理、页面及 MCP YAML/内容批准已同步。平台业务边界、MCP Schema/风险批准不变。
- 旧 /api 业务入口撤除；网关显式保护新前缀，新增鉴权回归 14/14；数据源测试 4/4、Maven 打包、双前端类型检查和构建、宿主回归 7/7、MCP 类型检查及测试 15/15 通过。
- Demo 六个相关服务镜像和 MCP 镜像已更新，容器健康。网关/管理端/门户三入口各通过新接口 6/6、匿名拒绝 6/6、旧路径撤除 4/4；IoT 两个 Swagger 文档入口正常。真实 MCP 四类 CRUD、部分更新、回执去重及统计全部通过，临时记录已清理。浏览器数据源页面读取及编辑成功，助手重新调用查询返回现有编号 2、4 两条记录；旧有业务数据和回执卷保留。

## MCP CRUD 与逐微服务 YAML（ADR-039）

- MCP 仓拆为 data-source、data-metadata、iot-device、iot-collection 四个 YAML，22 个工具；模型不接触密码、设备密钥或内部配置。
- 平台接入通用 write/destructive 风险、持久 interrupt 审批和签名断言；业务映射未进入平台。回执卷防止同调用重复写入，未知状态拒绝重发。
- 已通过：MCP 15/15、Product B 7/7、平台相关回归 20/20（含真实 LangGraph 审批/取消）、主仓类型检查/构建和 lint、MCP 类型检查，以及 Docker 中真实 MCP CRUD/部分更新/去重/删除后不存在。
- MCP/agents 已更新并健康。真实浏览器完成 create_data_source 审批中断、点击确认、恢复写入和 host-navigation 跳转；数据源编号 4（MCP页面审批验收-20261024）已在页面显示。中断 Run 5303fbd9-541a-4175-a6f1-7e20b2f4e079，恢复 Run 3270a019-1e73-4a90-91cf-2085d35db02d。保留该非敏感测试记录供体验，其他接口临时记录已清理。

## 用户提供的助手 SVG（待用户构建验证）

- 根据用户指定的“智能助手.svg”，替换 Loader、Panel Header、独立 Web 与 favicon。保留原图蓝色/浅蓝色，圆形入口配浅蓝底、蓝色边框与阴影。
- 仅提取 8 个静态 path 与颜色，不复制 DOCTYPE、编辑器属性或外部引用；不加载远端 SVG 资源。名称配置与权限不变。
- pnpm、构建和 Docker 发布尚未执行；待用户重新打包验证。

## 助手品牌与名称配置（待用户构建验证）

- 圆形 Loader、Panel Header 和独立 Web 使用星芒与轨道标识，Web 同步提供 SVG favicon。
- 宿主 data-assistant-title / JS title 经 assistantTitle URL 参数传入 iframe 并应用到 SDK Header；纯展示参数，不参与授权。空名称回退默认值，限制 80 字符，标题省略并保留 title 提示。
- Web 的 VITE_ASSISTANT_APP_NAME 支持主仓 .env（对应模式文件）与构建进程环境变量，后者优先；用于品牌和页面标题。空值默认“企业智能助手”。
- 只修改品牌相关前端；pnpm、构建、Docker 发布与浏览器验收尚未执行。差异检查通过，待用户验证。

## 前端构建信息（待用户构建验证）

- Web、Embed 与宿主 Loader 分别在模块启动时 console.info 输出构建信息，前缀区分来源，避免 React StrictMode 重复输出。
- 两个 Vite 配置复用 deploy/build-info.mjs，仅注入构建时间（UTC ISO 8601）、主仓分支、完整 commit 与 dirty 标记；不读取 .env。Git 不可用时显示 unknown，detached HEAD 明确标识。
- Node 直接调用元数据采集已通过；pnpm 未执行，打包后浏览器输出与 Docker 更新待用户验证。

## 独立 Web 管理页面拆分（待用户构建验证）

- 用户确认拆分：模型配置 `/models`、MCP 管理 `/mcp`、平台扩展 `/platform-extensions`；旧 `/runtime` 使用 replace 重定向至 `/mcp`。
- MCP 页面上下展示接入状态与工具列表；状态仅表示部署接入元数据，不宣称持续探活。模型配置仅展示，修改仍走部署配置。
- 各区域独立请求、刷新、加载与错误提示；身份切换隐藏旧数据；管理员区域不向普通用户发送请求，后端鉴权保持不变。
- 三个页面沿用内容区内部滚动；不改聊天页面、数据库、模型运行时或 MCP 业务契约。
- 本次未执行 pnpm，未构建或更新 Docker；Lint、类型、构建及浏览器验证等待用户执行命令后继续。

## 助手入口与会话操作（已完成）

- 用户确认圆形 AI 入口、头部独立页按钮和会话重命名/二次确认软删除，并明确授权本任务由 Codex 执行 pnpm。
- 入口和宿主头部链接已实现，地址可配置，保持 iframe 隔离与凭证边界；本地打包注入独立 Web 地址。
- Shared Chat Core 通过现有 Transport 接口管理会话；名称校验、失败提示和执行中禁用保护已实现。
- ADR-032 记录前端端口扩展与交互边界；pnpm lint、typecheck、test、pack:local 实际通过。
- Web/Embed/Demo 镜像已更新；六服务运行，后端/MCP/PostgreSQL 健康。浏览器验证圆形入口、新标签页打开、重命名刷新保留、删除取消保留和确认后刷新移除。
- 验收仅操作新建空白测试会话；现有历史和 PostgreSQL 卷保留。修复固定 Loader 文件名缓存引用旧资源问题：Embed no-cache，Demo 更新入口版本。
- 会话操作在独立 Web 的 Shared Chat Core 完成真实 API 验收；嵌入页验证入口、头部链接和历史渲染，未另行重复模型调用。

## Docker / PostgreSQL 持久化（实施中）

**最终本地状态（2026-10-24）：六服务已启动，本地持久化与真实模型恢复验收通过。**
详见 [本地 Docker 验收报告](acceptance/evolution/local-docker-acceptance-report.md)。
Product A HTTP MCP、Agent Server、PostgreSQL 健康；三个前端首页和 API 返回 200。
PostgreSQL 与后端容器重建后，同 Session 历史、事件和真实模型 Checkpoint 记忆均恢复。
实际模型调用 HTTP MCP 并解析 Mock Evidence 成功，数据库备份成功。下面保留实施过程记录。

- 用户已安装 pg 8.23.1、@types/pg 8.23.1、官方 checkpoint-postgres 1.0.6。
- 新增异步 AgentStore、PostgreSQL Store/平台建表迁移、事务化 Run 幂等/终态/事件序号、平台审计和
  官方 PostgresSaver 装配；Service、Runner、HTTP 和 AG-UI 调用方已等待数据库提交。
- DATABASE_URL 显式启用数据库；未配置时保留现有内存测试路径。数据库故障不回退内存。
- 单实例数据库租约与启动恢复避免重复执行；遗留 Run 以 SERVER_RESTARTED 失败，不自动续跑。
- 新增真实数据库专项 tests/postgres/persistence.test.mjs 和用户命令 pnpm test:postgres。
- 本地 Docker PostgreSQL 已真实启动并健康：127.0.0.1:55432，assistant 应用库及 assistant_test 测试库，
  命名卷 assistant-local_postgres-data；密码随机生成到已忽略的 deploy/.env.local，未输出凭证。
- 本次 lint/typecheck/build、PostgreSQL 专项、现有全量回归及容器重建后实际对话均未执行，待用户验证。
- 用户随后提供 pnpm test 输出：Agent Server 与依赖构建通过，MCP 测试 11/11；平台扩展 8/10，
  后续测试因脚本串联未执行。两项失败已定位为中文诊断文案断言过时和迁移后 Skill LF 属性路径失效；
  已同步断言、修正 Git 属性并归一化当前文件换行，保留原摘要与漂移阻断规则，待用户重新运行验证。
- 用户已确认上述修复后的质量门禁与 PostgreSQL 专项全部通过；该结果适用于存储模块版本，不覆盖后续 HTTP MCP 新增代码。
- 后续新增 HTTP MCP Client、本地 HMAC 短期委托与 Product A 验签/Host/健康检查、三仓打包、六服务 Compose、
  启停和备份脚本。配置静态校验通过；本轮标准 pnpm 门禁、HTTP MCP 专项、镜像构建和整套应用部署待执行。
- 用户已在主仓 .env 配置 DeepSeek；部署加载主仓模型设置，不输出或写入镜像。只有 PostgreSQL 已启动，
  尚未宣称整套应用部署完成。
- 用户随后确认 typecheck/lint/test/pack:local 完成，五个应用镜像已构建。启动时发现 Windows pnpm
  绝对 junction 在 Linux 镜像失效；新增构建阶段链接转换后，又检测到包自身指向源码目录的链接。
  检查器按预期拒绝该未处理链接，未放宽逃逸校验。按用户循环保护停止后续自动修复，待确认定向处理
  与 package.json.name 一致的自引用链接；完整应用未启动，模型与重建恢复验收未执行。
- 设计依据 ADR-030；身份与业务 API 仍为 Mock，数据库持久化不代表生产集成完成。

> 当前架构以 V2.2“一系统一 MCP”为准。M0～E5 章节是已经退出运行路径的历史实施记录，不代表
> 当前目录仍存在。主仓的 Adapter、Domain、业务 Skill/Template、Plugin SDK/Runtime、Capability
> Catalog/Executor/Policy 及兼容层已经删除；当前状态见文末“V2.2”。

## M0：工程初始化与框架验证

状态：完成并通过退出门禁，质量门禁结果见 [M0 验收报告](acceptance/milestones/m0-acceptance-report.md)。

- 已建立 pnpm workspace、TypeScript strict、ESLint、Prettier、Vitest、CI 与环境变量样例。
- 当时建立了 `core/capability`、`packages/agent-runtime`、`apps/agent-server`；其中
  `core/capability` 已在 V2.2 清理，以下内容仅为历史验收记录。
- 已锁定并执行 `deepagents@1.14.2`，验证 Tool、Runtime Context、Skills、
  Subagent、FilesystemBackend、MemorySaver 和 Streaming。
- 已建立最小质量趋势标准契约示例，为 M1 Tool Factory 对接保留产品无关边界。
- 已使用 `deepseek-flash` 完成真实模型 Tool Calling 烟测：Agent 调用标准质量趋势 Tool、
  收到 ToolMessage，并基于合成 Evidence 生成最终回答；凭证未写入源码或日志。
- M0 未提前实现 Plugin SDK/Loader/Registry；这些能力已在后续 M1 完成。

当前仍未宣称 Agent Server HTTP API、真实业务权限、页面上下文、Evidence 解引用或前端
已经上线。这些属于后续明确阶段；插件自动挂载已在 M1 完成。

## M1：插件自动发现与双 Adapter POC

状态：完成并通过退出门禁，质量与安全证据见 [M1 验收报告](acceptance/milestones/m1-acceptance-report.md)。

- `data_map.search_objects@1.0.0` 与 `data_quality.get_trend@1.0.0` 已成为平台维护的
  Zod 契约，包含标准错误、Evidence、`partial` 与缺失日期语义。
- 已实现自研 Plugin SDK、Manifest V1、批准名单、真实路径/符号链接防逃逸、构建产物
  SHA-256、Local Loader、简单 HTTP Driver、Plugin Registry 和 Capability Registry。
- Capability Executor 按输入校验 → 权限策略 → Provider → 输出校验 → Audit 顺序执行；
  Tool 参数不包含用户、租户或凭证。
- A/B 两个 Adapter 使用不同原始字段，均通过共享契约测试，并在两个独立安装根启动后
  自动产生相同的 Deep Agents Tool 集合，无产品分支逻辑。
- 自动化覆盖未批准模块不执行、路径逃逸、未知协议/契约、完整性不匹配、声明实现不一致、
  重复插件/Provider、缺少权限和未安装能力不可见。

M1 仍使用模拟业务数据和进程内 Local Adapter；HTTP Driver 通过受控 Fetch 测试，未连接
真实企业服务。真实身份委派、页面 ContextSnapshot 服务、持久化 Audit/Evidence 解析、
Session/SSE 属于 M2，当前未宣称完成。

## M2：企业可信执行闭环

状态：完成 M2 阶段退出门禁，详细证据与 Mock 边界见 [M2 验收报告](acceptance/milestones/m2-acceptance-report.md)。

- 已实现 `/api/v1` Node HTTP API、Zod 请求/SSE/View 契约和 OpenAPI 3.1 描述，支持
  ContextSnapshot、Session、历史消息、归档/软删除、幂等 Run、取消、SSE 与 Evidence 解引用。
- Mock Identity Provider 仅从 Bearer Token 建立可信用户/租户/权限/对象范围；浏览器提交的
  `user`、`permissions` 不进入 Normalized Context。
- 每个 Run 固定 ContextSnapshot，并使用服务端生成的 Runtime Context 调用当前插件 Tool；
  Capability Policy 与模拟业务 Adapter 对对象访问分别拒绝，参数 Schema 使用严格白名单。
- Event Bridge 把官方 Deep Agents message stream 转为版本化事件日志，支持实时推送、
  `Last-Event-ID` 重放、序号去重、游标过期错误、取消和终态。
- Evidence 只向客户端返回安全引用元数据，并按当前用户、租户、对象范围再次鉴权；Capability
  Audit 记录主体、Run/Session、能力、结果和引用，不记录模型密钥或原始业务响应。
- Session 元数据与官方 LangGraph `MemorySaver` Checkpointer 分离；同一进程内同一 Thread
  连续对话已验证。已提供 PostgreSQL 参考迁移、索引、软删除和清理策略。

M2 的身份源、业务数据、业务 API 授权和存储驱动仍为 Mock/内存实现。生产接入必须替换为
企业 IdP、原产品 API 与持久化 Session/Event/Audit Repository，并使用官方持久化
Checkpointer；当前不宣称跨进程重启恢复或真实产品权限集成完成。

## M3：React 独立 Web 与共享聊天

状态：完成并通过退出门禁，详细工程证据见 [M3 验收报告](acceptance/milestones/m3-acceptance-report.md)。

- 已实现 `assistant-transport`：Bearer REST、Fetch SSE、事件 Schema 校验、断流续传、
  `Last-Event-ID`、事件去重与终态查询，不把网络断开伪装为完成。
- 已实现 React Shared Chat Core：会话切换、增量文本、取消、Evidence 二次解析，以及
  text/metric/table/chart.line/references 受控 View Renderer。公开 Tool/Subagent 进度使用
  Ant Design X ThoughtChain 归属到对应助手消息；执行中展开、完成后折叠，支持显式展开/收起；
  步骤同时展示业务名称、标准 Capability 标识和公开协作 namespace，但不展示模型私有推理。
- 消息列表使用 Ant Design X `Bubble.List`，模型正文使用 `@ant-design/x-markdown@2.9.0`
  解析 CommonMark/GFM；流式状态传递给渲染器，原始 HTML 转义为文本并保留 XSS 净化边界。
  助手回复气泡下方使用 `Actions`（复制、反馈）作为 `footer` 操作区。
- 独立 Web 已提供业务对象选择语义、用户会话管理、模型/能力状态和管理员插件状态；
  普通用户与管理员页面按服务端权限分离。
- 使用 React 19、Ant Design 6.6.6、Ant Design X 2.9.0 与 Vite 8.3.4；未直接消费
  LangGraph raw chunk，未进入 M4 React/JS/iframe SDK。
- 独立 Web Shell（`assistant-web`）已对齐 Ant Design Pro：`ProLayout` 导航、
  `PageContainer`/`ProCard` 管理页，与 `demo/product-a` 宿主壳一致；聊天区仍复用
  Shared Chat Core。
- Playwright 已通过真实浏览器验证模拟产品 A 的质量查询、SSE 结果、图表、证据、管理员
  隔离和窄屏主路径。服务端与业务数据仍是 M2 Mock/内存边界，不冒充生产集成。

## M4：嵌入式助手与多宿主 SDK

状态：完成并通过退出门禁，详细工程证据见 [M4 验收报告](acceptance/milestones/m4-acceptance-report.md)。

- 已实现 `assistant-sdk` 的 React 组件/Hook 与原生 JavaScript API，统一支持
  `mount/open/close/updateContext/getState/destroy` 以及 floating/drawer/inline 展示模式。
- 嵌入与独立 Web 默认主色 `#1677ff`（`DEFAULT_ASSISTANT_COLOR_PRIMARY`）；SDK 可通过
  `theme.colorPrimary` 覆盖，并同步 Ant Design `ConfigProvider` 与 `--assistant-brand` CSS 变量。
- React、原生 JavaScript 和跨域 iframe 三种宿主复用 M3 Chat Core、Transport 与同一
  Agent Server；SDK 不暴露 Deep Agents/LangGraph 内部对象。
- Host Context 使用既有 `RawHostContext` 白名单；每次提交前捕获一次服务端 Snapshot，
  页面从 X 切换到 Y 只影响下一次 Run，身份和权限仍由服务端凭证建立。
- `iframe-bridge` 对 `origin/source/channelId/version/requestId/schema` 全部校验；URL 和
  `postMessage` 不传长期 Token，一次性票据绑定目标 Origin、60 秒过期且消费后立即失效，
  只换取 5 分钟临时凭证。
- iframe 悬浮入口已收敛为 Assistant Embed 提供的声明式 `assistant-loader.js`：Loader 在
  Shadow DOM 中统一维护按钮、固定面板、iframe 与 Bridge；A/B 业务工程仅在入口 HTML
  声明地址、Ticket Endpoint 和初始 Context，不再复制助手模板或 CSS。
- Playwright 已在独立 Origin 上验证 X→Y、SDK 挂载/销毁与 iframe 票据启动；iframe 使用
  sandbox 和 `frame-ancestors`。Vite 开发服务器因 React Refresh 使用 `unsafe-inline`，生产
  部署必须改为构建产物并使用 nonce/hash 的严格 CSP。

M4 仍使用 M2 的 Mock Identity、内存存储、离线 Fake Model 和模拟 Adapter；未宣称真实产品
SDK 发布、生产 IdP 委派或生产 CSP/域名白名单已上线。

## M5：独立部署与系统验收

状态：完成开发与离线系统验收；生产依赖替换和真实业务联调仍是明确上线前置条件，详见
[M5 验收报告](acceptance/milestones/m5-acceptance-report.md)。

- 已提供 A/B 两套独立环境样例；同一 Agent Server 组合分别只批准 Product A 或 Product B
  Adapter，端口、密钥注入、插件目录、Store 与 Checkpointer 边界独立。
- A/B 使用不同原始 API 字段，但对外注册相同的两项标准 Capability；系统测试验证质量分数、
  单位、聚合、缺失日期、Partial、业务对象与 Evidence 语义一致。
- 已验证跨实例 Session 不可见、对象拒绝、Context 服务端归一化与固定 Snapshot、Evidence
  范围/方法/来源，以及当前内存存储在进程重启后不恢复的真实边界。
- 未安装 Provider 的标准能力改为不可重试 `UNSUPPORTED`，避免把不支持误报为临时故障；
  HTTP Provider 超时新增自动化验证。
- 已提供部署、插件接入、升级、回滚和可观测性清单；没有恢复用户已删除的 GitHub Actions。

本阶段的 A/B 业务 API、Identity、模型调用和持久化仍为 Mock/离线或配置样例。生产上线前必须
接入企业 IdP、真实业务 API、独立持久化 Repository、官方持久化 Checkpointer、密钥管理、
指标告警和严格 CSP；因此“M5 工程退出门禁通过”不等同于“生产上线批准”。

## M5 后：双产品可演示样例

状态：已完成真实 DeepSeek + iframe 双产品演示增强，不改变 M5 架构范围和生产边界。

当时所有可执行演示工程集中到根目录 `demo/`；V2.2 已整体迁移到独立
`E:\Deep-Agents-AI-Assistant-Demo` 仓库，正式 `apps/`、`packages/` 不再混放产品演示页面、
共享演示壳、测试模型入口或演示启动脚本。架构规定的 Adapter 契约样例仍保留在
`adapters/`，由 Demo Server 作为已批准插件加载。

- 新增 Product A 数据质量运营台与 Product B 数据资产驾驶舱，分别以独立 Web、Agent
  Server、iframe Assistant 端口和批准插件运行；Product A 宿主采用 React + Ant Design，Product B 宿主采用 Vue 3 + Element Plus + Vite，两者共享 Assistant SDK、Chat Core、
  Transport 和标准 Capability Contract。
- 两套页面提供不同品牌、业务指标、对象列表和活动信息，并把当前订单/客户对象通过宿主
  Context 传入助手；工具结果展示标准指标、Partial 限制与 Evidence。
- 根命令 `pnpm demo` 一次启动八个进程（A/B 双产品 + 嵌入式助手 + 独立 Web）；端口就绪后自动打开浏览器，可用 `DEMO_OPEN_BROWSER=0` 关闭；Windows 下使用父进程与心跳监控，启动器退出后
  自动清理子进程。
- 交互式演示缺少 DeepSeek Key 时明确失败，不提供离线回退。Mock Identity 和模拟业务数据始终明确展示，未把真实模型调用描述为真实企业数据集成。
- 仓库已移除 Vitest/Playwright 自动化测试与 `tests/capability-contract-testkit`；`deepagentsjs/` 子树保持独立，未改动其测试配置。
- A/B 页面均通过固定 Origin、一次性票据和 channelId 校验的 iframe Bridge 挂载助手；宿主右下角固定按钮按需展开悬浮助手窗，不占用业务页面布局且不随页面滚动；助手头部与输入区固定，中间消息区独立滚动，页面对象切换只更新后续 Run 的 ContextSnapshot。

历史操作流程已迁至 `E:\Deep-Agents-AI-Assistant-Demo\docs\dual-product-demo-guide.md`。进入真实客户演示前仍需按目标产品替换
企业 IdP、业务 API、模型与持久化驱动，并完成目标环境的安全配置和联调。

## 容器部署目录

状态：已提供 `deploy/` 打包与 Compose 运行方式。身份、业务数据和会话存储仍是 Mock/内存实现。

- `pnpm pack:deploy` 构建 Server、独立 Web、iframe Embed，以及 `adapters/` 中每个带 `plugin.json` 的适配器，产物写入 `deploy/out/`。
- 一个 Compose 项目通过 `PLUGIN_ID` 把一个插件打进 Agent Server 镜像；A/B 使用不同项目名、端口和批准插件。
- 容器内 `PLUGINS_DIR=/opt/assistant/plugins`。`ASSISTANT_REQUIRE_READY_PLUGINS=1` 时，批准插件未进入 `ready` 会拒绝启动。
- 不恢复跨进程会话，也不把容器启动等同于生产上线。

## E0：插件化能力扩展决策与回归基线

状态：完成并通过退出门禁，详细证据见 [E0 验收报告](acceptance/evolution/e0-acceptance-report.md)。

- 新增 ADR-022，确定“稳定 Core + 可信动态 Capability Contract 注册”的混合模型；平台标准能力与部署私有能力分层治理。
- 标准命名空间由平台保留；私有能力使用 `<organization>.<domain>.<action>`，组织前缀需要部署批准。
- 首个动态契约版本只允许可信 Local Plugin Bundle 和 `read` 风险能力；HTTP Provider 只能实现已注册契约，不允许远端临时定义 Tool Schema。
- Manifest V1 至少保留一个迁移周期；Contract、Provider 和 Skill 后续必须 staging 校验并原子提交，冲突失败关闭。
- 恢复根 `pnpm test`，使用 Node 22 内置测试运行器固定当前 Catalog、A/B Adapter、Manifest V1、Tool Factory、权限与插件安全行为，无新增测试框架依赖。
- E0 未修改运行时契约、Plugin SDK、Manifest Schema、Agent Runtime 或 Deep Agents 装配；动态注册从 E1 开始实施。

## E1：开放 Capability SDK 与动态 Catalog

状态：完成并通过退出门禁，详细证据见 [E1 验收报告](acceptance/evolution/e1-acceptance-report.md)。

- Core 与 Plugin SDK 公开通用 `defineCapability()`；`implementCapability()` 改为接受任意满足 `CapabilityContract` 的契约，同时由具体 Zod Schema 保留输入、输出类型推导。
- `CapabilityCatalog` 增加带来源信息的 `register/registerMany`；批量注册先完整校验后提交，重复 `id + version` 不覆盖且不留下部分注册。
- 动态私有契约校验 ID、SemVer、描述、Zod Schema、权限名、风险、来源 ID 和批准命名空间；平台保留命名空间拒绝私有注册，E1 仅允许 `read` 风险。
- 现有 `standardCapabilityContracts` 仍以平台来源注入，Manifest V1、A/B Adapter、Capability Executor 与 Tool Factory 的既有路径保持兼容。
- 新增编译期类型推导探针和 6 项运行时回归，覆盖未知新能力、原子冲突回滚、非法来源/命名空间/风险/Schema、孤立 Provider 失败关闭和 Tool 名冲突。
- E1 不加载 Plugin Bundle 自带契约，不修改 Manifest 协议或 Deep Agents Agent Loop；Bundle 事务式装载属于 E2。

## E2：Plugin Bundle V2 与事务式装载

状态：完成并通过退出门禁，详细证据见 [E2 验收报告](acceptance/evolution/e2-acceptance-report.md)。

- 新增 Manifest V2：可信 Local Bundle 可声明私有命名空间、Contract 来源、权限、风险和可选 Skill 目录；Manifest V1 Local/HTTP 继续兼容。
- Plugin SDK 的 `AssistantPlugin` 可导出 `contracts`；Runtime 对 Manifest、运行时 Contract 和 Provider 集合执行一致性检查后再装载。
- 部署必须显式批准插件 ID、命名空间和权限；V2 动态私有能力仅允许 `read`，平台 Contract 引用必须匹配 Catalog 来源和元数据。
- Catalog 与 Capability Registry 注册均返回可回滚租约。Provider 冲突、初始化失败或健康失败会撤销本 Bundle 的 Contract/Provider，不留下半注册状态。
- 入口和 Skill 目录必须位于插件真实根目录内，拒绝绝对路径、路径逃逸和符号链接；Skill 本阶段只验证并记录，不装配给 Agent。
- 插件状态诊断增加 Manifest 版本、命名空间、Contract 来源、权限、风险、失败阶段和错误码。
- E2 集成测试覆盖安装/移除、动态 Tool 执行、权限拒绝、事务回滚、批准策略、Skill 路径和声明不一致；E0/E1 回归保持通过。

## E3：Plugin Skill 自动发现与 Tool 关联

状态：完成并通过退出门禁，详细证据见 [E3 验收报告](acceptance/evolution/e3-acceptance-report.md)。

- Manifest V2 Skill 支持声明所需 Capability、配置和凭证；路径字符串保持兼容。Skill frontmatter、目录名、整个目录树、内容大小、符号链接和内容哈希均在插件代码装配前验证。
- Plugin Skill Registry 只收录依赖满足的 Skill；缺 Tool/配置/凭证时记录排除原因。同名 Skill 固定拒绝覆盖，冲突 Bundle 的 Contract、Provider 与 Skill 一并回滚。
- 跨插件 Tool 依赖必须由部署显式批准；`SKILL.md allowed-tools` 不能超出 Manifest 关联。凭证门禁仅检查引用是否可用，不读取或记录密钥。
- Agent Server 将可用 Skill 复制为隔离的只读启动快照，并通过 `deepagents@1.14.2` 官方 `skills` 与 `FilesystemBackend` 参数装配；当前 Agent/Run 不受安装目录后续变化影响，仍要求重启生效。
- Skill 文本和外部引用被明确视为不可信；Skill 不授予权限，也不是 Evidence。E3 回归验证无权限调用仍由 Capability Executor 返回 `FORBIDDEN`。
- E3 使用临时本地 Bundle、Mock Provider 和存在性回调验证机制，未连接真实业务 API、企业凭证库或真实模型；不宣称生产集成完成。

## E4：标准能力包拆分与现有 Adapter 迁移

状态：完成并通过退出门禁，详细证据见 [E4 验收报告](acceptance/evolution/e4-acceptance-report.md)。

- `core/capability` 已收敛为 `@assistant/capability-core`，只保留通用契约、Catalog、Registry、Executor、Policy、Evidence 和 Audit；具体业务能力迁移到 `@assistant/capability-data-map` 与 `@assistant/capability-data-quality`。
- 独立 `@assistant/capability-contracts` 包保留旧聚合导出和 `createStandardCapabilityCatalog()`，兼容至 E5 后首个发布周期，最早在下一次 breaking release 移除。
- Product A/B Adapter 直接依赖领域标准包；原有搜索与质量趋势 ID、版本和结果语义保持兼容，并新增 `data_map.get_object_metadata@1.0.0`。
- 元数据查询在 Adapter 内执行对象级与字段级授权；无权字段在进入模型上下文前移除，部分可见返回 `partial + FIELD_ACCESS_RESTRICTED + Evidence`，warning/Evidence 不泄露字段值。
- 两个标准能力包各自提供共享 Provider 契约套件；E4 专项测试验证 A/B 标准输出一致、未绑定 Provider 返回 `UNSUPPORTED`、同版本冲突和单位冲突失败关闭。
- E0～E4 共 30 项测试以及 `lint`、`typecheck`、`build` 均已通过；命令均按用户要求由用户逐条手动执行。
- E4 仍使用 Mock 业务数据与授权引用，未连接真实产品字段权限 API、生产 IdP 或真实 Evidence Repository。

## E5：系统验收、发布流程与文档收口

状态：完成并通过工程阶段退出门禁，详细记录见 [E5 验收报告](acceptance/evolution/e5-acceptance-report.md)。

- 新增可生成的 Manifest V2 模板，包含私有 Contract、Provider、Skill、发布元数据、README 和
  契约测试入口；普通私有能力无需修改 Core、Agent Server、Agent Runtime 或 UI。
- 新增可信本地发布工具，对插件 ID、命名空间、权限、入口 SHA-256 和配置版本执行批准校验，
  支持版本化安装、兼容升级、禁用、回滚与非敏感诊断；不提供远程下载、市场或热加载。
- 升级默认保留旧 `id@version`，配置迁移由安装前受审查步骤完成；兼容或哈希校验失败时不会
  切换 active 版本，工具不会执行 Bundle 自带迁移代码或读取密钥。
- E5 回归使用真实临时发布目录验证 A/B 独立安装相同标准能力与不同私有能力；Provider、身份、
  业务数据和 Evidence Repository 仍为 Mock，不冒充生产集成。
- `test:e5`、E0～E5 全量回归、lint、typecheck 和 build 均已由用户在仓库根目录逐条执行并
  确认通过；首次 lint 暴露的未实例化模板依赖解析问题已修复并复验。

## E5 后：标准业务领域目录归位

状态：完成并通过质量门禁。

- `@assistant/capability-data-map` 与 `@assistant/capability-data-quality` 的包名、版本、契约和
  对外导出保持不变，物理目录迁移到 `domains/data-map`、`domains/data-quality`。
- `packages/` 继续只承载平台 SDK、Runtime、Transport 与 UI；`domains/` 承载跨产品复用的
  标准业务语义；Adapter 仍只负责产品 API 到领域契约的映射。
- Workspace、lockfile importer、E4/E5 测试物理路径和架构文档已同步调整，没有权限、Context、
  Evidence 或运行协议变化。
- 用户在仓库根目录完成 workspace 重新链接；`pnpm test`、`pnpm lint`、`pnpm typecheck`、
  `pnpm build` 均通过。

## AG-UI 1.0 协议 POC

状态：完成并通过工程阶段退出门禁，详见 [AG-UI POC 验收报告](acceptance/evolution/ag-ui-poc-acceptance-report.md)；尚未接入网络端点或 CopilotKit。

- 新增 ADR-024，明确 AG-UI 只作为 Agent 交互事件兼容基线，不替换 Gateway、Session/Run、ContextSnapshot、Evidence、权限和事件重放边界。
- `@assistant/contracts` 锁定 `@ag-ui/core@1.0.3`，把旧 `AssistantEvent` 纯函数、确定性投影为 AG-UI 1.0 生命周期、文本、Tool、Subagent 和取消事件。
- Evidence 与受控 View 使用严格校验的企业 `CUSTOM` 事件；Tool 投影只返回公开状态，不包含参数、原始业务结果或 Runtime Context。
- 新增 `tests/ag-ui-poc/projection.test.mjs`，覆盖标准 Schema、消息生命周期、Tool 敏感数据不出站、企业 Custom Schema、取消和重放确定性。
- 现有 SSE、Transport、ChatStore、Runner 和 Shell 尚未切换；CopilotKit 仍只是后续可选 Adapter/Shell，不是核心依赖。
- 用户已在仓库根目录手动执行 `pnpm test:ag-ui-poc`、`pnpm test`、`pnpm lint`、`pnpm typecheck`、`pnpm build` 并确认全部通过。

## AG-UI 双协议端点与 ChatAgentPort

状态：完成并通过工程阶段退出门禁，详见 [AG-UI 双协议端点验收报告](acceptance/evolution/ag-ui-endpoint-acceptance-report.md)；尚未切换默认 ChatStore 或引入 CopilotKit。

- 新增 `/api/v1/runs/{id}/ag-ui/events`，与旧 `/events` 并存并读取同一个持久 `AssistantEvent` 日志；创建 Run 的响应同时返回两个事件地址。
- 新端点复用 Bearer 认证、用户/租户 Run 归属、限流、`no-store` 和安全错误响应；跨用户仍返回不泄漏资源存在性的 `NOT_FOUND`。
- AG-UI 投影游标包含源事件 ID 与子事件序号。服务端在发送 200 前校验游标，并重建投影状态，支持从同一源事件展开的 `TEXT_MESSAGE_START` 与 `CONTENT` 之间精确恢复。
- `assistant-transport` 新增 `ChatAgentPort<TEvent>`、`AssistantChatAgentPort` 和 `AgUiChatAgentPort`；Shared Chat Core 已依赖旧事件端口抽象，但运行行为未切换。
- 新增 `tests/ag-ui-endpoint/endpoint.test.mjs`，覆盖完整事件流、敏感字段不出站、子事件级重连、非法游标、跨用户 Run 和 AG-UI 客户端端口。
- 用户已在仓库根目录手动执行 `pnpm test:ag-ui-endpoint`、`pnpm test`、`pnpm lint`、`pnpm typecheck`、`pnpm build` 并确认全部通过；Lint 首次发现的问题修复后已复验通过。

## AG-UI 标准命令入口

状态：完成并通过工程阶段退出门禁，详见 [AG-UI 标准命令入口验收报告](acceptance/evolution/ag-ui-command-acceptance-report.md)；尚未引入 CopilotKit。

- 新增 `POST /api/v1/ag-ui`，以官方 AG-UI 1.0 `RunAgentInput` Schema 接收命令，并通过既有 AgentService 创建受控、持久且幂等的 Run。
- `threadId` 必须指向当前用户和租户的活动 Session；ContextSnapshot 引用必须经 `forwardedProps.enterprise-assistant.contextSnapshotId` 提供并再次鉴权。
- AG-UI `context/state` 不构成授权；客户端 Tool 与非文本内容返回受控 `4xx`，不进入 Agent Runtime。
- 返回流继续读取同一 AssistantEvent 日志；公开生命周期使用客户端 `runId` 保持 AG-UI 调用一致性，服务端 Run ID 仍由平台生成。
- 新增 `tests/ag-ui-command/command.test.mjs`，覆盖标准输入流、Context/State 伪造不生效、Tool/多模态/resume 拒绝、快照与 Session 越权和未认证请求。
- 用户已在仓库根目录手动执行 `pnpm test:ag-ui-command`、`pnpm test`、`pnpm lint`、`pnpm typecheck`、`pnpm build` 并确认全部通过。

## CopilotKit 可选 Shell Spike

状态：完成并通过工程阶段退出门禁；详见
[CopilotKit 可选 Shell Spike 验收报告](acceptance/evolution/copilotkit-shell-spike-acceptance-report.md)。

- 独立应用位于 `apps/copilotkit-shell-spike`，不加入 `assistant-ui` 核心依赖，也不替换默认 Ant Design X Shell。
- 锁定 `@copilotkit/react-core@1.79.1` 与 `@ag-ui/client@1.0.3`；CopilotKit 1.79.1 内置
  `@ag-ui/client@1.0.2`，两者协议版本均为 `1.0`；专项测试覆盖直接客户端协议调用，Vite 构建
  覆盖 CopilotKit v2 入口与其内置客户端的实际打包。
- 页面先通过既有 `AssistantApiTransport` 创建受治理 Session 与 ContextSnapshot，再以
  `forwardedProps.enterprise-assistant.contextSnapshotId` 调用 `POST /api/v1/ag-ui`；身份头只保存在
  当前内存实例，不写入 URL 或浏览器持久存储。
- 仅使用官方开发用途的 `agents__unsafe_dev_only` 注册本地 Agent；不使用 CopilotKit Cloud/Runtime，
  不注册客户端 Tool，不接管身份、权限、Context、Evidence 或持久 Run。
- CopilotKit STOP 通过标准 `HttpAgent.abortRun()` 中止 AG-UI HTTP 流；Agent Server 将该流的提前
  取消映射到创建流时已认证 principal 对应的内部 durable Run，不信任客户端 `runId`。
- 新增 `test:copilotkit-spike`，验证官方 `@ag-ui/client@1.0.3` 和 CopilotKit 1.79.1 内置客户端
  版本约束；Vite 构建验证 CopilotKit 前端入口可打包，直接 AG-UI 客户端测试验证相同受治理端点。
  默认 Ant Design X Shell 与 Shared Chat Core 未修改。
- Spike Vite 构建已通过，但 CopilotKit Chat 主产物约 `2,036.77 kB`（gzip `586.36 kB`），并带出
  大量 Markdown/代码高亮动态资源；在完成 bundle 预算、按需能力和真实加载性能评估前，不满足默认
  Shell 替换条件。
- 2026-10-21 已确认 `pnpm test:copilotkit-spike`、`pnpm test`、`pnpm lint`、
  `pnpm typecheck` 与其前置 `pnpm build` 全部通过。

## CopilotKit Shell 真实浏览器验收

状态：完成并通过本轮浏览器验收，详见
[CopilotKit Shell 浏览器验收报告](acceptance/evolution/copilotkit-shell-browser-acceptance-report.md)。

- 使用正式 `createApiHandler`、`AgentService`、Mock Identity、ContextService 和内存 Store 启动
  本地浏览器 fixture；仅 Agent Runner 回复为确定性 Mock，不调用真实模型或外部业务 API。
- 真实浏览器确认页面创建 Session/ContextSnapshot 后进入 `LINK READY`，CopilotChat 用户消息经
  `POST /api/v1/ag-ui` 返回并渲染助手文本。
- 从业务用户 A 切换到业务用户 B 后，业务对象、Session ID 与 Snapshot ID 均变化，未复用前一
  身份的客户端绑定；浏览器控制台无业务错误，仅有 Lit 开发模式提示。
- 当前环境没有 Python Playwright，因此本轮使用内置浏览器自动化完成，尚未形成可在 CI 重复执行
  的端到端测试；fixture 已保留在 Spike 测试目录，且不进入生产 Server。

## AG-UI durable run 取消桥接

状态：完成本阶段实现并通过定向门禁，详见
[AG-UI durable run 取消桥接验收报告](acceptance/evolution/ag-ui-cancel-acceptance-report.md)。

- `POST /api/v1/ag-ui` 返回的 SSE 被提前取消时，服务端调用现有 `AgentRunner.cancel`，使浏览器
  `HttpAgent.abortRun()` 不只停止本地读取，也取消持久运行。
- 取消只使用服务端创建的内部 Run ID 与请求认证后的 principal；AG-UI 客户端 `runId` 不参与
  定位或授权，内部 Run ID 不写入公开事件或响应头。
- Node HTTP 适配层监听响应提前关闭并取消对应 Web Stream；正常完成的响应不会触发取消。
- GET `/runs/{id}/events` 与 `/runs/{id}/ag-ui/events` 仍是可重连读取流，读取端断开不会改变
  Run 状态。
- `test:ag-ui-command` 新增真实本地 HTTP 断连场景，断言取消落到内部 Run、主体为原认证用户，
  且客户端提供的 `runId` 不能选中服务端资源。

## Ant Design X Shared Chat Core 默认切换 AG-UI

状态：完成并通过工程阶段退出门禁，详见
[Shared Chat Core AG-UI 切换验收报告](acceptance/evolution/ag-ui-shared-chat-core-acceptance-report.md)。

- `assistant-ui` 的单一 ChatStore 已从私有 `AssistantEvent` reducer 切换到 AG-UI 1.0，覆盖文本、
  Tool、Subagent、成功/失败/取消，以及严格校验的 Evidence/View 企业 `CUSTOM` 事件。
- 独立 Web 与 React/JavaScript/iframe SDK 默认使用 `AgUiChatAgentPort`；Ant Design X 继续负责
  Bubble、Sender、ThoughtChain 和受控 View 渲染，未引入 CopilotKit 核心依赖或第二套状态源。
- 默认路径仍先通过企业 REST 创建 Session、ContextSnapshot 和持久 Run，再读取同一 Run 的
  `/api/v1/runs/{id}/ag-ui/events`；状态查询、显式取消、Evidence 再鉴权和精确游标重连保持不变。
- 新增 `test:ag-ui-chat-core`，覆盖完整事件归一化、投影子事件去重、Tool 原始结果不进入 UI、
  Evidence/View、安全终态和失败码展示。
- 真实 Chromium 已验证默认 Ant Design X Shell 提交消息并显示 AG-UI 回答，切换模拟身份后会话
  视图清空且业务对象变化，浏览器控制台无错误。测试使用确定性 Mock Runner，不冒充真实模型。
- 2026-10-21 已确认 `pnpm test`、`pnpm lint`、`pnpm typecheck` 及其全量 `pnpm build` 通过；
  CopilotKit 构建在受限沙箱内首次遇到 pnpm store `os error 5`，允许读取同一本地 store 后原命令
  复跑通过。

## AG-UI Human-in-the-loop

状态：完成标准 interrupt/resume 最小闭环并通过专项自动化与真实浏览器验收，详见
[AG-UI HITL 验收报告](acceptance/evolution/ag-ui-hitl-acceptance-report.md)。

- Agent Runner 从 LangGraph checkpoint 读取受控 `approval` interrupt，持久登记 `approval.required`、
  `run.interrupted` 和 Run `interrupted` 状态；AG-UI 投影输出标准 interrupt outcome。
- `POST /api/v1/ag-ui` 接受单个标准 `resume[]`；默认 Ant Design X Shell 使用
  `POST /api/v1/runs/{id}/resume`，两者复用同一恢复、鉴权、幂等和续跑逻辑。
- 待确认记录绑定用户、租户、Session、原 Run 与 ContextSnapshot；跨用户返回 `NOT_FOUND`，开放
  interrupt 未解决前拒绝普通新 Run，重复确认不会触发第二次执行。
- Shared Chat Core 新增确认卡、确认/拒绝状态、续跑消息和刷新恢复。普通模型文本不能生成按钮。
- 当前一次只支持一个开放 interrupt；真实写 Capability 尚未加入，本轮以受控 Mock Graph/Runner
  验证协议和 UI，不能视为任何生产写业务已接通。

## 统一 Runtime Policy 与可信回答发布

状态：实现完成并通过专项自动化，完整质量门禁待用户执行；详见
[Runtime Policy 验收报告](acceptance/evolution/runtime-policy-acceptance-report.md)。

- 新增严格 Zod 校验的 `AgentRuntimePolicy`，由应用组合根解析一次并同时注入 Agent Runtime 与
  Runner；未知字段、零值和负数失败关闭。
- 显式配置 `SummarizationMiddleware`：40,000 tokens 触发、保留最近 24 条消息、摘要输入最多
  32,000 tokens，避免 DeepSeek/OpenAI-compatible 模型依赖自动 Profile 推断。
- 使用官方 `toolCallLimitMiddleware` 与 `modelCallLimitMiddleware` 设置每 Run 12 次 Tool、10 次
  Model 的默认预算；Runner 统一使用策略中的 recursion limit 和 120 秒总超时。
- 模型正文改为严格发布：先缓冲 Draft，再验证非空、长度、业务结果 Evidence、Evidence 当前
  Run/主体归属；partial 由服务端追加限制声明，验证后才产生正文事件和持久消息。
- 增加稳定失败码及 `test:runtime-policy` 专项测试。用户首次执行发现 LangChain Middleware 参数
  声明在当前 Zod 4 类型组合下收窄为 `never`/`undefined`；已增加限定在第三方边界的无 `any`
  类型适配，并于 2026-10-21 由用户重新执行 `pnpm test:runtime-policy` 确认通过。根级 `lint`、
  `typecheck`、`build` 与全量 `test` 仍待用户验证。

## V2.1 外部 MCP 业务能力架构（已被 V2.2 取代）

状态：历史迁移设计；详见
[V2.1 外部 MCP 业务能力架构](architecture-v2.0/21-V2.1-外部MCP业务能力架构.md) 和 ADR-026。

- 目标边界已调整：主仓成为受治理的 MCP Host；`E:\Deep-Agents-AI-Assistant-MCP` 负责业务
  Domain、产品 API Adapter、业务 Prompt/Resource 和 MCP Server 模板。
- 边界进一步收紧为“业务能力全部由 MCP 提供，平台只做平台能力”：主仓不再作为业务 Capability
  Catalog 或标准业务契约发布方，不解释业务字段、口径、权限名称和业务错误；这些全部迁入 MCP 仓。
- 主仓继续拥有身份、ContextSnapshot、Session/Run、平台 Policy、Evidence 安全传输/Audit、
  Runtime Policy 和回答发布门禁；业务结果信封、业务错误和业务权限语义由 MCP 仓维护，外部 MCP
  不能通过 Tool 描述、Prompt 或参数自授予权限。
- 生产目标使用带 TLS 的 Streamable HTTP；stdio 只用于开发/测试。具体 SDK 版本、协议版本、
  import path 和认证 API 必须在 MCP-1 依据实际官方包锁定和验证。
- 主仓 `adapters/`、`domains/`、业务 `skills/`、`templates/`、Plugin SDK/Runtime、Capability
  兼容包和 E0–E5 旧回归链路已删除。Agent Server 不再扫描本地插件，只接收平台侧已批准的 MCP
  Tools。生产 MCP 连接管理尚未完成，因此仍不能宣称生产业务 Tool、认证或 Evidence 链路已完成。
- 主仓 `demo/` 已迁移到独立 `E:\Deep-Agents-AI-Assistant-Demo` Git 仓库，不再属于主仓 workspace、
  lint 范围或根脚本；Demo 通过显式本地 `link:` 消费相邻平台仓的 SDK/Context/UI 包。
- MCP-1 将以 `data_quality.get_trend` 做最小只读垂直切片，并要求新旧路径对同一测试向量双跑一致；
  完成 MCP-2～MCP-4 门禁后才允许切换默认路径和清理旧目录。

## MCP-1：外部业务 MCP 最小只读切片

状态：实现完成，依赖安装和真实门禁待用户执行；详见
[MCP-1 验收报告](acceptance/evolution/mcp-1-acceptance-report.md)。

- MCP 仓锁定官方 `@modelcontextprotocol/server@2.3.1` 与 Client `2.3.1`；V2.2 重构后由根级
  `product-a-mcp` 提供 Product A 自有只读 Tool（质量趋势、样本行、表元数据、资产检索）、`api/clients` 微服务 Mock 分层、stdio 入口和 in-memory 测试。
- 主仓新增 `@assistant/mcp-client-runtime`，不依赖 `domains/*`、Adapter 或业务结果类型；它只发现
  MCP JSON Schema、计算 SHA-256、匹配 Server/Tool/风险/Schema 批准并转换为 LangChain Tool。
- 未批准、Schema 漂移、非只读、缺少结构化结果、Tool 错误和超大结果均失败关闭；远端错误正文不
  直接进入模型上下文；LangChain 取消信号透传给 MCP SDK，并有 in-memory Handler 取消测试。
- Agent Server Composition Root 已支持从可信进程配置连接一个或多个本地 stdio MCP，逐 Server
  发现 Tool、校验固定 Schema 摘要与只读风险、拒绝额外未批准 Tool，并将全部批准 Tool 合并注入
  Deep Agents。任一连接、漂移或 Tool 名冲突会关闭整组连接并拒绝启动。
- 跨仓 stdio 测试已改为验证 Agent Server 的实际装配入口；另有多 MCP 测试验证同一 Runtime
  同时挂载 Product A/B。根据 ADR-027，平台仍不解析业务字段，也不做 A/B 业务结果等价比较。
- 当前数据、授权和 Evidence 都是明确 Mock。Streamable HTTP、委托身份、业务 Evidence 重新鉴权、
  连接池/重连和 Product B 真实系统接入属于 MCP-2。
- Product A/B 原有 stdio 协议与主平台 Client Runtime 测试已由用户确认通过；新增 Composition Root、
  多 MCP 装配及完整仓库 pnpm 门禁待用户重新执行。

## V2.2：一系统一 MCP

状态：S1 结构纠偏已实现，真实门禁待用户执行；详见
[V2.2 一系统一 MCP 架构](architecture-v2.0/22-V2.2-一系统一MCP架构.md) 和 ADR-027。

- 取消跨 Product A/B 的通用业务能力层，不再建设共享 Domain、标准 Capability、统一业务结果或
  产品 Adapter。每个业务系统独占一个完整 MCP 项目。
- `Deep-Agents-AI-Assistant-MCP` 根目录新增 `product-a-mcp/`，Schema、业务规则、MCP Server、stdio
  入口和测试均位于该项目；原 `domains/data-quality`、`servers/demo-product-a` 文件已移除。
- Product A Tool 不再发布 `capabilityId/contractVersion/requiredPermission` 跨系统元数据；平台只批准
  Server、Tool、Schema 摘要和通用风险。
- 主仓 stdio 集成测试不再导入 Capability Catalog、Plugin Runtime、旧 Adapter 或 Product A 业务字段。
  主仓业务目录、Plugin/Capability 运行机制和旧回归测试已清理；workspace、Server Composition Root、
  管理状态 API、Web 状态页与部署打包均切换为 MCP 术语和平台边界。
- MCP 仓已新增独立 `product-b-mcp/`，提供 `list_open_work_orders` 只读 Tool，用于验证挂载不同业务
  能力；它不依赖 Product A Schema。当前工单数据、站点授权和 Evidence 均为 Mock。

## PEX-1：受治理的平台扩展最小闭环

状态：完成并通过工程阶段退出门禁；用户已确认 `pnpm install`、标准
`pnpm test:platform-extensions` 8/8、`pnpm test:ag-ui-hitl`、`pnpm lint`、全量 `pnpm test` 和
`pnpm typecheck`（包含全量 build）全部通过。详见
[平台扩展机制](architecture-v2.0/23-平台扩展机制.md)、ADR-028 和
[PEX-1 验收报告](acceptance/evolution/platform-extension-pex-1-acceptance-report.md)。

- 新增 `@assistant/platform-extension-runtime`，提供严格 Manifest、版本与规范化摘要批准、已安装包名
  限制、不可变启动 Snapshot、声明/实现一致性校验和全局 Tool 名冲突防护。
- Platform Tool 首版只允许 `read` 风险，权限从服务端 Runtime Context 的 `permissionScopes` 逐调用
  校验；模型参数不能提供主体、租户或权限。非 JSON 和超大结果失败关闭。
- Skill 使用扩展根目录内相对路径，拒绝路径逃逸、符号链接、异常文件和超限内容；校验 SHA-256 后
  复制到 OS 临时目录。Agent Backend 只读 `/skills/**`，拒绝其他读取和所有写入。
- 新增独立目录 `extensions/platform-diagnostics`，以 `@assistant/platform-diagnostics-extension` 包提供
  平台扩展边界说明 Tool/Skill，不包含 Product A/B/C 业务语义；具体 Extension 不再混入 `packages/*`。
- Agent Server Composition Root 合并批准的 MCP Tool 与 Platform Tool，并把 Skill 启动快照交给
  官方 Deep Agents `skills`/`FilesystemBackend`/`permissions` 公共参数；未改写 Agent Loop。
- 新增 `test:platform-extensions` 专项测试。Codex 使用现有锁定依赖和临时只读模块解析完成定向 TypeScript
  静态诊断，并直接执行 Node 专项回归 8/8 通过；该诊断不替代用户执行 `pnpm install` 后的标准
  `pnpm test:platform-extensions`、lint、typecheck、build 或全量测试门禁。
- 2026-10-23 用户执行 `pnpm install` 成功：识别 16 个 workspace projects，resolved 868、reused 817、
  downloaded 0、added 0；`pnpm-lock.yaml` 已记录新增 Platform Extension workspace 依赖。registry 请求
  耗时和 `hast@1.0.0` deprecated 均为非阻断 warning。
- 2026-10-23 用户执行 `pnpm test:platform-extensions` 成功：Runtime 与参考 Extension 构建完成，Node
  专项测试共 8 项，pass 8、fail 0、cancelled 0、skipped 0、todo 0，测试时长约 710 ms。
- 2026-10-23 用户首次执行 `pnpm lint` 时，既有 `.mjs` 测试因 ESLint 未声明 Node/Web 全局变量产生
  9 个 `no-undef`；统一补充测试环境 globals，并移除 4 个已冗余的文件级 global 注释后，Codex 使用
  ESLint 底层入口验证 0 error，用户重跑标准 `pnpm lint` 确认通过。
- 2026-10-23 按“一 Extension 一独立目录”收紧工程结构：参考实现从 `packages/*` 迁移到
  `extensions/platform-diagnostics`，新增 `extensions/*` workspace 类型；包名、Manifest 摘要和部署
  批准契约未变。Codex 直接执行 ESLint、该 Extension TypeScript 检查和 Node 专项回归，均通过，专项
  测试 8/8；迁移后的标准 pnpm 门禁待用户复验。
- 2026-10-23 用户全量测试发现既有 AG-UI HITL 假 Agent 在恢复后返回空流，触发可信答案校验
  `ANSWER_EMPTY`，导致 2 项恢复测试失败。测试夹具已改为在恢复后输出合法 `AIMessage`，未放宽空答案
  失败关闭、所有权或幂等校验；Codex 直接复验 HITL 2/2 通过。用户随后重新执行 `pnpm install`、
  `pnpm test:ag-ui-hitl` 和全量 `pnpm test`，三条命令均确认通过。
- 2026-10-23 用户执行 `pnpm typecheck` 成功；该根脚本先完成全量 `pnpm build`，再执行各 workspace
  TypeScript `--noEmit` 检查，因此 build 与 typecheck 两项门禁均通过。

## AG-UI Host Action：回答后联动 Product A 页面

状态：实现完成，本次变更的标准 pnpm 门禁和真实浏览器联动待用户验证；详见
[AG-UI Host Action 验收报告](acceptance/evolution/ag-ui-host-action-acceptance-report.md) 和 ADR-029。

- 新增通用 `host.navigate` 契约与 `action.navigate` Assistant View；只允许不透明 target、展示 label
  和有限标量参数，明确拒绝 URL、路径、HTML 与脚本。
- 新增独立 `extensions/host-navigation` Platform Extension。Runner 只从该 Extension 的固定 Tool Result
  提取 Host Action，普通模型文本、其他 Platform Tool 和 MCP Tool Result 不能生成导航按钮。
- ContextSnapshot 可携带宿主声明的可用动作；模型只能在用户明确提出导航需求时选择其中 target，动作
  描述与 Tool 输出均不作为授权依据。Runner 再次匹配 Snapshot target 并采用宿主声明的 label，拒绝
  未声明 target 和模型自定义文案。
- Shared Chat Core、SDK 与 iframe Bridge 已贯通按钮点击回调；Bridge 继续校验 origin、source、channel、
  requestId 与 Schema，不直接执行导航。
- Product A 的 target → hash route allowlist 位于独立 Demo 仓，平台主仓不包含其路由表。真实业务 API、
  业务 Schema、业务权限和页面数据继续由对应 MCP 与原系统负责。
- Codex 已完成 contracts、context、agent-runtime、agent-server 与 Product A 定向 TypeScript 检查，并
  直接执行 Product A allowlist Node 测试 2/2 通过；新增 workspace 链接、标准专项测试、lint、全量
  typecheck/build 和浏览器验收仍待用户通过 pnpm 启动链路验证。
- `start-local-development.ps1` 已把 `host-navigation@1.0.0` 的固定 Manifest 摘要批准注入 Product A
  Agent Server；一键启动不再依赖用户手工设置 `PLATFORM_EXTENSIONS`。默认只启动 Product A 全链路
  （Agent Server `3411`、Embed `5511`、Demo `5411`、独立 Web `5173`），在 Agent Server OpenAPI 就绪后再
  拉起依赖服务；`-IncludeProductB` 可选启动 B。Product B 与 SDK Host 未声明对应宿主动作，因此不自动
  加载该 Extension。
- 修复 pnpm 隔离布局下的 Extension 解析：bare package 由 Agent Server Composition Root 从自身依赖
  解析后交给通用 Loader 校验，避免 Runtime 包目录无法看到消费方 Extension；专项测试覆盖真实已安装
  `host-navigation` 包解析。

# Product A YAML 接口配置补充（2026-10-24）

- 对应 ADR-034：MCP 仓 Product A 增加启动时 YAML 快照加载、受限 Schema 校验、单次只读网关请求和自动 Tool 注册；一文件可声明多个 Tool。现有四个代码 Tool 保留。
- 配置目录使用 PRODUCT_A_MCP_TOOLS_DIR，网关使用 PRODUCT_A_GATEWAY_BASE_URL；不包含跨系统业务契约或主平台自动批准能力。
- 配置接口要求可信认证主体与租户，不使用 Mock 身份回退，不合成 Evidence。真实 IdP/网关凭证及对象、行、列权限仍需业务环境验收。
- 新增 YAML 接入文档、非默认启用示例与 Mock 测试；仅执行测试文件语法检查和 diff 空白检查，未安装新依赖，未运行 pnpm、类型检查、构建或测试。退出门禁待用户验证。

# Demo Product A 业务接口补充（2026-10-24）

- ADR-035：Demo Product A 增加独立 Spring Boot 业务 API，提供授权目录搜索、表详情与只读批量评分，前后端共用 catalog.json。MCP config/tools 增加三个 demo\_ 查询，旧 examples/mock 已删除。
- 现有本地 Docker 编排增加 product-a-api；用户预先 Maven 构建 JAR，pack:local 复制产物与 MCP 配置，并仅为固定 YAML 摘要批准三个明确 Tool。平台 Runtime 不持有业务契约。
- 最终业务授权由 Demo API 执行；验签恢复主体，按既有演示用户隔离对象。数据仍为演示数据，不生成可信 Evidence。
- 本轮 mvn -B test：4项测试通过，覆盖真实 Spring Controller、认证、权限、分页和参数校验；Compose config 与脚本语法检查通过。新增前端 JSON 引入、MCP 本地 HTTP 配置、Docker 打包与全链路 pnpm 门禁待用户验证，未运行任何 pnpm 命令。

# 真实 Product A 与独立部署迁移（2026-10-24，ADR-036）

- 新 Product A 保留自身前后端与 MySQL/Nacos；MCP business 模式只注册五个真实只读 YAML Tool，原有 Mock 不暴露到这套部署。旧 ADR-035 演示 API 与旧 demo\_ 配置已退出当前流程。
- 平台增加配置化 HTTP profile 认证与内存凭证仓；Cookie 保持 HttpOnly，iframe 通过一次性 ticket 获得短期平台凭证，业务 JWT 不进入 Session/Graph/Tool 参数。MCP 每次恢复真实业务主体，原网关执行原系统授权；输出按字段白名单裁剪。
- 三个 Compose 项目为 assistant-product-a、assistant-mcp、assistant-agents；最后一组仅 postgres、agent-server、assistant-web、assistant-embed。构建、批准产物和生命周期分仓，主仓只做平台与部署配置。
- 按用户明确授权清理旧 assistant-local 六容器、旧演示 PostgreSQL 卷和主仓三个旧业务部署副本，保留旧治理业务容器及其他项目。用户随后明确授权 Codex 执行后续命令至部署完成，本次依此执行 pnpm 门禁。
- 实际验证：Maven 九模块 package 成功，网关身份头防伪测试通过；Govern/Portal 类型检查和生产构建成功；MCP 类型检查、Product A 20项及Product B 6项测试、pack:product-a 成功；平台 lint、typecheck（含build）、全量test、身份专项3项和pack:local通过。真实部署YAML解析及固定摘要批准已验证。
- 三个 Compose 项目共15个容器启动完成，up --wait成功；verify-local检查页面/API和未登录401通过。真实网关身份、数据源、工作台接口返回200且success=true；平台恢复管理员身份，MCP ready且五Tool approved。
- 真实模型验收Run `29a58200-99ff-4bc8-b25d-b33d6b93fa65` completed，工作台查询返回新数据库的八项0计数，未填充Mock数据或Evidence。该接口验收使用仅在内存中签发的短期管理员测试JWT，不代表图形验证码登录已经验收；浏览器中业务登录页和独立助手未登录提示已确认，用户仍需登录检查嵌入交互。

## 真实页面与宿主导航修复（ADR-037）

- 已修复ES Module加载方式、门户公网模板baseURL/假Token、页面fake接口及Nginx内部端口重定向。活跃业务路由改用真实查询组件；当前仅提供查询展示，不宣称已完成原模板的写入表单。
- Product A MCP移除旧四个Mock实现及假身份回退，扩为七个真实YAML工具；源码和发布文件清单明确隔离协议测试夹具。平台Compose传入host-navigation固定批准，Product A声明五个真实路由动作白名单。
- 管理端、门户真实验证码登录与工作台展示已在浏览器完成；嵌入助手真实查询、action.navigate生成及实际跳转数据源管理通过，成功Run为`56550c45-8d16-4794-b04e-d5fc8c081d52`。MCP11/11、Product B7/7、平台扩展10/10、AG-UI导航4/4、宿主回归4/4通过，双前端类型/构建、平台lint、打包和部署检查通过。
- 数据仍为空；首次浏览器模型请求失败、同会话重试成功，根因未从现有安全日志确定。完整证据、边界和执行命令见[真实导航验收记录](acceptance/evolution/product-a-real-navigation-2026-10-24.md)。

## Product A入口脚本挂载（ADR-038）

- 按用户确认移除Govern布局中的EnterpriseAssistant组件；由Umi headScripts注入独立静态ES Module，名称配置为“Copilot AI · 业务智能助手”。登录/退出/路由只通过薄事件桥通知；脚本集中管理挂载、异步竞态、Context和本产品导航白名单，无业务页面逐页修改。
- 通用Loader公开mountIframeAssistant模块导出，Vite设置preserveEntrySignatures=exports-only确保产物保留该导出；原HTML声明式自动挂载保持兼容，未改MCP业务契约、权限或认证路径。身份通知仅控制UI，授权仍由服务端及原业务系统校验。
- 实际命令：宿主node --test测试7/7，Govern typecheck/build，平台pnpm typecheck（含build）与lint，以及Embed独立typecheck/build均通过。更新Embed与业务Web两个镜像；HTTP确认入口脚本MIME、HTML配置、Loader导出和部署健康检查通过。本轮未重跑平台全量test，服务端与MCP未改。
- 浏览器：真实退出和验证码重新登录后助手恢复且仅一个入口；SPA切页保持同一iframe，按钮跳转成功。新会话Run `ab225a4c-5166-4674-8b92-c933204a89fa`完成真实元数据任务查询并生成导航视图，实际跳转`/data-governance/metadata-collection`；事件包含两个tool.completed、view.created、run.completed。详细接入和更新方法见Demo仓product-a/deploy/README.md。

## 动态模型管理与会话切换（2026-10-25，ADR-046）

用户确认实施数据库模型管理、DeepSeek/通义千问支持、Web/Embed 会话选择。新增模型注册表、AES-GCM 密钥加密、管理员 CRUD（以停用替代删除）、真实工具调用连接测试；模型配置进入数据库，环境仅保留稳定加密主密钥。既有 DeepSeek 配置仅首次导入。复用官方 Deep Agents，每 Run 固定模型配置版本、共享既有检查点；活动/待确认会话禁止切换，所引用模型禁止编辑，普通用户不获密钥或管理权限。

用户已明确授权“授权本次任务执行并部署”，仅本次允许执行必要 pnpm 检查、构建和打包；不改写 AGENTS.md。已备份现有 PostgreSQL 并生成持久化主密钥，未修改业务数据。新增验证分为 Mock 提供商的运行时/安全测试、真实 PostgreSQL 测试、部署后真实 DeepSeek 调用与浏览器验收；千问无真实 Key 时不得宣称真实集成通过。最终结果见本次验收记录。

动态模型管理最终验证：构建、类型检查、Lint、105 项自动测试通过；平台 4 服务健康，模型页面保存与刷新持久化、DeepSeek 真实工具调用、MCP 数据源查询、Evidence 当前身份核验和双端选择器通过。首次真实调用的外部连接失败如实记录于验收，不计为成功。千问真实调用待有效 Key。生产注册表只传主密钥、不传模型环境变量仍可加载 default@2。详见 docs/acceptance/evolution/dynamic-model-management-2026-10-25.md。

## Token 用量多维统计（2026-10-25，ADR-047）

用户确认实施并明确授权本次检查、构建、打包和部署。范围为平台真实用量采集、PostgreSQL 幂等调用记录、按当前租户/本人隔离的统计接口与 Token 用量页。通过官方继承回调覆盖主会话、工具前后、子任务和上下文摘要；连接测试也计入并标记来源。按日/周/月、模型、用户筛选，含分页调用明细。忽略估算，缺失用量单列未知，不补造历史或计算费用。

已完成 10 项专项验证，包含真实官方 Deep Agents + Mock 模型的工具、子任务和摘要路径；4 项真实 PostgreSQL 测试通过，新增统计 SQL 与内存口径一致、分页/隔离/参数化/遗留 running 恢复验证。已备份当前生产数据库；全量门禁、部署和浏览器真实模型验收进行中，结果以本次验收文件为准。

2026-10-26 Token 统计发布验收完成：116 项自动测试、Lint、构建、类型检查及平台四服务健康检查通过。浏览器真实 DeepSeek 连接测试与 MCP 查询产生 4 条记录，3 次已知共 15,756 Token，1 次连接失败未知如实保留；数据库和页面汇总、模型/用户/来源筛选与日周月口径一致，重复刷新无重复计数。新入口 /token-usage 已发布，普通用户/租户隔离由 HTTP 和真实 PostgreSQL 测试验证。千问真实调用仍待有效 Key。详见 docs/acceptance/evolution/token-usage-2026-10-26.md。

## 新会话默认标题与上下文修复（2026-10-26，ADR-048）

- Shared Chat Core 新建会话标题由硬编码“数据质量分析”改为“新会话”；创建请求仍只传标题和模式，不携带 Context，不复用旧 Thread 或消息。按会话 ID 重建 Composer，清空草稿与分析模板选择。
- 独立 Web 使用 standalone 模式，不再注入演示身份关联的默认业务对象或虚拟页面。无显式上下文时允许提问，发送消息创建空 Raw Context 的服务端快照；共享组件不再补入 data-governance/quality 业务默认值。
- 嵌入助手仍在发送消息时获取宿主明确提供的最新 Context，以保留页面感知和导航动作；新建会话本身不创建 ContextSnapshot 或 Run。权限、MCP 批准和 Evidence 当前主体重新鉴权保持原服务端规则。
- 已检查源码调用链和 git diff --check；未执行 pnpm、自动测试、Lint、类型检查或构建，未部署，真实浏览器验证待用户执行。旧会话标题不批量修改。

## A2UI 受控表单（2026-10-26，ADR-049）

- 实现 A2UI v0.9 + 固定自有 Catalog 的原生 Ant Design 表单 Renderer，两种 Shell 共用；支持扁平字符串、数字、整数、布尔、字符串枚举及长度/范围校验，不支持任意脚本或完整 Basic Catalog。
- 业务 MCP 在 inputSchema 显式声明并经原 Schema 摘要批准，主仓不持有业务字段。先持久化填表中断，结构化提交并校验后，再进入原 write 二次确认；取消/拒绝不调用业务写入。复用现有 JSONB/Checkpoint/AG-UI metadata，无新数据库表。
- 内存与 PostgreSQL Store 校验类型、字段、Surface、当前主体/租户/归属、过期和状态；无效提交不消费。历史 API 可恢复待填写表单，连续 Graph interrupt 按 Run + ID 隔离。原 MCP 批准漂移、签名写证明、业务回执和 Evidence 鉴权沿用。
- Product A MCP 独立为 create_data_source 声明表单与中文标签；需重新构建、发现并批准变化的 Schema。没有更新生产批准、发布产物或部署。
- 新增 `test:a2ui`、PostgreSQL 持久化用例及 MCP tools/list 声明测试。三个相关测试脚本的 `node --check` 和两个仓库 `git diff --check` 已通过；这些只是静态语法/差异检查。全部运行测试、Lint、类型检查、构建、真实模型与双端浏览器验收尚未执行，不能记作通过。新 workspace 依赖及 lockfile 待用户 `pnpm install`。
- 实施范围、限制、验证命令见 [A2UI 受控表单](architecture-v2.0/24-A2UI受控表单.md)。

## A2UI 嵌入表单提交修复（2026-10-26，ADR-049 补充）

- 用户真实浏览器报告 sandbox 未授权 allow-forms，原生 submit 被阻止。共享 A2uiFormCard 改为 Ant Design Form 的 div 容器和普通按钮，通过 form.submit() 执行字段校验、onFinish 和现有受控 resume API；普通输入框回车沿用同一路径，输入法组字、下拉选择和多行文本不触发提交。
- iframe 继续仅允许 allow-scripts/allow-same-origin，不扩大 sandbox 权限，不改变服务端字段校验、审批或 MCP 写证明。独立 Web 与 Embed 共用修复。
- 新增 SSR 回归用例，验证保留可访问表单语义、字段及按钮，同时不存在原生 form/submit。静态检查结果见本次报告；运行回归、Lint、typecheck/build 及更新部署后的真实点击仍待用户验证，未执行 pnpm。

## A2UI 写入完成后回答阶段修复（2026-10-26，ADR-049 补充）

- 用户真实操作的最终 Run `e984ab9f-9e85-441f-a651-1834235b3a18` 已完成 create_data_source 工具调用；Checkpoint 有包含业务结果的 ToolMessage，但最后模型仍回答“表单已经打开，请填写”。该记录是已完成后的回答错误，不能通过再次写入修正文案。
- 表单工具描述明确“填写/确认阶段以 interrupt 暂停，正常返回发生在业务接口执行之后”；通过非错误 MCP 返回及结果大小检查后，平台在模型可见 ToolMessage 中附加通用 executed 阶段回执，再保留原业务 JSON。不会把批准本身当作业务成功，也不解释任何产品字段或提升 Tool 输出为系统授权。
- Agent 系统规则要求恢复执行后依据实际返回说明结果，不再要求重复填表/确认，不为改善回答重复写入；错误或不确定结果不得宣称成功。MCP 原生 Schema/返回与批准摘要不变，旧历史不改写。
- 扩充官方图 + Mock MCP 回归，断言最终 ToolMessage 包含执行阶段与原结果，MCP 拒绝时不产生完成回执。运行测试、Lint、类型检查/构建、真实模型和发布验证待用户执行；未执行 pnpm，未新增业务记录或模型请求。

## 发送框 Suggestion 快捷指令（2026-10-27）

- 共享 ChatComposer 使用已安装 @ant-design/x 2.9.0 的 Suggestion，输入 / 打开通用写作提示，支持英文指令或中文标签过滤；空匹配关闭，键盘方向键、回车选择和 Escape 关闭沿用官方组件。
- 总结、解释、对比、核对依据只填入可编辑草稿，由用户另行发送；不注册 MCP Tool，不改变业务授权、Context 或 Evidence。分析模板启用、输入禁用和 Run 运行时不显示快捷指令；会话切换沿用 Composer key 隔离。
- 已核对安装包类型和键盘实现，执行 Prettier 与 git diff --check；未执行 pnpm、Lint、typecheck、build 或浏览器交互验证，未部署。待用户运行 pnpm lint、pnpm typecheck、pnpm build，并在独立 Web/嵌入助手验证筛选、键盘选择不误发、输入法、禁用与会话切换。
- 无 API/权限契约或架构决策变更，无新增 ADR。

## 模型选择移入发送框底栏（2026-10-27）

- Shared ChatComposer 增加 modelSlot，ChatWorkspace 将原模型选择器放到发送按钮左侧，移除输入框上方独立模型区域及拼接圆角样式。ChatModelSelect 使用无边框紧凑样式；窄屏底部工具栏允许换行，模型名称保留截断。
- 保留原模型列表刷新、会话更新、错误提示和加载/待审批禁用逻辑，待审批提示改为选择器悬停说明。不改变 API、权限、Context、Evidence 或 ADR。
- 已执行 Prettier 和 git diff --check；未运行任何 pnpm 命令，lint/typecheck/build 与双端浏览器验收待用户执行，未构建或部署。

## Sender 内置语音输入（2026-10-27）

- 共享 ChatComposer 启用已安装 Ant Design X 2.9.0 的 allowSpeech，复用现有 footer actionNode，在模型选择右侧、发送按钮左侧显示官方麦克风按钮。识别结果按官方 Sender 逻辑写入普通草稿或模板文本，不自动发送；运行或输入禁用时不提供语音入口。
- 使用官方浏览器 SpeechRecognition/webkitSpeechRecognition，不新增语音服务、上传 API 或密钥。浏览器不支持或已拒绝麦克风权限时，由官方组件禁用按钮；识别可用性与实际语音处理方式取决于浏览器，不能宣称离线识别。会话切换卸载 Composer 时沿用官方停止识别清理逻辑。
- 已检查安装包 allowSpeech 类型、useSpeech、Sender actionNode 与草稿回填实现；未运行 pnpm，lint/typecheck/build 和真实中文语音、权限拒绝、HTTPS/iframe 环境验收均待用户验证，未部署。无 API/权限/Context/Evidence 契约或 ADR 变更。

## 嵌入助手默认面板加宽（2026-10-27）

- 声明式 iframe Loader 的默认宽度由 568px 增至 620px（按用户指定），为发送框底部工具、模型、语音与发送按钮提供空间。保留视口宽度上限、小屏全宽和左侧拖动调整能力。
- git diff --check 通过；未运行 pnpm，lint/typecheck/build 与更新 Loader 后的浏览器显示验证待用户执行，未更新部署产物或部署。无权限、API、Context、Evidence 或 ADR 变更。

## Sender.Header 附件交互（2026-10-27，前端本地预览）

- 参考用户示例接入官方 Attachments + Sender.Header，底部附件按钮可展开/折叠，折叠时有附件圆点；支持选择、拖拽、粘贴、图片本地预览与删除。最多 5 个、单文件 10 MB，扩展名白名单与图片 MIME 预览限制仅为客户端交互约束，不能替代未来上传接口的服务端校验。
- 当前 Transport/Run 契约没有附件上传或文件关联能力；本次未伪造上传成功，界面明确仅本地预览，含附件时拦截发送并提示移除，保留文字草稿。Blob URL 按文件 uid 管理，移除与卸载释放，切换会话沿用 Composer 重建隔离。
- 本次仅前端交互，不是完整附件问答能力。真实上传、身份/会话归属、存储/扫描/解析及模型多模态输入仍未实现。无服务端权限或协议变更，无新增 ADR。
- Prettier 与 git diff --check 通过；pnpm lint/typecheck/build、双端拖拽/粘贴/移除与资源回收验证未执行，未构建或部署。

## 附件选择限制集中配置（2026-10-27）

- 新增 packages/assistant-ui/src/config/attachments.ts，以 maxFiles 与 maxFileSizeMB 统一配置共享前端附件数量和单文件大小。ChatComposer 的数量校验、大小校验、列表截断、标题计数及提示文案统一读取配置，默认仍为 5 个、10 MB（按 1024 × 1024 字节换算）。
- 配置属于构建时前端配置，修改后需重新构建并更新 Web/Embed 资源；不是运行时热加载或服务端上传限制。附件仍仅本地预览，无 API/权限契约变更，无新增 ADR。
- Prettier、git diff --check 通过；pnpm lint/typecheck/build 与界面验收未执行，未部署。

## 附件面板浮层与提示精简（2026-10-27）

- 按用户要求移除附件顶部常驻状态说明；保留文件校验错误和未接入上传时的发送拦截提示，不把本地文件当作已上传。
- Sender.Header 改为输入框上方绝对定位浮层，间距 8px，限制最大高度并允许内部滚动，展开不占据会话布局高度。保留折叠、预览、移除和配置限制。
- Prettier、git diff --check 通过；pnpm 门禁和双端实际布局验证未执行，未部署。无 API/权限/Context/Evidence 或 ADR 变更。

- 附件布局后续调整：按用户最新要求恢复 Sender.Header 随输入框展开占用布局空间，取消绝对定位浮层与浮层阴影；保留 13px 提示字体、最大高度和内部滚动。差异检查通过，pnpm 门禁及界面验证待用户执行，未部署。

## 附件展开动画滚动条修复（2026-10-27）

- 对照官方 Sender.Header API 与本地 2.9.0 源码：移除 Header 动画根上的 max-height/overflow-y:auto，恢复官方 CSSMotion 高度测量及 overflow:hidden；通过官方 styles.content 将高度限制和滚动移至内部内容区。
- Sender 外框样式选择器缩窄至 ant-sender-main，避免 Header 与 Sender.Switch 同带 ant-sender 类时误获得外框边框、圆角与阴影。保留附件区域占用布局空间的展开方式。
- Prettier 与 git diff --check 通过；未执行 pnpm，运行门禁及真实展开/收起无闪烁验收待用户验证，未部署。

## 附件按钮状态与嵌入图片预览修复（2026-10-27，ADR-055）

- 有附件时附件按钮持续灰色背景，折叠后的 Badge 红点保持依附完整按钮。
- 用户截图显示 Blob 图片被 CSP img-src 拒绝；开发 Embed Vite 与生产 Nginx 模板同时增加 img-src blob:，不改变脚本/连接/宿主嵌入策略。真正上传和模型附件输入仍未实现。
- Prettier 与 git diff --check 已执行；pnpm lint/typecheck/build 与真实浏览器预览验收待用户执行。开发 CSP 修改需重新启动对应开发服务；生产需更新 Nginx 配置并刷新页面，未部署。

- 附件分隔圆角双端修复补充：嵌入 Shell 的 .assistant-embed-page .ant-sender 仍会给 Header 加 22px 圆角与阴影，现缩窄为 .ant-sender-main；独立 Web 的外框阴影规则同步缩窄，避免影响 Header/Switch。差异检查通过，pnpm 门禁和实际显示验证待用户执行，未部署。

## 会话附件上传与文档问答第一阶段（2026-10-27，ADR-056）

- 替换前端仅本地预览：真实认证上传、排队和处理状态、重试/移除、创建 Run 成功后清空、失败保留、消息附件卡片及历史恢复、鉴权文本查看和下载；Web/Embed 共用。首期仅 TXT/MD/CSV/文本型 PDF/DOCX，选择器与服务端类型一致，不宣称图片或扫描件可分析。
- 新增 attachments 服务、Worker 文本解析与 ZIP 预检、私有文件存储、PostgreSQL 元数据/引用和审计；原生 HTTP 改为背压流式输入，非上传 JSON 保留 64 KiB 限制。附件绑定当前主体/租户/会话，Run 固定摘要/解析版本；提取资料经敏感检查后以不可信 HumanMessage 数据进入原 Deep Agents，无业务 MCP 变更。
- deploy/attachments.example.json 经 ATTACHMENTS_CONFIG_FILE 加载；前端改为读取服务端 policy，移除旧前端硬编码配置文件。默认 5 个/单个 10 MiB/合计 30 MiB，可配置。新增私有 Docker 卷、Nginx 大小上限和 Loader allow-downloads。未发送文件过期清理；已发送文件不单独删除，沿用会话软删除与 checkpoint 保留策略。
- 新增专项真实格式解析、Mock StreamingAgent 输入、HTTP/Transport、隔离/敏感/预算/ZIP 防护/过期及真实 PostgreSQL 重启恢复用例。新增 test:attachments、test:attachments:postgres，并将前者纳入 test。运行测试尚未执行；不宣称真实模型/双端集成已通过。
- 新增 pdfjs-dist 5.4.624、mammoth 1.13.0、fflate 0.8.2；未安装、未修改 lockfile，待用户 pnpm install。已执行 Prettier、测试脚本 node --check、git diff --check；lint/typecheck/build/专项及全量测试均待用户执行。未修改已有 deploy/out 产物、未更新容器、未连接生产数据库或模型。
- 配置、API、数据保留、安全限制、备份回滚与验收命令见 docs/architecture-v2.0/25-会话附件上传与文档问答.md；现有数据库备份脚本不包含附件卷，不能当作完整附件备份。首期未接入杀毒引擎，不能将结构校验称为病毒扫描。

- 本轮最终静态结果：28 个变更/新增 TypeScript 文件仅语法解析 0 错误；专项测试脚本 node --check 通过；附件模块、界面与配置的 Prettier 检查通过；按仓库换行设置执行 git diff --check 通过。这些不包含类型检查、依赖加载、解析器执行、数据库执行或真实模型验证。运行门禁继续待用户执行。

- 用户反馈附件阶段 pnpm lint 失败（171 项）：已确认 contracts/transport 的现有 dist 声明尚未包含新增附件 API，造成大量 error typed value 连锁错误；修正建议顺序为 pnpm typecheck（其内先 build）再 pnpm lint。同时修复 HTTP JSON 与文件上传 reader 的 unknown→Uint8Array 运行校验及 repository 仅类型导入。未禁用规则或修改生成声明，未执行 pnpm；修复后运行门禁待用户反馈。

- 用户执行 typecheck：contracts、transport、agent-server 等构建通过，assistant-ui 在 Attachments.accept 处因 exactOptionalPropertyTypes 拒绝显式 undefined。已改为策略存在时条件传入 accept；无策略时省略该属性，上传入口仍禁用。格式与差异检查通过，修复后的 typecheck/lint 待用户重跑，未执行 pnpm。

- 用户反馈修复后 pnpm typecheck、pnpm lint 均通过；typecheck 脚本包含 pnpm build，因此该轮递归构建也已通过。结果来自用户实际执行反馈，Codex 未独立复跑。附件专项、专用 PostgreSQL 测试、全量回归、真实模型及双端浏览器验收仍待执行，未部署。

- 用户进一步确认 pnpm test:attachments、pnpm test:attachments:postgres、pnpm test 全部执行通过。结合此前 typecheck（含 build）与 lint 通过反馈，本阶段自动化命令门禁通过；Codex 未独立复跑，不推测测试数量。真实模型文档问答、独立 Web/嵌入助手上传重试/移除/历史/下载验收及部署尚无完成反馈，继续待验证。

- 附件阶段部署完成（2026-10-27）：用户自行完成 pnpm pack:local，Codex 停止无活动 Run 的 Agent Server 后备份 PostgreSQL、保留旧镜像标签，并通过不含 pnpm 的 local-compose.ps1 更新平台。新增附件卷与迁移版本 2 生效，原 19 条 Run 记录保留，平台健康和 Web/Embed HTTP 检查通过。新资源一致性、存储写权限、Blob CSP/下载 Loader 与附件未认证接口 401 验证通过。未更新业务/MCP，未调用真实模型，登录后双端上传/问答/历史/下载验收仍待完成。详情见 docs/acceptance/evolution/attachments-deployment-2026-10-27.md。

- 消息附件展示调整（2026-10-27）：按用户要求使用已安装 Ant Design X 2.9.0 FileCard 取代附件文字按钮，复用官方扩展名图标、文件大小与名称省略。卡片支持键盘操作和窄屏宽度限制，点击仍走现有鉴权文本查看与下载；不设置公开 src，不改变附件权限或协议。Prettier/差异检查通过，pnpm typecheck/lint 及实际展示验证待用户执行，未更新部署。

- 独立 Web 会话头部按钮完善（2026-10-27）：原占位“会话概要”按钮接入与助手面板共用的会话列表 Popover，选择后切换并关闭；右上角“更多”仅展示当前会话的重命名、删除，复用既有 SessionActionDialog 与服务端接口。无活动会话、执行中或已有操作弹窗时禁用更多，保留原左侧会话列表和新建按钮。格式与差异检查通过，pnpm 门禁/浏览器验证待用户执行，未部署，无权限或契约变更。

- 上述头部按钮说明按用户澄清修正：独立 Web 移除右上角会话列表按钮，仅使用左侧会话列表；同款 Popover 只保留在助手面板。独立 Web 的“更多”仍仅提供当前会话重命名、删除。差异检查通过，未执行 pnpm 或部署。

## 后续待完善：OCR 与扫描文档支持（2026-10-27）

用户明确要求记录 OCR 缺失并在后续完善。当前无 OCR，图片文字、扫描 PDF 不能识别；后续需覆盖中文/英文图片、扫描及混合 PDF，保留来源定位，沿用鉴权、私有存储与敏感检查，并对识别质量、资源预算和失败状态进行验收。详细待办已加入 docs/architecture-v2.0/25-会话附件上传与文档问答.md。本轮仅更新文档，未实施 OCR、未扩展上传白名单、未部署。

## MCP 正文来源引用（2026-10-28，运行门禁待用户验证）

- 成功的已批准 read 工具先生成现有 Evidence，再在模型可见结果中附上 [[evidence:mcp_UUID]] 引用标记；artifact 使用同一记录并继续绑定 Run。保留原始脱敏业务 JSON，不修改业务 MCP Schema、工具批准或输出摘要计算。
- 模型规则要求在事实后原样引用；服务端发布前剔除不属于当前 Run 来源集合的标记，不能靠正文创建 Evidence。不保证模型一定逐句引用或语义推理正确；缺少正文标记时保留原来源列表。
- Shared Chat Core 通过已安装 XMarkdown 2.9.0 的 Marked inline extension 与 components 渲染键盘可操作的小编号，同一消息同一来源编号一致，表格内可用；代码、链接和普通 [1] 不转换，流式半截标记暂不显示。点击复用现有 resolveEvidence、当前身份重查、批准/Schema/摘要核验及 Web/Embed 抽屉；复制回答将有效标记显示为 [n]。
- 消息、REST、SSE 和数据库结构不变；旧消息不补造引用，不修改原数据或历史记录。附件仍沿用文件名/页码/段落标注，不能冒充 MCP 已核验来源。参考 ADR-043 补充。
- 新增 Markdown 边界用例，扩充官方 ToolNode + Mock MCP 的标记/artifact/持久消息一致性，以及服务端跨 Run/伪造引用用例；纳入现有 test:ag-ui-chat-core、test:mcp-1、test:runtime-policy。未运行任何 pnpm 命令，测试、lint、typecheck/build、真实模型及双端浏览器均待用户验证；未构建或部署。

- 本轮静态检查：7 个变更/新增 TypeScript 文件仅语法解析 0 错误；7 个变更/新增测试脚本 node --check 通过；已运行 Prettier 和 git diff --check。上述不包含类型、依赖执行、测试用例或真实模型/浏览器验证。

- 用户执行 pnpm typecheck 在 assistant-ui 构建失败：TS4111 索引签名访问和 XMarkdown 内部 marked 与主仓 marked 类型不兼容。已将引用扩展返回类型改为 NonNullable<XMarkdownProps["config"]>、token 使用下标访问；测试解析器从 XMarkdown 自身依赖解析，避免测试与实际运行版本不一致。Prettier、脚本语法及差异检查通过；修复后 typecheck（含 build）、lint 和测试待用户重跑，Codex 未执行 pnpm。

- 用户执行 pnpm lint 报告 17 项错误：16 项来自 .data/deployment-backups 下的归档校验脚本，1 项为 MessageAttachments 已经守卫收窄后的多余非空断言。ESLint 仅增加部署备份目录忽略，不放宽源码规则；移除 attachmentText! 的非空断言，保留原存在性检查。修复后 lint、typecheck（含 build）和测试待用户重跑，未执行 pnpm。

- 用户确认本轮修复后 pnpm typecheck、pnpm lint 均通过；typecheck 脚本包含 pnpm build，因此该轮构建同时通过。结果来自用户实际执行反馈，Codex 未独立复跑。MCP 正文引用的 test:mcp-1、test:mcp-http、test:runtime-policy、test:ag-ui-chat-core，以及真实模型和 Web/Embed 点击/历史恢复验收仍待完成；未部署本轮引用变更。

- 用户执行 test:ag-ui-chat-core：10 项中 9 通过，链接标签内引用边界用例失败。核对已安装 marked 源码，双中括号引用嵌入链接标签可能超出其嵌套括号语法，回退为普通文本，单靠 lexer.state.inLink 无法识别。引用 tokenizer 增加已解析文本的未闭合方括号检查，保守避免标签内转换；扩充强调标签、链接/数组闭合后后续引用不受影响用例。保留原失败断言；格式、测试脚本语法与差异检查通过，修复后 typecheck/lint/test:ag-ui-chat-core 待用户重跑，未执行 pnpm。

- 用户确认链接边界修复后本轮 pnpm typecheck（含 build）、pnpm lint、pnpm test:ag-ui-chat-core 全部通过。结果来自用户实际执行反馈，Codex 未独立复跑；未推测修复后的测试数量。此前建议的 test:mcp-1、test:mcp-http、test:runtime-policy 尚未收到通过反馈，继续待验证；真实模型、Web/Embed 点击与历史恢复验收及本轮部署仍待完成。

- 用户进一步确认 pnpm test:mcp-1、pnpm test:mcp-http、pnpm test:runtime-policy 全部通过；结合此前 typecheck（含 build）、lint、test:ag-ui-chat-core 的通过反馈，本阶段要求的自动化命令门禁全部通过。结果来自用户实际执行反馈，Codex 未独立复跑，不推测测试数量，也不将 Mock MCP 用例视为真实业务/模型验收。真实模型引用覆盖、独立 Web 与嵌入助手编号点击/键盘/历史恢复验收，以及本轮引用变更部署仍待完成；本阶段不自动推进部署。

- 正文来源引用已于 2026-10-28 部署：用户明确授权 Codex 本次直接执行 pnpm，pnpm pack:local 和平台 Compose 更新成功。数据库、附件卷、配置和旧镜像均已备份；部署健康、双端实际资源摘要一致、引用实现存在、来源/会话未认证 401、历史 Run 数量保留检查通过。真实模型和双端交互验收由用户后续执行，未代办或宣称通过；业务系统与 MCP 未更新。详见 docs/acceptance/evolution/inline-citations-deployment-2026-10-28.md。

- 正文来源编号对齐调整（2026-10-29）：根据用户真实截图，将共享 .assistant-inline-citation 的 vertical-align 从 super 改为 middle，使编号与所在行正文垂直居中，保留原大小、颜色及点击核验。仅 CSS 展示变更，无权限/契约/ADR 变更；差异检查通过，未运行 pnpm，未重新构建或部署，双端显示待验证。
## assistant-ui / shadcn 官方执行过程组件接入（2026-10-29，代码门禁通过，专项与视觉验收待完成）

- 用户已执行官方 CLI 安装。Shared Chat Core 使用 assistant-ui standalone Reasoning/ThinkingIndicator 和 shadcn Base UI Trace，替代原 Think/ThoughtChain 双卡片；保留官方 shimmer 与折叠动画，不新增聊天 Runtime 或 Cloud 服务。生成文件已适配 NodeNext 相对导入、cn、布局 Effect 路径与 Base UI className 类型；Reasoning 增加可本地化 label 及可关闭的文字渐隐层（离散工具行不遮挡）。来源与本地适配见 packages/assistant-ui/src/components/README.md。
- 复用既有公开 executionSteps：执行时展开、开始回答及完成后收起，失败/待确认展开；技术详情使用 Trace 子折叠，Run 标记不计入工具步骤数。取消或缺失结果不冒充成功，工具失败优先于 Run 成功摘要。服务端授权、Context、Evidence 和 AG-UI 契约不变；不展示私有推理。
- Tailwind 在共享 UI 包 build 内编译到 dist/ai-elements.css，由现有共享 styles.css 引入，Web/Embed/SDK 复用；不启用全局 Preflight，基础规则和主题变量限定到 assistant-ai-elements 容器。开发前须先 build；修改组件 utility class 时可使用包内 dev:styles watcher。用户补充安装 Base UI、tw-animate-css、Tailwind CLI 已在本地依赖可见，lockfile 由用户 pnpm 更新。
- Node 22.17 首次直接加载 TS 测试失败（未知扩展名），加 --experimental-strip-types 后 6/6 逻辑测试通过；覆盖失败、待确认、取消、缺失工具结果、步骤计数和收起时机，非真实模型/视觉验收。专项脚本已纳入这些用例。Prettier 格式化及静态差异检查已执行；pnpm lint/typecheck/build、完整 chat-core 专项及双端浏览器效果待用户执行，未部署。选型补充记录在 ADR-010，无权限/协议变更。

- 用户随后确认补充依赖安装完成，pnpm lint、pnpm typecheck、pnpm build 全部通过，按用户真实执行反馈更新，Codex 未独立复跑。此前“待用户执行”的三项代码门禁状态由本条取代；pnpm test:ag-ui-chat-core 尚未收到结果，双端动画、键盘、窄面板和历史恢复验收仍待完成，未部署。
## Product A 本地登录 CORS 修复（2026-10-29，重启后登录待验证）

- 真实空载荷请求 /api/auth-center/login：Origin 8000 返回 403 Invalid CORS request，已批准的 Origin 19001 返回 400 参数校验失败，确认本地来源被业务服务 CORS 拒绝。
- Demo 仓 Govern 的 dev 业务代理显式设置上游 Origin 为 PRODUCT_A_GATEWAY_DEV_ORIGIN（默认 http://127.0.0.1:19001）。只影响本地 dev 业务代理，test/pre、助手票据代理、Docker 白名单、业务登录和权限校验不变。主仓本地调试文档已更新；不得将此开发代理作为公共代理部署。
- Node 实际加载代理配置并使用其目标/头部发送空载荷，验证返回 400 参数校验失败，且 test/pre/票据代理无该头部修改；未使用账号或凭证。配置差异检查通过，未执行 pnpm；本地服务重启后的真实登录、助手握手待用户验证，未部署。
## 通用 dev-host 本地调试壳（2026-10-29，新增依赖待重新安装，门禁待验证）

- apps/dev-host 提供内存 Token 输入与真实 identity 验证、通用宿主 Context 编辑、交互记录、悬浮助手与完整独立 Web 切换；无 Product A/B 业务契约或业务 API。根命令 pnpm dev:host 同时启动 Vite 与共享 UI 样式监听，默认只监听 127.0.0.1:5314，API 代理到固定配置的真实后端。
- 悬浮模式复用正式 mountIframeAssistant 与 Embed 入口、短期票据和原桥接。Web 模式复用现有 App / AppLayout 与管理路由；AppLayout 新增可选 getAccessCredential 注入，仍请求服务端 identity，普通用户不获得管理权限，正式入口不传入时保持原身份模式。dev-only Vite 别名复用本仓现有入口，正式部署不依赖 dev-host。
- Token 不持久化到浏览器存储、Cookie、URL 或日志；Web iframe 凭证消息校验同源、指定窗口、随机 channel 与消息类型，清除后卸载视图。Context 不授予权限；仍连接真实会话、模型、MCP、Evidence 与审批。开发壳静态构建后禁用凭证界面，不进入正式 pack 产物。
- Node 直接执行 4 项 Token/消息边界逻辑测试通过，启动脚本语法检查通过。用户首次安装后，为完整 Web 补充的 react-router-dom / Ant Design X 依赖尚未链接；用户 pnpm typecheck 在包含的 build 中因 TS2307 失败，已核对 manifest 声明与缺失链接，须再次 pnpm install 后重跑。未宣称本轮 lint/typecheck/build 通过；真实 Token 与浏览器热更新待验证，未部署。主仓调试文档已将 dev-host 设为推荐入口。
## dev-host 独立助手按钮补充（2026-10-29）

- 悬浮挂载补传 standaloneUrl，恢复正式容器的右上角独立助手按钮；打开本地 /?view=web，新标签页默认选择完整 Web 视图。未传 Token 到 URL 或浏览器存储，新标签页需要独立粘贴验证；壳内切换继续复用当前内存凭证。
- 无新增凭证共享、权限、Context 或 Evidence 契约；沿用 ADR-010 dev-host 边界。格式与差异检查已执行，本次 pnpm 门禁及按钮真实点击待用户验证，未部署。
## dev-host 本地 Token 持久化（2026-10-29，待用户门禁与浏览器验证）

- 用户明确要求刷新不再重复粘贴 Token，dev-host 改为 identity 验证成功后保存到当前站点 localStorage，按真实后端完整地址隔离。页面刷新和新标签页读取后重新验证，401/403 删除保存值，未验证前不挂载助手；存储不可用时提示并允许手动连接。
- 清除会删除本地保存值并卸载当前视图；storage 事件通知同站点其他调试标签页同步清除/重新验证。Token 不进入 URL、Cookie、源码或日志，正式 Web/Embed 身份默认行为不变。此条取代本轮早先“dev-host Token 仅内存”的要求，范围仅为开发调试壳；ADR-010 开发补充同步更新。
- Node 直接运行专项共 6/6 通过，其中持久化恢复、后端隔离及异常值清除使用内存 Storage 替身，不代表真实浏览器或真实身份验证。pnpm lint/typecheck/build、真实刷新/新标签页/跨页清除待用户执行，未部署。
## 思考状态动画、对齐与浅灰色调整（2026-10-29）

- 保留 assistant-ui 的 ReasoningTrigger 与官方 tw-shimmer：去掉箭头上边距，统一文字 20px 行高、图标 16px 尺寸与 flex 居中；显式恢复浅灰色 #858b95，避免按钮继承样式覆盖。短中文标签使用窄灰白扫光，运行中图标轻微呼吸，完成后静止，减少动态效果偏好仍禁用动画。
- 通过已运行的本地 dev-host 加载临时组件状态样例，浏览器实测同一行三项中心坐标相同、颜色 rgb(133,139,149)、运行标签伪元素为 tw-shimmer-translate 且周期 1.28s，完成标签无动画。截图保存在 .data/ui-previews/reasoning-alignment-2026-10-29.png；临时预览源码已清理。该验证不连接模型，不代表真实 Run 验收。
- 样式监听已生成更新产物，Codex 未执行 pnpm；格式与差异检查已执行，本次 lint/typecheck/build 待用户验证。无权限、协议、Context/Evidence 或 ADR 变化，未部署。
## 工具调用按官方 Tool 组合调整（2026-10-29，待用户门禁）

- 用户安装 shadcn CodeBlock（首轮配色请求超时、重试成功）后，ExecutionTimeline 的步骤改用官方 Trace + CodeBlock 组合；移除成功勾选和重复状态尾缀，工具标题显示原生工具标识与调用状态，协作任务使用独立图标。运行中只显示状态行，结束后按需折叠元数据，错误默认展开且显示红色。
- 新增 ToolExecutionStep 与 tool-presentation，仅消费已有公开 executionSteps；CodeBlock 明确标注工具/任务标识，不把元数据冒充工具执行输出，不暴露原始 ToolResult、参数或私有推理。新生成源码适配 NodeNext Button 导入和 Base UI className 类型，无服务端/Context/Evidence 契约变化。
- 直接 Node 执行工具展示与执行摘要共 10/10 逻辑测试通过。通过本地 dev-host 临时组件样例实测可展开、灰底 rgb(244,244,245)、错误行红色、CodeBlock 自动换行；未连接模型。截图 .data/ui-previews/tool-trace-2026-10-29.png；临时源码已删除。pnpm lint/typecheck/build 和完整 chat-core 专项、真实 Run 验收待用户，未部署。
## 工具区空状态排查（2026-10-29）

- 用户反馈新提问只显示分析完成。只读统计真实 PostgreSQL assistant.events 的最近 6 次运行：最近 3 次 completed 仅有 run.started / message.delta / run.completed；较早 2 次各有 2 组工具开始/完成和 2 组协作开始/完成。没有读取用户正文、工具参数或凭证。现有 Run 完成 reducer 保留已接收步骤，未发现完成时清空工具列表的逻辑。
- 无工具活动时摘要明确显示“分析完成 · 无工具调用记录”，展开显示缺少公开调用记录的说明；不再显示只有隐私说明的空列表，不伪造工具调用。不据此断言模型为何未调用工具，真实业务原因需继续结合具体 Run 排查。
- Node 直接执行摘要与工具展示共 11 项逻辑测试通过；pnpm 门禁未执行，真实会话更新效果待验证。无服务端协议、权限或 ADR 变化，未部署。
## 本地与部署入口 Context 差异修复（2026-10-29）

- 用户确认悬浮模式异常且部署正常后继续只读比对：近期两边身份指纹、模型配置与 MCP 配置指纹一致；部署样本携带 /workplace 页面，本地样本归一化后仅剩 user/permissions。未读取用户正文、工具参数或凭证。此前事件计数只能证明没有记录到调用，不能排除前端上下文差异。
- 已定位 dev-host 默认 page 缺少 type；现有 ContextAuthorizer 仅在 raw.page.type 存在时保留 page，而正式宿主包含 business-page。修复 dev-host 默认 Context 为完整 debug-page，并在 Context 编辑时拒绝缺 page.type 或不完整 object.type/rawId 的输入，避免提示应用成功却被服务端丢弃。不修改服务端或伪造业务对象，也不保证调试页面与正式业务页面下模型决策相同。
- Node 直接运行 dev-host 9/9 测试通过，其中以构建好的既有服务端 ContextAuthorizer 验证默认页面归一化后保留路由；属于本地逻辑/Mock 主体验证，不是模型/MCP 集成成功。需刷新 dev-host 加载新的默认上下文，再以匹配的真实 Context 和新会话复验；pnpm 门禁待用户，未部署。平台 Context/Evidence/权限契约不变。
## 消息区白底与头像/气泡统一（2026-10-29）

- 助手消息头像复用 AssistantBrandIcon，与顶栏 Logo 同源；用户头像使用浅灰底与灰色图标，用户提问气泡改为浅灰 #f3f4f6。共享消息区及独立 Web 的覆盖背景改为白色。
- 助手回答使用已安装 Ant Design X 的 borderless variant，内容透明、无边框/阴影/额外气泡内边距，保留 Bubble.List 的消息布局、滚动、操作及结构化结果。未改 Context、模型、事件消费、工具、Evidence 或权限逻辑，无新增 ADR。
- 通过已运行的 dev-host 临时组件样例检查：用户气泡实际 rgb(243,244,246)，助手内容透明、padding 0、shadow none，Logo 与灰色用户头像正常显示；样例不调用模型，临时源码已清理。截图 .data/ui-previews/chat-neutral-2026-10-29.png。格式与差异检查通过，pnpm lint/typecheck/build 与真实双端会话效果待用户验证，未部署。
## shadcn Model Selector 接入（2026-10-29，待用户命令门禁）

- 用户通过官方 CLI 安装 dropdown-menu / input-group 及生成依赖。ChatModelSelect 以官方 DropdownMenu + InputGroupButton + RadioGroup/RadioItem 替换 Ant Design Select，按实际 provider 分组，显示当前选中、默认模型、模型原生名称与切换中状态；保留真实列表、打开刷新、原 updateSession(modelId) 和运行/待确认期间禁用逻辑，不增加未被后端支持的 effort 配置。
- 新生成源码适配 NodeNext 相对导入、type-only React 和 Base UI className 类型；补齐原生主题语义变量、菜单 Portal 主题作用域及平台浮层层级，移除旧 Select 专用 CSS。没有身份、Session/Run、模型授权、Context/Evidence 或后端契约变化，无新增 ADR。
- 在已运行的 dev-host 临时组件样例中验证分组/当前项、打开刷新回调、鼠标选择更新并关闭、执行中 disabled、Enter 展开与确认，共 5 类交互通过；样例使用示例模型且不请求后端。截图 .data/ui-previews/model-selector-2026-10-29.png，临时源码已清理。格式及差异检查通过；本轮 pnpm lint/typecheck/build、真实会话切换与失败恢复待用户验证，未部署。
## 悬浮入口波纹与名称提示（2026-10-29）

- iframe-bridge 提取原生 createAssistantLauncher 组件，保留正式宿主 Shadow DOM 入口及开关行为，增加两层低透明度外扩波纹（3.2s 循环、错开 1.6s），hover/focus-visible 时在左侧滑入 Copilot AI Tooltip。去掉重复的原生 title 提示，使用 role=tooltip 和 aria-describedby。
- 动画仅使用 transform/opacity；减少动态效果时停用波纹和位移过渡。组件样例实际确认波纹 CSS 动画、名称在按钮左侧可见；截图 .data/ui-previews/launcher-wave-2026-10-29.png。样例未挂载会话或请求后端，临时源码已清理。
- 格式与差异检查通过，pnpm lint/typecheck/build 未执行，真实宿主 hover/键盘及开启面板验收待用户验证；无权限、Context、Evidence 或协议变化，未部署。
## assistant-ui 官方 Message Actions 替换（2026-10-29）

- 用户通过官方 registry 安装 elements-message-actions 和 use-copy-to-clipboard。MessageList 使用官方 Standalone MessageActions 替换 Ant Design X Actions，复制接官方 Hook 的成功反馈/计时，点赞点踩使用互斥且可取消的 Reaction 状态，沿用原复制内容中的 Evidence 标记到来源编号转换。反馈依旧仅为界面状态，不宣称已提交服务端。
- 新源码适配 cn / NodeNext 导入与中文可访问名称；重新生成和更多回调改为可选，没有真实功能时不渲染空按钮。复制成功 data 属性用于在 Ant Design reset 共存环境保持官方绿色成功状态；无第二套聊天 Runtime、身份、会话、模型或 Evidence 契约变化。
- 通过已运行的 dev-host 组件样例验证点赞、点踩替换、取消及隐藏未支持入口，复制状态样例显示绿色勾选 rgb(16,185,129)、普通按钮灰色。样例未请求后端、未写入真实剪贴板，不冒充真实复制成功；临时源码已清理，截图 .data/ui-previews/message-actions-2026-10-29.png。格式与差异检查通过，本轮 pnpm lint/typecheck/build 与真实复制待用户验证，未部署。

## assistant-ui 官方 Model Selector 替换（2026-10-29）

- ChatModelSelect 使用用户安装的 elements-model-selector 官方源码，提供搜索、供应商分组、默认标记、当前选中和键盘操作；保留真实模型列表、刷新、切换回调、加载与待审批禁用规则，选中值仍由现有会话状态控制。
- 适配 NodeNext/cn 路径、Base UI className 类型与弹层变量、平台弹层层级，以及 cmdk data-selected=true 样式；无身份、会话、模型 API、Context、Evidence 或权限契约变化，无新增 ADR。
- 已通过现有 dev-host 上的独立组件样例验证搜索过滤、Enter 切换并关闭、方向键打开和禁用状态；使用明确标注的样例模型，不请求后端。截图 .data/ui-previews/model-selector-assistant-ui-2026-10-29.png，临时样例源码验收后清理。格式与 git diff --check 检查通过；pnpm lint/typecheck/build 未执行，待用户验证，未部署。

## Model Selector 对齐官方 Outline 示例（2026-10-29）

- 按用户首张参考图，使用官方 Outline 触发器与无搜索/无供应商标题的紧凑列表，保留名称、真实模型标识和选中勾。加入本地内嵌 DeepSeek/Qwen 品牌 SVG（Lobe Icons，MIT 许可证一并保留），不在运行时请求远程图标。未虚构接口没有的 context window 信息。
- 已通过 dev-host 独立样例验证打开、选择更新和关闭，截图 .data/ui-previews/model-selector-outline-2026-10-29.png；临时样例已清理，不请求后端。格式与差异检查通过；pnpm lint/typecheck/build 未执行、待用户验证。模型切换/权限/Context/Evidence 契约无变化，无新增 ADR。

## 可信模式按钮文案精简（2026-10-29）

- ChatComposer 将“可信依据：开/关”缩短为“可信模式”，沿用 Sender.Switch 的选中状态，title 显示“可信依据模式：已开启/已关闭”，保留可访问名称；移除不再使用的状态文字固定宽度样式。仅文案展示变化，未改变现有状态逻辑或权限/Context/Evidence 契约，无 ADR 变更。
- 格式与差异检查通过；pnpm lint/typecheck/build 未执行、待用户验证。

## 输入区窄窗口适配（2026-10-29）

- 使用输入区实际宽度的 CSS 容器查询，小于 600px 隐藏可信模式与分析模板按钮，达到 600px 自动恢复；附件、模型及发送操作保持可见，隐藏时不重置状态。适用于嵌入助手和独立 Web。
- 修改 ChatComposer.tsx 和 styles.css；格式与差异检查通过。pnpm lint/typecheck/build 未执行，窗口缩放交互待用户验证。无权限、Context、Evidence 或协议变更，无新增 ADR。

## 嵌入助手欢迎页布局优化（2026-10-29）

- 按用户草图将 panel 欢迎区移至顶部，头像在左、标题和说明在右，推荐问题独立排列；调整字号、留白、浅灰背景和入口箭头。小于 360px 的内容宽度压缩头像与间距，保留原推荐回调和独立 Web 版布局。
- 修改 AssistantIndependentWelcome.tsx、styles.css。dev-host 独立组件样例验证 590px/320px 布局和推荐点击回调，不请求后端；临时样例已清理。格式、差异检查通过，pnpm lint/typecheck/build 未执行，待用户验证。无权限、Context、Evidence 或协议变化，无新增 ADR。

## 欢迎流光卡片与推荐内容宽度（2026-10-29）

- panel 欢迎头部改为白色浅蓝流光边框卡片，CSS 自定义角度驱动 7 秒循环，减少动态效果偏好下静止。推荐项按内容宽度展示、限制最大宽度，保留窄屏换行。
- dev-host 独立样例验证 590px/320px；DOM 确认动画名与角度值、590px 卡片内推荐项宽度为 258/244/286px。截图 .data/ui-previews/welcome-glow-2026-10-29.png，临时样例已清理；无后端请求。格式与差异检查通过；pnpm lint/typecheck/build 未执行，待用户验证。无权限、Context、Evidence 或协议变化，无新增 ADR。

- 欢迎页推荐区域居中补充（2026-10-29）：推荐容器、标题和各推荐项居中，保留按内容宽度及窄屏换行。格式与差异检查通过；pnpm 门禁与实际界面待用户验证。仅 CSS 展示变化，无契约或 ADR 变化。

## 独立 Web 欢迎页参考图实现（2026-10-29）

- 独立欢迎页改为机器人插画、居中强调标题、说明与三张蓝/橙/绿推荐卡片，增加描述、箭头和浅色波纹；小于 560px 内容宽度改为单列紧凑卡片。panel 流光欢迎区保持独立分支。ChatWorkspace 独立欢迎标题使用问候语，应用背景仅在空会话欢迎页生效。
- 内置 image_gen 生成透明机器人 PNG，已保存 packages/assistant-ui/src/assets/welcome-robot.png（约 966KiB），提示词及来源说明保存在同目录 README.md。图片本地加载，无外部运行时图片请求。
- dev-host 独立组件样例验证宽屏三列、390px 单列、推荐点击回调；截图 .data/ui-previews/web-welcome-2026-10-29.png。样例未请求后端，临时文件已清理。格式与差异检查通过；pnpm lint/typecheck/build 未执行，待用户验证。无权限、Context、Evidence 或模型 API 变化，无新增 ADR。

## 独立欢迎页弧面与尺寸收紧（2026-10-29）

- 补充机器人下方大面积白色半椭圆弧面，装饰层不参与点击，限于欢迎内容高度；加强上部淡蓝背景以显现弧线。内容最大宽度 1160px 收紧至 960px，插画高度 140–190px、标题上限 34px、卡片图标 52px，缩小卡片内边距、字号与间隔。
- 浏览器组件样例验证弧面与紧凑布局，截图 .data/ui-previews/web-welcome-compact-2026-10-29.png，临时样例已清理。格式和差异检查通过；pnpm lint/typecheck/build 未执行、待用户验证。纯样式调整，无权限/Context/Evidence 或 ADR 变化。

- 用户反馈仍偏大，继续收紧独立欢迎页：最大宽度 760px，插画 100–125px，标题上限 28px，图标 40px，卡片标题 13px、说明 12px，进一步缩小间距与内边距。格式/差异检查通过，实际效果与 pnpm 门禁待用户验证。

- 独立欢迎推荐卡片精简（2026-10-29）：移除描述节点和对应样式，只保留图标、标题、箭头；进一步缩小内边距与图标，窄屏改为单行结构。格式和差异检查通过；pnpm 门禁及实际界面待用户验证。无契约或 ADR 变化。

- 欢迎页继续缩小（2026-10-29）：独立内容宽度上限 660px，顶部插画 76–95px、标题上限 24px，推荐图标 26px、箭头 24px，卡片内边距 9px/8px，收紧上下间距。格式与差异检查通过；界面及 pnpm 门禁待用户验证。仅样式变化。

- 独立欢迎页垂直居中（2026-10-29）：在消息内容区内整体居中，保留当前紧凑尺寸；共享样式与 Web 覆盖同步。格式、差异检查通过；实际窗口和 pnpm 门禁待用户验证，无契约变化。

- 独立欢迎推荐卡片标题改为 12px、常规字重 400，响应式覆盖同步缩小（2026-10-29）。格式与差异检查通过；界面及 pnpm 门禁待用户验证。仅样式变化，无契约或 ADR 变化。

- 推荐卡片改为横向三列：图标左侧、12px 常规文案中间、箭头右侧，各宽度一致（2026-10-29）。格式与差异检查通过；界面及 pnpm 门禁待用户验证，无契约变化。

- 独立欢迎页“为你推荐”与上部内容间距增加 24px（16px → 40px，2026-10-29）。格式及差异检查通过；实际界面与 pnpm 门禁待用户验证。仅样式变化。

- 独立欢迎推荐改为纵向单列，列表宽度上限 360px 并居中，卡片内仍为左图标/文案/右箭头；保留推荐区上方增加的 24px 间距（2026-10-29）。格式与差异检查通过；界面及 pnpm 门禁待用户验证。

## 助手式欢迎页参考卡片布局（2026-10-29）

- panel 欢迎页采用本地机器人插画、横向浅蓝流光欢迎卡片及弧面装饰，推荐标题增加蓝色标记，三条纵向推荐使用彩色图标、说明与右侧箭头；说明按当前参考图仅在 panel 展示，独立 Web 保持无描述的紧凑布局。
- 推荐卡片使用原生 button 调用原 onPrompt，支持键盘与焦点反馈，小于 380px 压缩图标/间距；保留 reduced-motion 设置。复用已有生成素材，无新图片服务请求。
- dev-host 独立组件样例验证 504px/320px 排版及推荐点击回调；截图 .data/ui-previews/panel-welcome-2026-10-29.png，临时样例已清理。格式与差异检查通过；pnpm lint/typecheck/build 未执行、待用户验证。无权限、Context、Evidence 或协议变化，无新增 ADR。

- 助手式欢迎页继续压缩（2026-10-29）：顶部插画 56px、标题 17px、内边距 14px；推荐图标 34px、标题 12px 常规字重，缩小推荐卡片间距和内边距，窄屏继续压缩。格式与差异检查通过；实际界面与 pnpm 门禁待用户验证。无契约变化。

- 助手式推荐去除描述节点和样式；“为你推荐”改为居中文字、两侧细分割线（2026-10-29）。格式与差异检查通过；实际界面与 pnpm 门禁待用户验证。仅展示变化。

- 欢迎卡动效改为 reasoning 风格的中性灰白横向扫光，移除蓝色渐变底及环绕流光，保留机器人本身配色；减少动态效果时关闭扫光（2026-10-29）。格式/差异检查通过；实际动画与 pnpm 门禁待用户验证，无契约变化。

- 助手欢迎推荐改为 shadcn 风格紧凑列表（2026-10-29）：宽度上限 320px 并居中、40px 最小高度、8px 圆角、灰色细边框和悬停背景，去掉彩色图标底与箭头圆底，图标缩至 16px，保留 12px 常规文案。格式与差异检查通过；界面和 pnpm 门禁待用户验证。无契约变化。

## 执行节点展开引起列表抖动修复（2026-10-29）

- 根据已安装 Ant Design X 源码，autoScroll 使用 column-reverse 与 ResizeObserver 位置修正；改为普通顺序滚动，在消息数据更新且用户贴底时才显式跟随，手动点击执行节点暂停跟随。关闭消息滚动区域的浏览器锚定并预留滚动条空间，避免节点高度动画和多方位置修正冲突。
- 修改 MessageList.tsx、styles.css；格式及差异检查通过。pnpm lint/typecheck/build 未执行；真实流式追加、浏览历史与多层节点展开需用户回归验证。无权限、Context、Evidence 或协议变化，无新增 ADR。

## Markdown 表格窄列挤压修正（2026-10-29）

- 截图体现已解析行列但短表头与类型被压断行。SafeContent 增加自定义 table 外层滚动区，保留 XMarkdown 子节点及 Evidence 引用逻辑；表格最小宽度 520px，窄窗口仅表格横向滚动，表头不折行并增加轻量表头背景/行边界。
- 格式与差异检查通过；pnpm lint/typecheck/build 和真实 Markdown 表格/流式引用回归待用户验证，无权限、Context、Evidence 契约变化，无新增 ADR。

- 来源核验成功状态改为紧凑单行：身份核验通过 + 来源数据与本次查询一致；完整解释保留悬停 title，缩小图标、字号、边距，窄屏说明省略（2026-10-29）。仅在 matched 状态显示，保持服务端核验逻辑。格式/差异检查通过；界面及 pnpm 门禁待用户验证，无契约变化。

- 来源核验抽屉顶部圆角改为 8px、标题栏最小高度 44px、内边距 8px/16px、标题 14px；使用已安装 Ant Design Drawer 的 closable placement=end，将标题置左、关闭按钮置右（2026-10-29）。格式与差异检查通过；界面及 pnpm 门禁待用户验证，无契约变化。


## 本地三组 Docker 部署（2026-10-29）

- 用户在本次会话明确授权执行 pnpm。完成主平台、Product A 和 Product A MCP 本机独立部署；全部容器运行，具备探针的服务均健康。主仓 lint/typecheck/build/test/pack、MCP typecheck/test/pack、Product A 前端检查/构建、Java 九模块打包通过。
- 修复高亮模块导入与严格可选类型、stdio 测试 Windows 路径假设、两仓发布包自身符号链接；添加旧 Compose 和 Apple Silicon 部署配置。平台页面、身份链路、MCP 发现与匿名拦截、业务三个入口只读路由验收通过。
- 未提供模型 Key；历史 22 项工具批准与当前 Schema 摘要不同，未自动替换批准。模型配置、页面工具审批、真实模型及双端 Context/Evidence 交互待用户验收。无权限或业务契约变化，无新增 ADR。详见 [部署记录](acceptance/evolution/local-docker-deployment-2026-10-29.md)。


## 独立 Web 极简欢迎页（2026-10-29）

- 按用户提供的 Codex 客户端参考图，独立 Web 空会话改为白底、居中灰色线条 SVG 图标和常规字重主标题；移除独立欢迎页插画、弧面/蓝色渐变、副文案及推荐卡片，删除对应闲置样式。窄屏标题自适应换行，图标为无交互装饰。
- 修改 AssistantIndependentWelcome.tsx、共享 styles.css 与 Web app.css。仅独立 variant 使用新排版；panel 欢迎和输入/业务对象/Context/Evidence 逻辑未改动，无权限或契约变化，无新增 ADR。
- pnpm typecheck（包含 build）、pnpm lint、pnpm pack:local 通过；本地仅更新 assistant-web 镜像。临时预览已清理；浏览器访问未获授权，未完成实际截图与窄屏视觉验证，待用户刷新页面验收。

- 独立欢迎页尺寸与品牌调整（2026-10-29）：按用户反馈将标题上限从 42px 缩至 28px（窄屏最低 22px），图标从最大 72px 缩至 48px，图文间距固定 24px；中间直接复用左上角 AssistantBrandIcon，不再绘制另一套终端标记。保持居中与独立 Web 范围，无权限/Context/Evidence 或契约变化，无新增 ADR。pnpm typecheck（含 build）、Lint、发布打包通过，独立 Web Docker 已更新，HTTP 200；页面视觉待用户刷新验收。

- 独立欢迎页位置与文案调整（2026-10-29）：欢迎图文整体上移，按视口高度在 24–56px 范围自适应；文案改为“今天，有什么可以帮你？”，独立分支与默认独立欢迎保持一致。沿用 48px 品牌图标和 28px 标题上限，不改变输入区、panel 或鉴权/Context/Evidence 契约，无新增 ADR。pnpm typecheck（含 build）、pnpm lint、pnpm pack:local 通过，独立 Web 容器已更新，HTTP 200；视觉待用户刷新验收。

- 嵌入式助手欢迎页同步（2026-10-29）：按用户要求与独立 Web 共用同一极简欢迎结构、48px AssistantBrandIcon、“今天，有什么可以帮你？”标题及自适应向上偏移；panel 移除插画卡片、副文案、对象说明和推荐列表展示。对象选择、Prompt 提交、Context/Evidence 与权限逻辑不变，无新增 ADR。pnpm typecheck（含 build）、pnpm lint、pnpm pack:local 通过，Embed 容器已更新，HTTP 200；真实面板视觉待用户刷新验收。

- 欢迎文案定稿（2026-10-29）：按用户确认，独立 Web 与嵌入助手统一使用“携手 Copilot AI，从深度洞察走向高效行动。”；同步 ChatWorkspace 和 MessageList 的默认文案。保持既有字号、换行与定位，无业务契约、权限、Context/Evidence 变化，无新增 ADR；pnpm typecheck（含 build）、pnpm lint、pnpm pack:local 通过，Web/Embed 容器已更新，两端 HTTP 200；视觉待用户刷新验收。


## 会话列表创建时间倒序（2026-10-29）

- PostgreSQL 原按 created_at,id 正序，内存 Store 原按插入顺序返回。两者统一按创建时间倒序、ID 倒序稳定排序；会话管理页直接使用 API 顺序，聊天会话列表沿用已有创建时间倒序和新建前置。不以最后发言时间重排，不迁移历史数据。主体/租户过滤、软删除及授权不变。
- pnpm typecheck（含 build）、pnpm lint、pnpm pack:local 通过；新增 tests/session-order/session-order.test.mjs 两项测试分别验证内存和真实专用 PostgreSQL _test 数据库的新建倒序、用户/租户隔离、删除后顺序，2/2 通过。Agent Server Docker 已更新；真实当前管理员会话 API 倒序及平台健康脚本通过，界面刷新待用户验收。
- 返回顺序约定补充见 ADR-048；无新增字段、数据库迁移、业务 MCP 或权限变化。


## 独立 Web 桌面式布局（2026-10-29）

- 根据用户提供的 Codex 客户端截图，将独立 Web 的 ProLayout 顶栏/展开菜单壳改为轻量 React 桌面式 Shell：左侧 52px 导航轨、浅灰会话栏与圆角白色主画布，当前用户移至导航底部点击查看。保留七个现有页面路由、真实身份验证、模拟身份选择与服务端管理鉴权，不添加无实际功能的搜索或通知。
- Shared Chat Core 仅增加可选 sidebarHeader 展示插槽；独立 Web 注入 Copilot AI 品牌并显示“新聊天”和最近会话，按钮沿用原 createSession 与运行禁用状态。移动端隐藏侧栏后显示现有会话 Popover；新样式限定独立 Web，嵌入式助手布局不变。
- 对话区取消通栏灰色输入背景，输入框采用轻边框/圆角/轻阴影，空会话隐藏无实际内容的会话标题，保留审批、模型、附件、来源和消息功能。继续使用已有 React/Ant Design X/Ant Design，不增加依赖或第二套聊天运行时，无 HTTP/业务契约、权限、Context/Evidence 变化，无新增 ADR。
- pnpm typecheck（含 build）与 pnpm lint 已通过；chat-core 专项 22/22 通过，pnpm pack:local 通过，独立 Web 容器已更新，平台健康脚本通过，已确认容器包含新布局样式。浏览器在前序任务中未获访问授权，本次未绕过该限制，宽窄屏视觉、会话切换和管理页面交互仍待用户刷新验收。

- 独立 Web 导航收敛（2026-10-29）：按用户反馈移除会话管理、MCP、模型等页面的展开导航区及对应闲置样式，管理内容使用窄图标栏右侧全部空间；首页继续保留原会话列表。路由、账号入口、服务端权限和 Shared Chat Core 不变，无契约变化或新增 ADR；pnpm typecheck（含 build）、pnpm lint、pnpm pack:local 通过，独立 Web 容器已更新，平台健康脚本通过；视觉待用户刷新验收。

- 独立 Web 发送区域修正（2026-10-29）：清除 composer-shell 遗留灰底与多余外边距，显式覆盖共享 composer 顶部 padding；按实际已安装 Sender 的 content/footer 结构统一卡片内留白，说明文字置于白底区域。纯 Web 样式限定 codex-workspace，保留输入框圆角与聚焦反馈。
- 同步修正共享输入提示：未配置模型、切换模型、等待表单/审批及会话操作分别显示对应提示，不再把全部 disabled 状态描述为未选择业务对象；发送禁用条件与服务端授权不变，无契约或 ADR 变化。pnpm typecheck（含 build）、pnpm lint、pnpm pack:local 通过，Web/Embed Docker 已更新，平台健康脚本通过；视觉待用户刷新确认。

- 助手会话列表浮层边界（2026-10-29）：为会话 Popover 的容器显式设置白底、浅灰细边框、12px 圆角和双层轻阴影，提高与白色聊天背景的区分；限制列表宽度以适应窄屏。使用 assistant-session-popover 专属选择器，兼容现有 Popover 容器类；保持列表滚动、选择/重命名/删除及身份隔离不变。无权限、Context/Evidence 或契约变化，无新增 ADR；pnpm typecheck（含 build）、pnpm lint、pnpm pack:local 通过，Web/Embed 容器已更新，平台健康脚本通过；视觉待用户刷新验收。

- 会话浮层间距收紧（2026-10-29）：依据已安装 Conversations 样式确认列表自身存在 padding，与 Popover padding 叠加；专属浮层内取消列表 padding/margin，统一外框内边距 6px、列表项间隔 4px、条目圆角 8px。其余列表、滚动与操作不变，无权限/契约/Context/Evidence 或 ADR 变化。pnpm typecheck（含 build）、pnpm lint、pnpm pack:local 通过，Web/Embed 容器已更新，平台健康脚本通过；视觉待用户刷新验收。

## deploy 目录精简（2026-10-30）

- 删除过时 full-stack-local.ps1：其硬编码跨仓路径、同步密钥及串联部署与当前平台独立部署方式不符。保留 initialize-local.ps1（初始化并保留密钥）与 local-compose.ps1（平台生命周期），现有命令入口不变。
- 删除 deploy/.pack-tmp 下 32 个已跟踪的旧打包文件，将该暂存路径加入 .gitignore；未递归清理未知本地文件。更新 deploy/README.md 文件用途与保留原因。
- 保留数据库备份、秘密配置、当前 out 产物和其他部署模式示例；不修改本次任务前已有的 UI 与 out 差异，不操作运行容器。
- 无业务契约、权限、Context、Evidence 或架构目标变化，沿用 ADR-027，无新增 ADR。静态差异、脚本语法与入口引用检查见本次任务结果；pnpm lint/typecheck/build 未执行，待用户验证，无真实部署或模型验收。

## 主仓 README 与现有实现核对（2026-10-30）

- 审阅 26 个现有源目录 README（含架构 00-README），修正其中 22 个；新增 packages/mcp-client-runtime/README.md，当前源文档共 27 个。排除依赖、dist、deploy/out 和打包暂存等生成目录，不改写历史验收报告。
- 根入口移除已不存在的一键多仓启动与 demo 用法，补齐 dev-host、真实 HTTP 身份、PostgreSQL、HTTP MCP 动态审批、模型/用量/审计、A2UI 与附件现状。按 Vite 和 package.json 校正端口、身份模式、样式监听与验证命令。
- Core 说明区分 Schema/纯投影与服务端存储/鉴权；SDK 补齐导航/凭证刷新回调和导入示例；Shared Chat Core 说明当前 registry 组件、来源引用、附件与客户端回答展示，资产说明标明机器人 PNG 当前未引用。deploy 附件状态对齐已有部署证据，验收索引补入当前平台演进记录。
- extensions/README.md、两项扩展 README 及 platform-extension-runtime/README.md 经源码核对未发现本次需修正的职责偏差，保留原文。没有调整扩展版本、批准摘要或安全配置。
- 实际静态检查：27 个 README 的 Markdown 本地链接与所列主仓/包 pnpm 脚本名核验通过，git diff --check 通过。脚本名检查仅为读取 package.json，未执行任何 pnpm 命令；无 Mock/真实模型、数据库或浏览器运行验收。pnpm lint/typecheck/build 未执行，待用户验证。
- 仅对齐文档，不变更能力契约、权限、Context/Evidence、安全规则或数据库；沿用现有 ADR，无新增 ADR。此前部署精简、UI 及 out 本地修改均保留。

## 助手式欢迎页参考方案调整（2026-10-30）

- 仅 panel 空会话改为居中蓝色机器人标记、欢迎标题与副文案，以及智能问答/任务助手两张浅色卡片；采用已有 lucide-react 图标，无新增依赖。独立 Web 保留原欢迎页。
- 两张卡片通过既有 onPrompt 发起通用引导对话，不引入独立模式或新业务能力；原生按钮保留键盘焦点，窄面板收紧间距，减少动态效果时关闭过渡。
- 修改 AssistantIndependentWelcome.tsx 与共享 styles.css，保留任务前已有样式差异。无权限、业务契约、Context、Evidence 或安全规则变化，无新增 ADR。
- git diff --check 与静态格式核验见本次任务报告；pnpm lint/typecheck/build 未执行，待用户验证。未进行真实模型、Mock 或浏览器视觉验收，未打包部署。

- 助手欢迎页精简（2026-10-30）：欢迎区域宽度上限 352px、Logo 44px，直接复用左上角 AssistantBrandIcon，移除另绘机器人及头像底框；标题上限 21px、副文案 12px，卡片最小高度 66px、图标 36px、标题 14px，缩小间距与圆角。仅 panel 样式与装饰图标变化，点击逻辑、权限、Context/Evidence 和契约不变，无新增 ADR。Prettier 与差异检查见任务报告；pnpm lint/typecheck/build 未执行、待用户验证，未部署或进行浏览器视觉验收。

- 助手欢迎入口卡片继续缩小（2026-10-30）：列表居中且最大宽度 272px，卡片最小高度 54px、内边距 8px/12px、间隔 8px；图标底缩至 30px、标题 13px 常规偏中字重、副文案 12px，窄屏同步收紧。欢迎标题与 Logo、点击逻辑不变，无权限、契约、Context/Evidence 或 ADR 变化。Prettier 与 git diff --check 见任务报告；pnpm lint/typecheck/build 未执行、待用户验证，未部署或进行浏览器验收。

- 输入区模型选择器精简（2026-10-30）：ChatModelSelect 使用已有 ghost 变体，触发器高度 28px、字号 12px、常规字重与次级文字色，去除边框和阴影、缩小内边距及间距；悬停/展开保留轻量底色和已有键盘焦点反馈。共享输入区双端生效，模型菜单、切换回调、禁用与审批逻辑不变，无权限、契约、Context/Evidence 或 ADR 变化。Prettier 与差异检查见任务报告；pnpm lint/typecheck/build 未执行、待用户验证，样式需用户启动 dev:styles 或构建后确认，未部署或进行浏览器视觉验收。
`n- 来源核验详情标签单行（2026-10-30）：EvidencePanel 的 Descriptions 增加专属类，标签列禁止换行并按最长标签自然分配宽度，避免结果摘要 SHA-256 断行；内容列允许长 ID/摘要换行。仅展示变化，无鉴权、契约、Context/Evidence 语义或 ADR 变化。Prettier 和差异检查通过；pnpm lint/typecheck/build 未执行、待用户验证，未部署或进行浏览器验收。

- 正文来源数字标识上移 1px（2026-10-30）：assistant-inline-citation 增加 translateY(-1px)，尺寸、间距与点击行为不变。仅样式变化，无权限、契约、Context/Evidence 或 ADR 变化。Prettier 与差异检查见任务报告；pnpm lint/typecheck/build 未执行、待用户验证，未部署。


## 平台本地更新部署（2026-10-30）

- 以干净工作区的 b82db7b 为源执行部署，复用原 deploy/.env.local、模型主密钥、身份配置及数据库；Product A 和 product-a-mcp 未更新或重启。平台 Agent Server/Web/Embed 镜像已替换且健康，增加现有 Compose 声明的私有追踪归档卷与 Skills 只读挂载，已批准 local-platform-skills 正常加载，没有重生成批准或启用额外扩展。
- 实际执行 pnpm install --frozen-lockfile、pnpm typecheck（包含 build）、pnpm lint、pnpm test、pnpm pack:local 均最终通过。macOS 默认临时目录祖先含符号链接导致首轮 Skill 测试失败，设置 TMPDIR=/private/tmp 后全量通过，未放宽目录校验。
- PostgreSQL persistence 初轮清理漏删测试消息，触发 runs 外键约束并留下测试连接；仅在测试 finally 中补齐同会话消息删除后重新执行，专用 _test 数据库 5/5 通过。run-traces 三组在专用 PostgreSQL 上 41/41 通过，未使用生产库运行这些测试；未执行真实模型或业务写入。
- 更新前保留旧镜像标签，暂停 Agent Server 写入后完成数据库 SQL、附件卷及部署配置一致性备份，目录 /Users/mayunlong/Documents/Git/Deep-Agents-AI-Assistant/.data/deployment-backups/20261030-195144（私有忽略目录，含秘密配置，不提交）。备份成功后更新应用，保留全部旧数据卷；会话/消息/模型/MCP 配置数量前后逐项一致。
- 平台健康脚本通过，附件与追踪归档卷可写；使用当前运行网关签名配置生成仅内存短期凭证验证 identity/sessions/models/MCP connections/platform extensions/run-traces 均 HTTP 200，匿名追踪与扩展接口 401。发现业务仓磁盘环境文件的签名密钥与当前运行网关不同，未改业务环境或重启业务；初次使用磁盘配置的身份检查为 401，改用真实运行配置后通过。
- 当前未配置 RUN_TRACE_ENCRYPTION_KEY/KEYRING，按已有设计关闭正文采集，元数据功能可用；未授予 trace-content/export 等额外权限，不自动批准工具或扩展。真实模型、登录后双端 UI 及新增审计页面操作待用户验收。本次仅修复测试清理，不改变平台契约或安全边界，沿用既有 ADR。


## 根目录模型配置应用到本地部署（2026-10-30）

- 用户明确要求应用主仓 .env 模型配置。检查确认根目录有 DeepSeek 官方地址、deepseek-flash 与非空 API Key，而此前 Compose 仅显式加载 deploy/.env.local，容器无该模型凭证；模型数据库已存在 revision 0 空列表，按设计不会因后补环境变量再次导入。
- 使用当前真实业务管理员短期凭证，通过既有模型配置 API 从空列表新增 default/DeepSeek（deepseek-flash），启用并设置默认；API Key 仅在内存读取与本地管理员请求中传输，按原 MODEL_ENCRYPTION_KEY 加密落库，不打印、不写入新增文件，也不删除注册表或绕过权限。没有变更容器环境、主密钥、业务/MCP 配置或模型源代码。
- 真实模型 connection_check 工具调用探针成功（不执行业务工具），聊天模型列表确认 default 已启用且 keyConfigured=true。配置即时生效，无需重启；Web/Embed 刷新后可见。后续数据库仍为模型配置唯一来源，不自动将 .env 变更覆盖页面管理配置。
- 本次仅部署配置操作，未重复运行 pnpm 构建/测试；真实双端聊天待用户页面验收，无契约/权限边界变化，无新增 ADR。


## 旧会话恢复后的工具可用性误判（2026-10-30）

- 用户反馈 Product A MCP 已连接，模型却称没有业务查询工具。诊断确认连接启用、22 项批准摘要匹配且 ready；同配置的新诊断会话真实调用 list_data_sources 并返回当前用户可访问 1 个数据源。原会话最初无工具，连接恢复后仍重复历史否认，未实际调用工具；不是“查到数据为空”。
- 仅在官方 LangChain wrapModelCall 中添加 CurrentToolInventory 中间件，从本次 request.tools 提取名称，临时追加系统消息，要求依据当前调用清单重新检查而非复述历史工具缺失结论；不新增 Tool、批准、Schema、身份授权或执行循环，不持久修改历史消息，不提供业务字段/参数/结果。
- 初次只在 Agent 初始化系统提示中加入清单，原会话真实复测仍重复否认，该方案未作为最终实现。最终采用每次模型调用前的临时清单，新测试通过官方 Deep Agents + 模型替身验证包含历史否认时真实模型输入中的当前工具名随启用变化，并确认该提示不写回图状态；不将替身视为业务成功。
- pnpm typecheck（含 build）、pnpm lint、runtime-policy 10/10、MCP-1 42/42、发布打包通过，Agent Server 已更新。原会话真实 Run 8ce6cfd6-0817-4ba1-bffd-73c38d8c9fbc 完成，产生 list_data_sources 的 tool.started/tool.completed、当前可见数据源数量 1 与服务器 Evidence 引用。TMPDIR=/private/tmp pnpm test 全量回归与平台健康脚本最终通过；模型遵从仍需结合实际调用判断，不承诺自然语言提示完全避免误判。
- 无业务契约、权限或数据库迁移变化；模型输出的旧错误回答保留，未自动批准工具或重放写入。沿用 ADR-044 动态工具快照边界。

- Markdown 少列表格右侧空白修复（2026-10-30）：核对已安装 XMarkdown 的默认 CSS，table 使用 display:block/width:max-content，覆盖宽度后内部列仍按块内表格布局收缩。专属表格选择器显式恢复 display:table，使列宽分配铺满 width:100% 的表格；沿用 min-width:520px 与外层 overflow-x:auto，窄屏/多列继续横向滚动。仅共享样式变化，无数据、权限、Context/Evidence、契约或 ADR 变化。pnpm typecheck（含 build）、pnpm lint、pnpm pack:local 通过，Web/Embed 容器已更新，平台健康脚本通过；视觉待用户刷新验收。

- Markdown 表格默认样式覆盖补修（2026-10-30）：用户截图确认右侧空白仍存在。已安装 XMarkdown 的 .x-markdown:not(.x-md-disable-all):not(.x-md-disable-table) table:not(pre) 与自有规则同为三类选择器，但元素权重更高，仍以 display:block/width:max-content 覆盖前次修正。SafeContent 在渲染根启用该库 CSS 已提供的 x-md-disable-table 标记，使默认表格规则不再匹配，完整使用自有 display:table/width:100% 与外层横向滚动。此前只添加 display:table 不足，不能视为视觉修复成功。
- 不修改消息、历史 Markdown、引用、权限或业务契约；无新增 ADR。pnpm typecheck（含 build）、pnpm lint、pnpm pack:local 通过，Web/Embed 已更新且平台健康脚本通过；实际视觉待用户刷新验收。

- 补充验证限制：尝试在 Node 中以 React SSR 验证历史表格，首先被 XMarkdown 的 CSS 导入阻止；测试 harness 忽略 CSS 导入后，该组件仍未在 SSR 输出表格，结构断言未通过，因此没有把 SSR 结果作为渲染或布局通过证据。构建/部署健康已通过，客户端实际视觉仍待用户刷新确认。


## 两项平台 Skill 激活与运行修复（2026-10-30）

- 检查发现本地只启用 host-navigation 与 local-platform-skills，包式 platform-easter-egg 未部署启用，因而 creator-introduction 和 creator_profile 都不可用。按用户要求启用仓库 README 既有 1.1.0 固定批准，先核对实现 Manifest 摘要相等，保留原扩展及所有密钥；未自动重新生成 Skill 或扩展批准。原环境文件已备份至私有忽略目录 .data/skills-activation。
- 快照由 /skills/<extension>__<skill> 改为 /skills/<extension>/<skill>，末级目录与已审核 frontmatter name 相同，消除官方 SDK 命名警告；源 Skill 正文和内容摘要不变。每个新 message Run 使用已锁定 SDK 支持的 skillsMetadata:null 重新发现当前启动快照，避免旧会话沿用初次缓存清单；resume 不额外刷新，官方循环与图状态机制未改写。
- 创建者 Tool 返回 success 曾被旧的通用结果识别当作业务结果，错误要求业务 Evidence。Runner 对受批准工厂保留的 platform_ 命名空间不再累计业务 capabilityStatuses；MCP 的 mcp_ 名称、原业务鉴权、Evidence 引用和发布门禁保持不变，平台品牌档案不伪装成业务数据来源。
- 官方 SDK 加载回归验证目录名、Skill metadata 和缓存显式刷新；完整 Mock 图回归验证 creator_profile 后能够发布说明且不生成业务 Evidence。最初新增回归错误使用不支持顺序工具响应的 FakeStreamingChatModel 导致空响应，改为按真实 ToolMessage 驱动的受控模型替身后通过，未将替身当真实模型验收；临时错误诊断代码已移除。
- pnpm typecheck（含 build）、pnpm lint、扩展专项 20/20 通过；TMPDIR=/private/tmp pnpm test 全量通过，修复已部署。真实平台指引 Run 0af85b21-a514-491c-bf3a-54a7cf3638cc 在原会话读取并输出 PLATFORM_SKILL_GUIDE_V1；创造者最终 Run cb85d238-e3a0-424d-87fc-ad99c35e5239 完成，成功调用 creator_profile 并回答“小马哥”。两条链路均未调用业务 MCP。无业务契约或权限扩大，ADR-061/062 补充快照与发布语义。

- 最终双 Skill 真实验收：已保留“Skill 加载验证”会话。创造者 Run e1ad045b-898c-4204-9286-3753be2ece17 完成，回答“小马哥”；平台指引 Run d5d0057d-04bf-4a2f-b1c9-40e38f09a163 完成，包含 PLATFORM_SKILL_GUIDE_V1。结合实际文件读取与平台工具事件验证，不依据回答标记单独认定加载。最后补充通用身份边界提示：应用身份依据当前批准资料，底层模型厂商不能从历史助手自述或 Harness 推断；不硬编码模型品牌。最后类型检查、Lint、运行策略专项 10/10、打包部署和平台健康通过。未新增权限或伪造业务 Evidence，历史错误回答不改写。

## 移除 Product B Mock MCP（2026-10-31）

按用户要求，MCP 仓删除 product-b-mcp 及其脚本、锁文件 importer 和当前文档入口，仅保留 Product A。未调整 Product A 业务契约、鉴权、Context/Evidence 或平台治理机制；未撤销部署中的连接配置。pnpm 构建、类型检查和测试未执行，待用户验证。参见 ADR-027 移除补充。

## MCP 业务 Skills 首期与 Product A 目录整理（2026-10-31，待用户验证）

- MCP 仓将脱敏/写治理移入 security，审计存储移入 audit，协议桥接与治理常量移入 mcp，删除无调用的旧只读 Tool 元数据辅助文件；配置执行与原业务网关分层保持。服务工厂不再在模块导入时读取环境和文件，HTTP/stdio 装配固定启动快照。用户下一次构建先清理 dist，避免旧目录产物混入发行包。
- Product A 新增 skills 文档目录、校验和标准 Resources 发布，以及一份只读任务排查 Skill。打包包含文档与 skills-review.json；该输出仅供审核，不授予平台批准。详细命令和配置见 MCP 仓 product-a-mcp/docs/skills.md。
- 主仓新增通用 assistant-mcp-skills-v1 文档读取、部署批准校验、同 Server 已批准只读工具绑定；受管理 HTTP 路径使用当前用户身份、原网络治理和独立 Run 工作区，交给官方 Deep Agents 加载。Skill 不进入纯平台扩展目录，不替代原业务授权或 Evidence。参见 ADR-063。
- 首期部署批准使用 MCP_SKILL_APPROVALS，需人工审核 Server/endpoint/catalogDigest；无新在线 UI、数据库迁移或权限授予。平台配置变更影响旧审批恢复，文件内容漂移拒绝加载；工作区在执行结束、失败、取消和暂停后回收。
- 已添加专项测试代码与 pnpm test:mcp-skills，并接入主仓全量测试脚本；MCP 仓新增协议/文件安全测试。测试为协议/凭证替身及官方 SDK 模拟模型，尚未执行，不作为真实集成证据。
- 实际完成静态相对导入解析、JavaScript 语法核对和 git diff --check；未执行 pnpm lint/typecheck/build/test 或运行验证，未部署、重启或修改实际批准。需用户执行两仓门禁后再真实验收 Skill 正文读取和业务只读工具调用。

### MCP 平台能力介绍 Skill（2026-10-31，待用户验证）

按用户要求在 Product A MCP 新增 platform-capabilities，响应“现在平台有什么能力”等问题，按当前同 Server 已批准工具清单介绍数据源、元数据任务、设备、设备采集任务、工作台与遥测概览。已实现范围和本轮开放范围分开，不为介绍能力调用业务接口，不生成业务事实或 Evidence。说明型 Skill 允许空工具依赖，两仓校验同步放开空数组，其余非空依赖仍限已批准只读工具；没有新 Tool 或权限。增加能力清单与 YAML 一致性、MCP Resource 读取和空依赖加载测试代码，未运行 pnpm 或运行测试。Skill 清单摘要变化须人工复核后更新部署批准，未部署。

### Product A tools 与 skills 同级（2026-10-31，待用户验证）

按用户要求将 MCP 仓 product-a-mcp/config/tools 迁移为 product-a-mcp/tools，保持微服务分组和 22 个 YAML 的原始内容及审核摘要。同步测试、审核、打包、包文件清单、Compose 路径和 MCP 仓文档；PRODUCT_A_MCP_TOOLS_DIR 环境变量名称不变，自定义部署值须改到新路径。无工具契约、权限、Context/Evidence 或平台加载行为变更。静态内容摘要及路径核对完成，pnpm 门禁与发行包验证待用户执行，未部署。

### MCP 首轮用户验证：Node 版本阻断（2026-10-31）

用户提供 MCP 仓 pnpm typecheck 与 pnpm test 输出：Node v18.14.1 下类型检查和测试前置构建退出成功，但测试 7 个文件中仅 1 个通过、6 个失败；5 个文件因 node:sqlite 不存在而未执行用例，业务身份测试在读取 undefined.extra 时失败。源码使用 AbortSignal.any，Node 18.14.1 不支持该 API，认证函数异常后按原规则返回 undefined。先切换支持的 Node 22 最新补丁版，再核验是否仍有代码问题。MCP engines 最低版本更正为 22.13.0，增加 .nvmrc 和环境说明；Codex 未运行 pnpm、测试或部署，门禁仍待用户重跑。

### 主仓 lint 首轮反馈与修正（2026-10-31，待用户重验）

用户提供 pnpm lint 的 39 项错误输出。静态核对发现本地 mcp-client-runtime/dist/index.d.ts 尚无新增 Skill 导出，而包 exports.types 指向 dist，造成多处类型无法解析的连带 unsafe 报错；需用户先执行 pnpm typecheck（现有脚本包含依赖顺序构建）刷新声明后再 lint，不修改生成文件或跨包导入 src 绕过边界。另修正 DynamicMcpRuntime 中 Promise.all 的空数组分支：映射回调统一为 Promise，空依赖结果仍为空数组。未运行 pnpm，39 项错误不宣称已全部解决，后续依据用户新输出处理。无权限、契约或运行行为扩展。

### 主仓平台 Skill 目录测试的 macOS 临时路径修正（2026-10-31，待重验）

用户提供平台扩展专项输出：20 项中 12 通过、8 失败，均被祖先目录检查提前阻断。测试夹具直接使用 tmpdir()，macOS 临时目录路径可含 /var 到 /private/var 的系统链接；正常夹具改在 realpath(tmpdir()) 下创建，再执行原测试。保留显式链接根目录和子目录的拒绝断言，并补充路径中祖先链接的拒绝断言；不对受测部署目录先 realpath，不修改生产安全校验或跳过断言。JavaScript 语法和 git diff --check 静态检查通过；Codex 未运行 pnpm 或测试，待用户重跑平台扩展专项及全量测试。

### 归档运维测试的 macOS 临时路径修正（2026-10-31，待重验）

用户反馈运行追踪专项 41 项中 22 通过、12 失败、7 个 PostgreSQL 分支跳过；12 项均在 TraceArchiveStore.initialize 的祖先符号链接检查处退出，尚未完成相应功能断言。operations.test.mjs 两处正常夹具改用 realpath(tmpdir()) 创建临时目录，清理时父路径断言同步比较真实临时目录；保留显式根链接和祖先链接拒绝测试，不修改生产归档路径检查或鉴权/保留/加密规则。JavaScript 语法与 git diff --check 通过，Codex 未执行 pnpm 或运行测试。需用户重跑 pnpm test:run-traces，再继续全量；未配置专用数据库不能将跳过分支算作数据库验收通过。

### 归档运维专项重验反馈（2026-10-31）

用户在归档测试临时路径修正后反馈“测试通过了”。按最近建议的 pnpm test:run-traces 专项通过记录，依据用户反馈，Codex 未独立复跑；未提供完整输出，不能确认 PostgreSQL 跳过分支已执行，也不据此认定主仓 pnpm test、lint、typecheck 或构建全部通过。未打包、部署、重启或修改实际 Skill 批准。

### Skills review and packaging feedback (2026-10-31)

User confirmed the main repository full pnpm test passed after the targeted tests. User supplied successful MCP pnpm skills:review and pnpm pack:product-a output; no independent rerun. The inspected bundle includes tools, skills, approvals.json and skills-review.json. Catalog digest 324c12b380d981b14cdf6715510cfac0c4245887b37e212bd710098900f239e4 matches the review output and contains metadata-task-diagnosis and platform-capabilities. SQLite experimental and legacy deploy warnings did not fail these commands.

Local/macOS platform Compose now forwards MCP_SKILL_APPROVALS, defaulting to an empty array. Actual Server/endpoint/digest approval remains a deployment-maintainer action. No private environment files, persisted approvals, running services or images were changed. No pnpm commands, image builds or real model verification were executed by Codex. Activation requires updated platform and MCP images plus recreated services; restarting an old container does not update its image or environment.

### Skills deployment in progress (2026-10-31, platform package pending)

User authorized configuration and deployment. Bound MCP_SKILL_APPROVALS in the private local environment to the persisted enabled current-user connection product-a-mcp at http://product-a-mcp:3101/mcp and catalog digest 324c12b380d981b14cdf6715510cfac0c4245887b37e212bd710098900f239e4. Saved private configuration/database backups under deploy/backups/skills-20261030T234213Z and tagged prior platform/MCP images for rollback. No secret values were printed.

Built and recreated only the MCP service from the user-produced bundle. Verified container health endpoint 200, anonymous MCP Resource request 401, actual catalog digest equal to approval, and tools directory /opt/mcp/tools. Platform Compose config validation passed. Platform out/release.json is still the October 30 package without the new Skills runtime; platform deployment awaits user pnpm pack:local under AGENTS.md. Platform service has not been recreated and real user/model loading has not been verified.

### Skills platform deployment completed (2026-10-31; real user acceptance pending)

User confirmed pnpm pack:local completed; verified release packedAt 2026-10-30T23:42:38.553Z and Skills runtime exports in the bundle. Built assistant-agent-server:local and recreated only agent-server, leaving Web/Embed and business services unchanged. MCP was updated from the reviewed package. Detected platform/MCP delegation secret mismatch during authenticated discovery; backed up the original MCP environment privately and aligned MCP to the existing platform delegation secret, then recreated MCP. This changes no business JWT or audit secret. Prior write receipts remain untouched and are not replayed.

Verified platform and MCP container health healthy, deployment read-only checks passed, and anonymous platform requests remain denied. Authenticated discovery from the platform container found 22 Tools and successfully read/verified metadata-task-diagnosis and platform-capabilities against catalog digest 324c12b380d981b14cdf6715510cfac0c4245887b37e212bd710098900f239e4. Persisted registry contains 22 approved Tools including both read dependencies. Discovery verification used a short-lived discovery credential only; it did not invoke business Tools or represent a real user/model Run.

Private configuration/database backups and pre-update image tags are retained. Codex ran Docker builds/recreation and read-only verification, no pnpm commands. User login, current-user Skill snapshot loading, actual model Skill body reading and real business Tool execution remain acceptance items; no claim of completed real user acceptance.

### Standalone Web identity gate visual update (2026-10-31, pending user validation)

Replaced the full-width authentication alert with a responsive IdentityGate page: application branding, centered login card, existing configured business login link, explicit page-reload verification action, authentication loading state, and access-scope reminder. Identity fetch, credentials, server authorization and authenticated application routing are unchanged. Added scoped identity-gate.css; no business claims, Tools, Context/Evidence or permission changes. Also ignore the entire private deploy/backups directory to prevent nested configuration/database backup files from appearing as untracked artifacts.

Static diff checks passed. No pnpm, runtime tests, UI build, browser visual acceptance or deployment performed for this UI change. User lint/typecheck/build and desktop/mobile verification remain pending; current deployed Web still uses its previous package.

### Standalone Web identity gate deployed (2026-10-31)

User confirmed updated packaging completed. Verified the Web bundle contains IdentityGate and its scoped CSS; release packedAt 2026-10-30T23:49:53.497Z. Built assistant-web:local, preserved the prior image as assistant-web:before-identity-gate, and recreated only assistant-web using the existing macOS Compose configuration. GET http://127.0.0.1:8080/assistant returned 200; published JavaScript and CSS SHA-256 match the local release files. No pnpm commands were executed by Codex. Browser desktop/mobile layout and interactive login/retry remain user visual acceptance items; authentication behavior and backend services were not changed in this deployment.

### Local deployment update (2026-10-31; Embed package blocked)

User requested platform and MCP deployment updates. Both repositories were clean. Platform release packedAt 2026-10-31T04:10:17.577Z; server dist and MCP dist/tools/skills match existing local build outputs. Built four Docker images without pnpm; deployed agent-server, assistant-web and Product A MCP. MCP build reused its existing image. No approved tools, Skills, roles, secrets or business services changed.

Saved previous images with before-update-20261031-153031 tags and private configuration backups under deploy/backups/before-update-20261031-153031. Paused platform/MCP writes and backed up PostgreSQL plus attachments, trace archives and MCP receipt/audit volumes. No data volumes deleted.

Detected invalid Embed package: index.html references main-B0UqhWHw.js/main-CUrRpYe_.css while packaged assets are main-D3lUouWX.js/main-Bsu2-P0K.css. Restored previous Embed image and recreated Embed. Both current frontends serve their entry assets successfully; Web JS/CSS hashes match release. Platform verify-local passes, platform/MCP health checks pass, anonymous platform sessions and MCP Resources return 401. Real user/model/Context/Evidence acceptance not performed.

No pnpm commands executed. Current lint/typecheck/build/full test results remain unconfirmed for this release. User must regenerate platform bundle with pnpm pack:local before completing Embed update; full deployment gate remains pending. No architecture or permission change requiring ADR.

### Embed deployment completed after repackaging (2026-10-31)

User confirmed platform repackaging completed. Verified release packedAt 2026-10-31T07:33:06.885Z and all Embed HTML entry assets present. Built assistant-embed:local and recreated only assistant-embed via macOS Compose with --no-build --no-deps --wait. Previous rollback image remains available. Published index, three JS/CSS assets and assistant-loader.js match local release SHA-256; verify-local passes, platform/MCP remain running and backend/MCP health healthy. Earlier missing-resource blocker is resolved. No pnpm commands executed by Codex, no configuration/permission/Context/Evidence change. Full lint/typecheck/build/test results and authenticated browser/model acceptance remain unconfirmed; this verifies deployment and static resource availability only.

### Standalone Web deployment corrected (2026-10-31)

User reported standalone Web still showed old code after repackaging. Confirmed deployed HTML referenced index-BeJl7Zcw.js/index-CqTJ3Fq7.css while latest package referenced index-q9dRXKIG.js/index-luHsVzR1.css: previous follow-up updated only Embed. Saved prior Web image as assistant-web:before-web-refresh-20261031, built latest Web image and recreated only assistant-web. Published /assistant HTML and referenced JS/CSS now match latest local release byte/hash checks. No pnpm, role/configuration or backend change. Authenticated visual acceptance remains pending.

### MCP Tools/Skills discovery deployment repair (2026-10-31)

User reported Tools and Skills management discovery failures. Diagnosed two deployment issues: running server lacked discoverHttpMcpSkills export while latest bundle contained it; running platform and MCP discovery delegation secrets differed. Privately backed up both deployment environment files under deploy/backups/before-mcp-fix-20261031-153807 and tagged previous server/MCP images. Restored MCP delegation secret to existing platform value, recreated MCP, built latest platform server bundle and recreated backend. No business JWT, audit secret, tool/Skill approvals, roles or schemas changed. Restarted Web/Embed proxies to refresh backend address.

Actual container verification using persisted connection and production discovery functions successfully discovered 22 Tools and metadata-task-diagnosis/platform-capabilities Skills. This uses discovery-only credentials and does not invoke business tools or validate real-user Run Skill loading. verify-local passed; both frontend proxy session endpoints reject anonymous requests with 401. Existing data volumes preserved; no pnpm executed. User must refresh/re-authenticate after backend credential-memory reset. No architecture/permission changes or new ADR. Full source gates and real-user acceptance remain unconfirmed.

### Protection audit source configuration repaired (2026-10-31)

User authorized repair of unavailable audit source. Actual container inspection confirmed matching product-a-mcp audience but mismatched platform/MCP audit shared secrets. Backed up private MCP environment to deploy/backups/audit-fix-20261031-172918/mcp.env.local, aligned MCP audit shared secret with existing platform audit secret and recreated only MCP using existing image. Audit secret remains separate from delegation secret. No roles, approval scope, schemas, platform configuration or stored audit records changed/deleted; no pnpm executed.

Verified from platform container via persisted approved endpoint and restricted transport: signed audit query returned 200 with items; anonymous request returned 403. Diagnostic used explicit deployment-audit-health-check subject and future date filter to avoid reading historical business records; request creates its normal audit-access record. This is a deployment signature/transport/storage check, not actual-user UI acceptance. Platform verify-local passed. Existing receipts/audit volume preserved. No architecture or permission change requiring ADR; user should refresh processing records page for real-login acceptance.

### MCP 查询工具候选筛选（2026-10-31，待用户验证）

按用户要求实现查询工具先筛选再交模型。MCP Tool Factory 增加本地风险元数据，Agent Runtime 使用官方中间件，将超过 6 个的已批准只读工具按本轮问题的名称/说明关键词排序，向模型提供最多 6 个候选完整 Schema。platform_search_query_tools 提供换词、精确名称和空查询分页搜索，下一次模型调用切换候选；写/删除、平台工具和 Skills 文件读取保持原机制。

无新业务词典、业务 Schema、权限或网络目标；索引仅在当前 Agent，当前请求已移除工具不被重新加入。搜索不执行业务、不生成 Evidence，计入既有预算。Context、配置/Schema/身份校验、写确认及 Evidence 再鉴权不变。详见 ADR-065 和 mcp-query-tool-selection.md。词法匹配可能不准，尚无真实耗时或 Token 改善证明。

新增 tests/runtime-policy/query-tool-selection.test.mjs，覆盖工厂风险来源、中英文排序、候选上限、写/平台工具保留、分页、隔离、当前轮重置、上游过滤、名称冲突及官方 Deep Agents 模拟模型搜索后的完整 Schema 绑定；接入 pnpm test:runtime-policy 和现有全量测试。仅 JavaScript 语法、JSON 和 git diff 静态检查，不运行 pnpm、构建、类型检查、运行测试或真实模型/MCP。本次未部署；门禁及真实验收待用户执行，旧部署结果不覆盖本次改动。

### MCP 意图路由与查询/写入/删除分组（2026-10-31，待用户验证）

按用户进一步要求，将尚未部署的查询筛选初版补齐为当前步骤意图路由。新增 mcp-tool-routing.ts，替代初版 query-tool-selection.ts：初次仅提供分组摘要和路由/搜索入口；主模型通过 platform_route_mcp_tools 选择 query、write、destructive，再提供该组最多 6 个候选完整 Schema。查询搜索直接选择 query，其他组也可搜索分页。平台/Skills 文件读取工具保留，支持同轮“先查再改”，不靠简单关键词自动切换组。

新增 wrapToolCall 前置约束，未路由或跨组调用直接返回错误，不触发业务；同组继续原权限/确认流程。路由不批准业务操作，新用户重置，成功路由回执按官方 Checkpoint 消息重建；失败或未完成调用不能激活组，无跨 Agent 可变路由状态。无新业务契约/权限、数据库迁移或实际批准变更，ADR-065 和说明文档已同步。

已更新专项回归代码，包含三组隔离、中文/英文候选、失败/未完成回执、分页、跨组切换、越组执行阻断，以及官方 Deep Agents 模拟模型的 Schema 重绑定、Checkpoint 确认批准/拒绝恢复。仅静态语法/差异检查，未运行 pnpm、类型检查、构建或测试，未部署。路由增加模型调用，不宣称更快；真实意图准确率、Token/耗时、Context 与业务 Evidence 验收均待用户验证。

### 意图路由 lint 重验通过（2026-10-31）

用户提供 lint 的两处 require-await 报错后，将路由和搜索 Tool 的同步描述返回改为显式 Promise.resolve，保持接口与行为不变。用户随后确认 pnpm lint 通过，按用户反馈记录，Codex 未独立复跑。最新 typecheck、路由专项、全量测试、build 及 pack:local 尚未确认，不据此认定完整门禁通过；部署仍待新发行包。

### 意图路由与工具分组部署完成（2026-10-31，真实模型验收待完成）

用户确认打包完成并已授权部署。检查 release packedAt 2026-10-31T10:25:36.639Z，包含 McpIntentRouting、platform_route_mcp_tools 与 Promise.resolve 修复；发行包 agent-runtime、mcp-client-runtime 和 agent-server 的 JavaScript 与本地 dist 哈希一致，Web/Embed HTML 引用资源完整。构建并重建平台三个应用，MCP/业务服务保持原状；未运行任何 pnpm、未更改身份/密钥/批准或业务数据。

旧平台镜像保留 before-intent-routing-20261031-182616 标签；配置及暂停后端写入窗口中的 PostgreSQL、附件、追踪归档备份保存于 deploy/backups/before-intent-routing-20261031-182616，数据备份附 SHA256SUMS。未删除卷或执行回放/清理。

Compose wait 与 verify-local 通过，三个运行容器镜像匹配新构建。线上 Web/Embed HTML、JS/CSS 及 Loader 哈希匹配发行包，两端代理匿名 sessions 均 401。真实 MCP 发现返回 22 个工具及两个 Skills；现有批准工具为 22 个。使用这些真实定义做元数据路由装配检查，query 10 个（候选 6）、write 8 个（候选 6）、destructive 4 个（候选 4）；业务执行使用禁止调用的替身，未调用真实模型、业务查询或写入，因此不等同真实用户/模型路由验收或专项测试通过。

lint 通过来自用户反馈，打包完成来自用户确认；未收到完整 typecheck/专项/全量测试结果，不宣称完整源码门禁通过。真实登录后需刷新认证并以新查询验证路由、候选与来源；先查再改及独立确认需在授权测试环境验收。

### 路由上线后的普通查询回归及安全回退（2026-10-31）

用户报告“现在我有几个数据源”被错误追问而未查询。核对对应 Run 的事件仅 run.started/message.delta/run.completed，无路由/搜索/业务工具记录；未发现服务启动错误。初次模型请求隐藏全部业务 Schema、依赖模型主动路由的设计与该回归吻合，不能据此推定 MCP 查询接口或原业务无数据。

已保留问题后端镜像为 assistant-agent-server:query-routing-regression-20261031，并将后端回退至 before-intent-routing-20261031-182616 的镜像（4d1b9a8fbd86561320408e8e068fa25965d2c92bba4d79c3fc1e69c66c8857c0），重新创建后端、重启 Web/Embed 代理。健康/匿名拦截检查通过。新前端、MCP、业务系统、数据库和数据卷、所有权限/批准/密钥保持原状；未执行历史请求或写操作。真实用户需刷新重新认证并验证查询，未声称真实业务恢复已验收。

源码修正：默认进入 query，按本轮用户消息直接提供只读候选；普通数量/列表/状态请求不要求额外选组。write/destructive 仍须显式路由成功，跨组拦截及原表单/独立确认不变。新用户重置和路由记录缺失回到只读组。新增“数量查询无需路由即可执行”模拟模型用例，更新原初次候选与失败回执断言及 ADR-065/说明。仅语法与差异检查，所有 pnpm、类型检查、专项/全量测试、构建、打包待用户执行；修正版未部署。

### 工具确认阶段显示修正（2026-10-31，待验证/未部署）

核对用户删除确认截图：对应服务端中断 resolved，恢复 Run completed，原阶段含 tool.started/approval.required/run.interrupted，后续含 tool.completed。不能据此把确认状态改回待确认，也不将 completed 等同删除业务成功；本次未读取业务响应或重放删除。

Shared Chat 按公开 toolCallId 关联确认卡和工具步骤，保留 AG-UI 的调用 ID；pendingInterrupts HTTP DTO 可选透传同字段，沿用当前会话鉴权。显示待确认/正在提交/已确认交接后续执行/已拒绝，实际工具成功或错误优先；确认提交后旧暂停阶段不继续显示等待用户或未知结果。历史暂停与当前待办分开，无成功工具事件不展示“调用返回”，已确认卡不因过期误变状态。无 ID 不推测具体工具，不修改服务端状态和原始事件。

新增 approval-presentation.ts 及展示/reducer 回归断言，同步 ADR-066。JavaScript 语法和 git diff --check 通过；未运行 pnpm、类型检查、构建、运行测试、真实写操作或部署。待用户执行 pnpm typecheck、pnpm lint、pnpm test:ag-ui-chat-core、pnpm test:ag-ui-hitl、pnpm test、pnpm build 后打包。此前路由修正同样尚未部署；当前运行后端仍是查询回归前回退镜像。

### 确认显示及默认查询修正版部署完成（2026-10-31）

用户反馈构建完成；实际检查新 release packedAt 2026-10-31T10:52:08.363Z，Web/Embed 含确认显示修复且入口资源完整；后端包含默认 query 逻辑及 pendingInterrupts 关联字段，server/runtime/MCP runtime 的发行 JS 与本地 dist 一致。已构建并更新后端、独立 Web、Embed，三个运行镜像与新构建一致。MCP/业务服务、批准、权限、密钥及数据卷未改动。

备份和旧镜像标签为 before-confirmation-fix-20261031-185327；配置、暂停后端写入时的 PostgreSQL/附件/追踪归档恢复点在 deploy/backups 同名目录，数据附 SHA256SUMS。问题后端回退镜像仍保留。未运行任何 pnpm、未重新执行用户的删除或其他业务工具。

Compose wait、verify-local、线上 Web/Embed HTML/JS/CSS/Loader 哈希检查通过，两端匿名代理请求 401。实际 MCP 发现和批准均 22 个工具；使用真实定义及禁止业务调用的替身检查首轮装配，默认 6 个只读 Schema、0 个写入/删除 Schema，无需模型先调用路由。这仅验证装配，不证明真实模型选型或业务查询成功。确认状态修复的浏览器和真实用户验收待完成；完整专项/全量测试结果尚未收到，不把构建完成或部署检查等同完整门禁通过。

### 消息输出自动滚动修正（2026-10-31，待用户验证/未部署）

用户报告输出时未自动跟随。审计 MessageList 的手动滚动逻辑发现：任意 scrollTop 下降都会禁用跟随，包含内容折叠和视口变化产生的自动位置修正；且 effect 只在消息列表空/非空切换时重置，后续新提问不能恢复跟随。修正为结合 scrollHeight/clientHeight 判断真实上滚，向上滚轮立即取消排队中的自动贴底，向下滚回底部恢复；发送新用户消息重新开启跟随。优先使用安装版 Ant Design X 公开 scrollBoxNativeElement，补充 MutationObserver 监听固定视口内的文本/卡片变化，保留 ResizeObserver 和动画帧合并，覆盖 SSE 结束后的打字显示。

仅修改 Shared Chat 的 MessageList，双端共用；保留向上阅读历史和展开执行详情时的位置。无协议、权限、Context/Evidence 或业务调用变化，不新增 ADR。git diff --check 通过；Chrome 浏览器连接不可用，未做实际浏览器验收。未执行 pnpm、构建、类型检查或运行测试，未打包部署。需用户执行 typecheck/lint/build/pack:local，并验收长回答持续跟随、上翻不抢位置、回到底部恢复、新提问恢复以及折叠卡片后的跟随。

### 自动滚动修正版前端部署完成（2026-10-31）

用户确认打包完成，检查 release packedAt 2026-10-31T11:12:04.831Z，编译后的 MessageList 含滚动修复，Web/Embed 发行入口和资源与本地构建一致。已构建并重建 assistant-web、assistant-embed；旧前端镜像保留 before-auto-scroll-20261031-191300 标签。后端、MCP、业务服务、配置及数据保持原状，未运行 pnpm 或真实模型/业务调用。

两容器 Compose wait 成功，运行镜像与新构建一致；线上 HTML、JS/CSS、Embed Loader 哈希匹配发行包，两端代理匿名 sessions 均 401，verify-local 通过。部署检查不等同滚动交互验证；长回答跟随、手动上翻保持、回到底部及新提问恢复仍待用户浏览器验收，完整门禁结果未确认。

### 历史暂停工具与恢复结果关联修复（2026-10-31，待验证/未部署）

用户截图仍显示暂停工具“状态未确认”，恢复阶段工具无名称。实际数据库事件证明：原 Run 的删除 tool.started 与显式恢复 Run 的 tool.completed 为相同调用 ID，均有真实工具名；未查询或执行业务删除。根因为历史按 Run 独立还原，原修复仅关联当前确认卡；另 AG-UI 完成结果仅含 status，恢复时没有工具开始事件就丢失名称。

服务端历史消息补充由 Run 记录提供的可选 resumedFromRunId，验证父记录同会话同租户；不接受缓存消息父关系。前端新增 continuations.ts，用显式恢复链和精确调用 ID 关联结果，多次暂停可沿链查找；不同会话、无父关系、不同调用和歧义分支不关联。上方保留原事件/状态，但显示“已在后续运行返回/后续调用失败”；下方从投影完成结果的可选公开 toolName 显示名称。实时 resume 同样保存会话/父关系并在结果到达时关联，无副作用或权限授予。

更新历史/实时 reducer、投影和恢复来源回归，覆盖 completion-only 工具名、多次暂停、无错误关联及失败结果。同步 ADR-066 公开元数据契约。仅语法和 git diff 静态检查，未运行 pnpm、类型检查、构建、运行测试或真实模型/业务；未部署。需用户执行 typecheck、lint、test:ag-ui-poc、test:ag-ui-chat-core、test:session-history、test、build 与 pack:local 后发布，旧数据可由既有事件和 Run 父关系显示，不做数据库回填。

### 历史恢复链与工具名修复部署完成（2026-10-31）

用户确认打包完成。发行 packedAt 2026-10-31T11:28:26.446Z，后端/contracts/runtime JS 与本地构建一致；Web/Embed 入口完整，包含历史恢复显示。已构建并更新平台三个应用，保留 before-history-link-20261031-192903 旧镜像；配置及暂停写入窗口中的 PostgreSQL、附件、追踪归档备份位于 deploy/backups 同名目录，附数据摘要。未改 MCP/业务服务、权限、密钥或批准，未运行 pnpm。

三服务 Compose wait、verify-local、线上 HTML/JS/CSS/Loader 哈希及匿名代理 401 检查通过，运行镜像匹配新构建。使用用户截图所涉会话的既有记录执行部署后只读核对：公开历史消息显式父子恢复关系存在，暂停开始与恢复完成调用 ID 相同，投影完成事件保留真实工具名 mcp_product-a-mcp_delete_data_source。未读取或输出原业务结果，未重放删除、改写事件或调用真实模型。以上验证元数据链路，不等同浏览器交互或完整专项/全量测试通过；需用户刷新重新打开会话验收显示，既有历史无需重新操作。

### Alert evaluation toolbar spacing (2026-10-31; pending packaging)

Wrapped the alert-center evaluation button in the existing run-traces-toolbar Space, matching the other operations tabs and restoring the existing 20px bottom margin before the table. No behavior, permissions or contracts changed. git diff --check passed; no pnpm, build, browser verification or deployment performed. User validation and packaging pending.
