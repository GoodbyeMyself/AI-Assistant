# 悬浮入口长按拖动与部署（2026-11-02）

## 按住立即拖动（最终交互，已部署）

按用户最新要求完全删除 300ms 定时器和 6px 阈值：pointerdown 立即捕获指针并显示 grabbing，任何非零位移直接跟随；没有移动的释放保留点击打开，移动后抑制点击。入口提示更新为“按住拖动位置”。回归验证按下立即进入拖动、1px 首次移动、快速连续位移、边界、点击及清理，1 项通过；iframe-bridge typecheck、整仓 lint、Embed build 和静态差异检查通过。未重新执行整仓 typecheck/全量测试或真实浏览器自动化。

沿用用户直接操作授权，定向替换 Embed 发行目录并仅更新 Embed，镜像 eeac5dbcbeb05c0025fe590a57a348f1d698f926440be451ed1431d636929002。verify-local 以及线上 HTML/Loader/拖动共享 chunk 哈希通过，旧 Embed 镜像确认无容器引用后删除。后端、Web、数据库及 MCP 未重启；release.json 保留全量包时间。实际手感待强制刷新宿主页面验收。下文长按/阈值实现为历史记录，不代表最终交互。

## 快速起拖修复（同日，已部署）

用户实测快速拖动失败，原因是此前长按前移动超过 6px 直接取消手势，并非防抖。修改为位移超过 6px 或长按 300ms 均进入拖动；首次触发即应用本次位移并取消长按定时器，保留点击抑制、边界和清理。事件/计时器替身回归增加快速起拖、连续大幅移动和定时器不重置位置断言，1 项通过。iframe-bridge typecheck、整仓 lint、Embed build 和 diff 检查通过；未重跑整仓 typecheck/全量测试，未执行真实浏览器自动化。

本轮沿用用户直接操作及部署授权，仅将 apps/assistant-embed/dist 构建替换 deploy/out/embed 并更新 Embed 容器，不重建 Web/后端或数据服务；整包 release.json 的 packedAt 保持原全量包时间，不代表此次定向更新。新镜像 b7bca2a0879ecb3174e4cb5ae35e48f979938006925c3511bb4dc8e7450f338b，旧 Embed 镜像无容器引用后已删除。verify-local、Embed HTML/Loader/其共享拖动 chunk 的线上哈希及匿名 sessions 401 均通过。真实手感待用户强制刷新整个宿主页面验收。

共享 iframe Loader 增加 300ms 长按拖动、grabbing 光标、视口边界限制、拖后点击抑制及取消/失焦/卸载清理。普通点击和键盘点击继续打开助手。位置仅保留在本页实例中，刷新恢复默认；助手面板锚点不随入口移动。无身份、协议、Context、Evidence 或权限变更，无新增 ADR。

用户明确授权本轮直接操作，临时覆盖 pnpm 需用户执行的限制；长期 AGENTS.md 规则未修改。实际 lint 通过；首次 typecheck 内构建因沙箱拒绝读取 ECharts 文件失败，沙箱外重跑 typecheck（包含完整 build）通过。新增 launcher-drag.test.mjs 使用事件和计时器替身，首次清理钩子顺序错误，修复后 1 项通过；不作为浏览器实测。pack:local 通过（含构建、生产依赖及 346 项便携链接校验）。构建包含 chunk 大小告警，打包包含既有废弃子依赖告警。未运行全量测试或真实模型/业务工具。

部署 packedAt=2026-11-02T09:48:33.637Z 发行包，仅 build/up --no-deps 更新 Web、Embed。镜像分别为 a0507f5cefd7520bb7df51267352bbb8f7332ad665a2d1373e243c749163ad19、2dbd35d4174bfc9286c2d76905086458ca5bda3f78d5623018401ee0d45f32ec。未重启后端、数据库、MCP 或业务服务，未改配置或数据。按仓库新规则不保留旧镜像，健康通过且确认无任何容器引用后删除两个旧前端镜像。

verify-local 通过；Web/Embed HTML 及入口 JS/CSS、assistant-loader.js 和其共享 src-CUe9NsJR.js HTTP SHA-256 均与发行包一致，两端 sessions 代理匿名请求 401，后端 healthy。首次仅检查 Loader 入口文本因代码拆分未找到实现而中止，确认导入的共享 chunk 包含拖动实现后再部署，该检查失败未切换容器。git diff --check 通过。

真实浏览器视觉与鼠标交互待用户刷新整个宿主页面后验收；短按、长按拖动、边界、松开不打开、键盘打开和缩放恢复仍需实测。宿主已加载的 Loader 不会热替换。
