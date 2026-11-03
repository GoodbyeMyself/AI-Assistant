# dev-host：本地助手调试壳

一个通用开发宿主，手动粘贴真实后端认可的 Bearer Token，调试现有悬浮助手和完整独立 Web 页面。无需启动 Product A 或登录业务前端。

## 当前调试方式：本地最新前端 + 已部署后端

`pnpm dev:host` 直接读取 Web、Embed、UI、SDK、Transport、Contracts 和 iframe bridge 源码并热更新；不从部署页面加载旧 UI，也不启动本地 agent-server，不使用模拟业务用户。共享 UI 样式监听已包含。API 继续代理至固定 ASSISTANT_API_TARGET，默认 http://127.0.0.1:3411（当前本机 Docker 部署）。连接其他已部署环境时由进程环境或根 .env 明确指定其真实地址，不能从页面输入任意代理目标。

```powershell
$env:ASSISTANT_API_TARGET="http://127.0.0.1:3411"
pnpm dev:host
```

访问 http://127.0.0.1:5314，粘贴真实业务 Token，打开“独立 Web”。Web 通过已部署后端的宿主交接接口建立普通平台会话与对应业务授权，再显示“我的 MCP 连接”；嵌入助手继续使用业务 Token。浏览器已有其他平台账号时明确选择身份，不静默关联管理员。缺少账号/宿主交接配置时显示明确错误，不隐藏成一个看似正常但缺功能的业务用户壳。

后端 platformAccounts.browserOrigins 必须明确批准实际本地来源（默认 http://127.0.0.1:5314，使用 localhost 时也需批准对应来源），不通过代理篡改 Origin 绕过校验。当前本机配置已追加5314/5173回环来源并重启原后端加载；未经批准来源仍拒绝。新增初始化脚本同步默认来源，不覆盖已有账号或密钥。

页面布局、图标、文案等纯前端修改无需打包部署；新增 API/数据库功能需要先更新已部署后端。2026-11-03 本次实际检查：现有后端已提供平台账号及宿主交接，但尚无 `/mcp/personal/connections`，因此最新个人 MCP 页面可以加载，其管理操作需后端升级，页面会显示明确版本提示。本记录不代表新增接口或真实 Token 浏览器交接已经验收。

## 目录结构

