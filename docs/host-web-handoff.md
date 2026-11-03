# 宿主身份关联与独立 Web 登录交接

> 后续修正（ADR-082，源码待验证/未部署）：补齐宿主对应 MCP 的业务授权接续。下文“不自动搬运/绑定”是旧阶段边界，当前实现以 [宿主 MCP 授权接续](./host-mcp-authorization.md) 为准。2026-11-03 11:55:48 发行包已发布蓝色主题，最新接续补丁尚未打包。

状态：2026-11-03 用户确认八项门禁并打包，宿主直接登录及新版登录布局已部署，对应 ADR-078。健康、平台登录/退出及资源一致性检查通过，真实宿主交接仍待验收；主按钮主题色补丁晚于打包，尚未发布。Codex 未执行 pnpm，详情见 [最新部署记录](./acceptance/evolution/host-direct-login-deployment-2026-11-03.md)。

历史部署：本机 01:27:21Z 发行包的健康、平台账号登录/退出、认证拒绝及资源一致性检查曾通过，详见 [旧部署记录](./acceptance/evolution/host-web-handoff-deployment-2026-11-03.md)。随后已更新为 02:51:06Z 的直接登录版本；Loader 的交接码格式不变。

## 使用流程

1. 部署已有平台账号，并配置可信 HTTP Profile 宿主身份提供方。独立 Web 的实际 Origin 必须在平台账号 browserOrigins 中明确批准；宿主继续使用原来受控的 Cookie/Bearer 身份与 API 代理。
2. 配套更新平台后端、Web、Embed/Loader。宿主原 ticketEndpoint 的 `/embed/tickets` 后缀会替换为 `/embed/web-tickets`，保留 `/assistant-api` 等代理前缀；代理须允许新接口。不支持该接口的旧部署只打开普通 Web 登录页，认证错误不会降级。
3. 在已登录的宿主助手点击“打开独立助手”。后端重新核验宿主身份，为批准的 Web Origin 签发最长五分钟的一次性交接码。新标签页被浏览器阻止时页面提示重新允许打开。
4. Web 自动核验并交换交接码，直接进入。首次进入事务创建 role=user、account_type=host 的独立平台用户和稳定宿主映射，不需要已有本地账号、平台密码或确认进入按钮。后续按可信来源/租户/主体复用同一用户，不按姓名或邮箱合并，也不继承宿主管理员角色。直接访问不带交接码的 Web 仍使用原平台密码登录。
5. 唯一需要选择的情况是浏览器已登录另一个有效平台账号：可明确切换到宿主身份，或继续当前账号。若当前为本地账号且宿主未关联其他本地账号，还可主动选择“关联到当前账号”，再次确认后建立可选关联。不会自动把宿主关联到浏览器已有的 admin。
6. “我的 MCP 连接”显示直接登录或可选本地关联状态。本地关联可解除，撤销该本地账号全部平台会话，并回到原独立宿主用户；历史与 MCP 绑定不合并。独立宿主用户的身份映射不能删除重建，只能退出登录或由管理员停用，避免绕过停用和丢失历史。

## 身份和授权边界

关联键由可信身份提供方指纹（endpoint、allowedOrigin、tenantId、idPath）、业务租户和稳定主体 ID 计算，不使用显示名称、客户端 Context 或未经验证的 JWT claims。一个宿主身份对应一个稳定的原始宿主用户，可选关联只改变当前登录目标；同一平台账号在当前提供方下最多关联一个宿主身份。已关联其他本地账号时不能直接改绑。原始宿主用户或当前目标账号停用时拒绝进入，也不能通过可选关联绕过原始用户停用。

平台角色始终来自平台账号数据库；宿主的角色和权限不会写入平台账号。关联是一个额外的平台登录方式，关联具有管理员权限的平台账号时应按登录方式管理。改密/重置使现有平台会话和业务 MCP 绑定失效，但不会删除已关联的宿主登录方式；如需撤销该登录方式，必须解除关联。停用平台账号会拒绝宿主交接登录。

宿主用户没有本地密码，password_hash 存入不可用于密码验证的 host-only 标记；密码登录始终拒绝该类型，并使用既有 dummy scrypt 路径处理验证，管理员重置和用户修改密码也不能把它变成本地账号。账号管理显示登录类型，平台密码菜单对宿主用户禁用。自动创建与管理员创建共用现有 500 账号上限和创建事务锁；并发首登只创建一个用户。账号、映射、会话与审计同事务提交，失败整体回滚。

新增幂等增量迁移模块 migrations/20261103-host-direct-login.ts：platform_accounts 增加 account_type（默认 local，保留旧账号）；platform_host_identities 增加可空 home_account_id 外键，保留旧显式关联，不反向合并或重标历史。迁移随原初始化执行，无人工改线上表；上述两字段已随 02:51:06Z 发行包部署应用。字段承载认证语义和历史归属，部署失败保留字段、通过后续前向修正恢复，不删除字段或账号来回退。

宿主凭证只用于重新核验宿主身份，不进入 URL、Prompt、Tool 参数、持久事件或本关联表。交接码是随机 256 位值，仅经 URL Fragment 交付；Web 模块初始化立即清除 Fragment，只在当前页面内存保留，不写 localStorage/sessionStorage。后端只保存码摘要与原有提供方签发的短期内存凭证；有界最多 2000 个有效交接，进程重启后失效。读码须匹配签发时批准的 Origin，并满足平台原有 Origin、CSRF 头和速率限制。

交接登录在事务前消费交接码，失败也不重复使用；账号关联、账号状态/当前会话校验、新会话和审计在 PostgreSQL 事务中完成。关联/交接/解除使用相同事务锁串行化；并发重放最多一个请求进入登录事务。Web 初始化复用同一次登录 Promise，避免 React StrictMode 或重挂载重复提交一次性码。只有已经核验的交接登录可替换过期平台 Cookie，普通 API 的失效 Cookie 仍拒绝且不降级。数据库只保存平台会话摘要，Cookie 沿用 HttpOnly、SameSite=Strict、生产 Secure 与现有会话数量上限。已关联提供方配置改变后不会自动复用旧关联。

平台登录与业务 MCP 授权继续分开。进入 Web 使用该平台用户原有的按连接授权；没有绑定 MCP-A 时仍须在“我的 MCP 连接”显式绑定。本阶段不自动搬运宿主 Token 到 MCP 绑定、不改变现有嵌入助手的业务主体、不迁移其旧聊天、附件、预算或 Evidence。解除宿主登录关联不会删除独立的 MCP 绑定，也不退出原宿主系统。

同一平台账号在 Web 中的会话归属保持一致；嵌入助手与 Web 共用平台主体、自动授予宿主 MCP 授权、多身份提供方入口选择、OAuth/刷新、第三方票证和高德兼容属于后续阶段。不能将本阶段描述为全部多入口身份统一完成。

## API

- POST `/api/v1/embed/web-tickets`：现有宿主认证，body `{targetOrigin}`；不接受平台 Cookie 代替宿主身份。
- POST `/api/v1/auth/host-handoff`：body `{ticket, action}`，action 为 inspect / exchange / switch / link；必须来自签发目标 Origin 且带 `X-Platform-Request: 1`。inspect 返回 conflict/canLink 供选择，不消费码；exchange 自动创建或复用宿主用户；switch 为显式切换，link 另须有效本地账号 Cookie 与用户明确确认。
- GET `/api/v1/auth/host-identity`：当前平台账号在当前提供方下的关联名称，不返回宿主凭证或稳定 ID。
- DELETE `/api/v1/auth/host-identity`：有效平台 Cookie、Origin 与 CSRF 头，解除可选本地关联、恢复原宿主登录目标并退出相关账号会话。仅有原始宿主映射时拒绝删除。GET 在名称外返回 canUnlink。
- GET `/api/v1/auth/session`、GET `/api/v1/auth/users` 增加 accountType=local|host，用于显示实际登录方式，不返回密码标记或哈希。
- GET `/api/v1/auth/config`：增加 hostHandoff 布尔值；仅已启用平台账号且配置受支持 HTTP Profile 提供方时开启交接。

## 待用户验证

以下为用户已确认通过的直接登录及登录页门禁清单；Codex 未执行任何 pnpm 或替代运行测试/类型检查/构建。晚于打包的主题色补丁需用户另行重跑 typecheck、lint、build、pack:local 后发布：

```sh
pnpm lint
pnpm typecheck
pnpm test:platform-accounts
pnpm test:identity-http
pnpm test:mcp-1
pnpm test:transport
pnpm test:ag-ui-host-action
pnpm build
```

账号专项加入 Mock 认证/存储/HTTP 和浏览器边界用例：首次关联、已关联免密码登录、重放/并发、过期、来源及 CSRF 拒绝、账号冲突/停用、宿主撤销、提供方隔离、片段清除、代理路径及不泄露 Token。Mock 存储用例不证明真实数据库事务正确。

原有可选真实 PostgreSQL 专项补充关联唯一性、冲突回滚、单次消费、平台角色不继承、解除后会话失效及旧交接拒绝。仍只允许空的专用 `*_accounts_test` 数据库，需用户安全设置 `PLATFORM_ACCOUNTS_TEST_DATABASE_URL`；不配置即跳过，不能宣称数据库已验证。宿主身份仍为 Mock，不冒充真实系统集成。

本次增加 Mock 和可选 PostgreSQL 回归：首次直接创建普通宿主用户、稳定复用、密码登录/重置/改密拒绝、停用不重建、账号上限、并发首次进入、不同提供方隔离、可选关联与解除回到原用户，以及 Web 直接交换/StrictMode 单次消费和冲突才暂停。专项入口按用户反馈记录通过，但未获取条件分支的详细日志，不能单独认定 PostgreSQL 分支实际执行。

浏览器还需实测：无平台 Cookie 的首次进入不显示密码/确认页、第二次直接进入、单独打开 Web 仍可本地登录、已登录不同账号时的选择、可选关联/解除不合并历史、过期 Cookie、停用后重新进入、弹窗阻止、真实宿主代理及跨站导航后同源 Cookie。MCP 未绑定时仍拒绝其业务调用。直接登录版本已部署，主题色补丁尚未发布；未调用真实模型/业务工具。