```text
dev-host/
├── src/  # 源码实现
│   ├── app/  # 调试页面组件与视图协调
│   │   ├── DevHost.tsx  # 身份验证、模式切换与 Context 编辑
│   │   └── WebPreview.tsx  # 独立 Web 预览与凭证握手
│   ├── auth/  # Token 格式规则与本地保存
│   │   ├── token-storage.ts  # 按后端地址隔离保存与读取
│   │   └── token.ts  # Token 规范化与格式拒绝规则
│   ├── bridge/  # 调试窗口间消息边界
│   │   └── frame-message.ts  # 来源、窗口、通道和类型校验
│   ├── context/  # 调试页面上下文
│   │   └── dev-context.ts  # 默认值与输入校验
│   ├── styles/  # 调试壳样式
│   │   └── app.css
│   ├── embed.ts
│   ├── main.tsx  # 调试宿主挂载入口
│   ├── vite-env.d.ts
│   └── web.tsx  # 独立 Web 预览挂载入口
├── dev.mjs
├── embed.html
├── index.html
├── package.json  # 包依赖与脚本
├── README.md  # 模块使用与职责说明
├── tsconfig.json  # 类型检查配置
├── vite.config.ts  # 开发代理与构建配置
└── web.html
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** 本地调试壳：根目录保留三个 HTML 对应的入口，app 负责页面组件与视图协调，auth 处理 Token 格式和保存，bridge 校验跨窗口凭证消息，context 维护调试上下文，styles 定义壳样式；不进入正式发行链。

## 启动

在主仓根目录执行（所有 pnpm 命令由开发者本人运行）：

```powershell
cd E:\Deep-Agents-AI-Assistant
pnpm install
pnpm build
$env:ASSISTANT_API_TARGET="http://127.0.0.1:3411"
pnpm dev:host
```

依赖和共享包构建产物已就绪时，日常只需最后两条命令。新 workspace 或 package.json 依赖变化后须重新 install。启动后访问 <http://127.0.0.1:5314>。

dev:host 同时启动 Vite 和共享 UI 的 Tailwind 样式监听，不需要另外运行 dev:styles、dev:embed 或 dev:web。修改共享 UI、SDK、iframe bridge、Embed 与 Web 源码会通过本地源码别名参与热更新。环境变量或代理配置变化需重启。

## 使用

1. 从实际业务环境获取平台认可的访问 Token，粘贴原始值或 `Bearer ...`，点击“验证并连接”。不要粘贴 Cookie 整行、模型 Key 或在聊天中发送 Token。
2. 壳通过真实 `/api/v1/identity` 验证身份，401/403 不会回退到 Mock 身份。
3. **悬浮助手**：直接复用正式 `mountIframeAssistant`，通过真实 `/api/v1/embed/tickets` 换取票据，在同源 embed.html 中运行现有 Embed Shell。
4. **独立 Web**：在隔离 iframe 中运行现有 App、会话和管理路由；使用 MemoryRouter 隔离宿主 URL。管理员入口与 API 权限仍依据真实后端身份，普通 Token 不授予管理权限。
   悬浮面板右上角的“打开独立助手”会在新标签页打开 `/?view=web`，默认选中独立 Web。验证成功的 Token 保存在当前站点 localStorage；新标签页自动读取并重新验证，无需再次粘贴。也可以点击壳顶部“独立 Web”直接切换。
5. 编辑并应用 Context，仅影响悬浮模式后续请求；已经运行的 ContextSnapshot 不变。导航请求仅记录，不执行未知业务路由。
   页面必须包含 `page.type`，例如默认的 `debug-page`；缺少它时现有服务端归一化会忽略整段 page。dev-host 会拒绝这类不完整页面。要与正式宿主比较同一个问题，请手动提供相同的真实页面 Context，并使用新会话；默认调试页面不等于正式业务页面，也不保证模型每次都会调用工具。
6. 点击“重新挂载”重新初始化视图；点击“清除”卸载视图并删除当前后端对应的本地 Token；整页刷新会自动恢复并验证保存值。清除会通知同站点其他 dev-host 标签页卸载视图，但不删除服务端会话，也不撤销已签发凭证。

## 配置

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| ASSISTANT_API_TARGET | http://127.0.0.1:3411 | 实际 Agent Server；允许配置可信 HTTP(S) 后端，不接受带用户名/密码、查询串或 fragment 的地址 |
| ASSISTANT_DEV_HOST_PORT | 5314 | 调试壳端口，只监听 127.0.0.1 |

API 地址也可来自主仓根目录 .env；不要将 Token 写入环境配置。后端必须按现有可信身份流程认可该 Token；壳不会把任意业务 Token 转换为有效平台身份。

## 凭证与发布边界

- 按用户明确要求，验证成功的 Token 保存在当前站点 localStorage，键按后端完整地址隔离，仅供本地开发。刷新和新标签页会自动读取并再次验证身份；身份返回 401/403 时删除保存值。Token 不写入 sessionStorage、Cookie、URL、源码或调试日志；密码框读取后清空。“清除”同时删除本地保存值，浏览器禁用存储时会提示并继续允许手动连接。
- 独立 Web 的凭证消息同时校验 origin、指定窗口、随机 channel 和消息类型；不使用通配符 targetOrigin。iframe 助手继续沿用原票据和桥接协议。
- API 仅代理到进程配置的固定后端，不提供任意目标转发入口；保留浏览器 Origin 供票据校验，不改写业务登录来源。开发壳只用于本机，不部署为公共 Token 代理。
- 手动配置 Token 不代替服务端鉴权。界面 Context、Mock 布局或本地菜单不构成授权；模型、MCP、会话、Evidence 与写审批继续来自真实后端。
- dev-host 为开发应用，打包后的页面禁用认证调试入口；正式 pack 脚本不打包该应用。实际 API 请求会读取/操作真实服务，请按原有业务流程操作。
- App 的 getAccessCredential 注入点先通过真实宿主交接建立平台会话；后续 Web 请求使用平台 Cookie，原业务 Token 不用于提升平台角色。正式 Web 仍使用平台账号或原宿主票证入口。

## 验证与排查

```powershell
pnpm lint
pnpm typecheck
pnpm build
pnpm test:dev-host
```

- 找不到 react-router-dom 等依赖：确认 package.json 更新后在根目录重新执行 pnpm install。
- 找不到共享包 dist：先执行 pnpm build。
- 无法验证身份：检查后端地址与 Token 有效期，观察身份接口的状态码；不要将 Token 贴到日志或聊天。
- 5314 被占用：停止原调试宿主，或设置 ASSISTANT_DEV_HOST_PORT 后重启。
- 直接打开 embed.html / web.html 无法认证：从 dev-host 首页操作，它们依赖父页面的可信握手。
- 凭证校验通过但工具失败：按真实后端权限、模型、MCP 配置排查，不将 Token 配置状态视为业务集成成功。

逻辑专项测试不代替真实 Token、浏览器热更新、iframe 握手和双端交互验收。
