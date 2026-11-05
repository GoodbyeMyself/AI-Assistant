# 一系统一 MCP 架构基线

## 项目目录与部署命名（2026-11-05，主仓 ADR-094，待验证/未部署）

所有独立 MCP 项目统一位于 `mcp/<系统名>`。Product A 源码为 `mcp/product-a`，包名保留 `@business-mcp/product-a`，Compose 服务、服务器展示名和平台连接目标为 `product-a`。构建产物为 `deploy/out/product-a`。现有命名卷与业务认证保持不变；旧连接通过主仓通用停服维护工具迁移，不硬编码产品路由、不建立跨仓包依赖。详细步骤见部署说明。

## 正常认证独立接入（2026-11-04，主仓 ADR-090，待验证/未部署）

Product A 工具发现、业务调用和可选审计使用正常业务 Bearer，经批准的原网关验证真实身份。取消平台签名发现令牌及写证明的强制要求；写调用只接受可选幂等键用于持久回执，原业务 API 校验最终权限，不声称 MCP 验证平台人工确认。平台仍强制自己的写确认。

脱敏审计正常校验业务管理员角色及来源租户，不接受平台独立签名。平台 admin 不自动获得业务管理员权限。MCP 本地审计索引秘密自动持久生成，不共享给平台；升级保留旧索引秘密，不删除或迁移历史。兼容旧环境变量仅用于本地索引，不再用于认证。当前只修改源码，新增/调整 Mock 测试待用户执行，未发布；两仓需协调更新，不能混用旧写签名协议。历史下文与本条冲突时以本条为准。

## 审计规则快照（2026-11-02，待验证/未部署；主仓 ADR-072）

Product A 每次配置脱敏处理的成功/阻止事件携带必填 policySnapshot：版本及规则 target/action/description 列表，从当时配置生成并随 SQLite record JSON 保存。字段规则、通用匹配规则和处理说明全部由本 MCP 定义；平台仅展示，不解释或执行规则。快照不含原始业务值，普通日志仍只写摘要与数量，规则声明不代表逐条命中。

用户明确不兼容旧记录，因此缺少快照即拒绝解析，不回填、不查询当前配置伪造历史；未删除或迁移现有数据。原管理员、租户、签名及访问审计不变，无业务工具/权限/Schema 变化。配套平台与 MCP 均需用户验证并发布，不能混用旧版消费者；两仓门禁尚未执行，未部署。

## Product A 配置目录调整（2026-10-27，待验证）

工具配置按服务目录和每工具一个 YAML 维护。加载器兼容根目录历史 YAML，支持一级服务目录，拒绝符号链接和更深目录；打包仍以逐文件固定摘要和完整文件清单审核，平台仍独立批准工具 Schema 与风险。仅拆分原始配置内容，不新增工具或改变业务权限。类型检查、测试及打包待用户执行。

## 真实 Product A 接入（2026-10-24，主仓 ADR-036）

当前目标为 Demo 仓替换后的治理业务工程；business 模式通过原网关 /api/auth-center/me 校验当前用户 JWT，
注册 tools/ 下四个微服务 YAML 的 22 个受治理 Tool（10 查询、8 新增/修改、4 删除；ADR-039），不注册旧 Mock。发现签名凭证只准发现、不准执行业务。
Schema 支持 successPath、数组包装和显式递归输出字段投影，移除连接地址、用户名与任务 configJson。
独立部署分组 assistant-mcp，仅包含 product-a；业务与平台分别为 assistant-product-a 和 assistant-agents。
旧 demo_ 配置已删除；旧四个 Mock Tool、client、service 和契约实现已从 Product A 移除；测试中的 Mock fetch 只用于安全及协议测试。
网关Java、MCP类型检查及测试、平台门禁和上轮真实工作台查询已通过；本轮补充真实路由导航联动验收。

## 本地 Docker HTTP 接入补充（2026-10-24）

对应主仓 ADR-031。Product A HTTP 服务新增显式 PRODUCT_A_MCP_ALLOWED_HOSTS 和 /health。
PRODUCT_A_LOCAL_DEMO=true 时必须配置至少 64 字符的 PRODUCT_A_MCP_DELEGATION_SECRET，
仅验证 60 秒以内、issuer=assistant-local、audience=product-a-mcp 的签名凭证。
主体与租户从验签后的 claims 恢复，discovery 用途不得执行业务 Tool；不允许 production 关闭 Bearer 校验。
这只用于 Mock 演示，尚未接入企业 IdP、真实业务网关 Token 或 Evidence 再鉴权。

用户运行 pnpm pack:product-a 生成 deploy/out/product-a，主仓本地编排器只复制该独立产物。
镜像不执行 pnpm、不包含模型密钥、不导入平台业务包。认证专项与 HTTP 容器验收待用户实际执行。

> 状态：V2.2 S1 implemented / validation pending
> 日期：2026-10-22
> 主决策：主仓 ADR-027 与 `22-V2.2-一系统一MCP架构.md`

## 1. 定位

本目录是多个业务 MCP 项目的开发根，而不是共享业务能力平台。一个 MCP 只服务一个业务系统，并独立
拥有业务 Schema、语义、权限、Evidence、原系统 API Client、部署和测试。

## 2. 目录规则

```text
Deep-Agents-AI-Assistant-MCP/
└─ mcp/product-a/       # 当前唯一维护的业务 MCP
```

禁止新建以下跨系统抽象：

- 共享 `domains/` 业务语义层；
- `servers/` 下的产品 Adapter/组合层；
- 统一 `capabilityId`、统一业务权限名或统一结果信封；
- Product A/B 共享 Provider 契约和业务结果等价测试；
- 一个 MCP 内动态路由多个业务系统。

纯技术代码只有在多个 MCP 出现真实复用、且确认不含业务语义后，才能通过新的架构决策抽取。

## 3. 单个 MCP 的职责

- 使用 MCP 原生 Tool 名称和严格输入/输出 Schema 描述当前系统能力。
- 从可信认证上下文恢复当前主体，拒绝 Tool 参数中的身份、权限、Token 和可信标记。
- 直接调用所属业务系统，由业务系统执行对象、行、列权限及脱敏。
- 定义当前系统自己的错误、partial 规则、Evidence 和 Prompt/Resource。
- 独立完成协议、Schema、安全、取消、超时、断连和部署测试。

不同 MCP 可以有完全不同的 Tool、参数、结果、单位和错误码。

当前仅维护 Product A，工具以其配置和发现结果为准。未来新增系统继续独立维护，不共享业务 Schema 或实现代码。

## 4. 平台交互契约

主平台只读取和治理 MCP 原生信息：Server 身份、Tool 名、JSON Schema、annotations 和平台通用风险
元数据。批准快照绑定 Server、Tool、Schema 摘要和风险。平台不读取 `capabilityId`、业务权限名称或
统一业务版本，也不把一个 MCP 的结果转换为另一个系统的结果。

## 5. 安全边界

- 生产使用 TLS Streamable HTTP；stdio 仅用于本地开发测试。
- 平台传输短期、audience-bound 委托凭证；凭证不进入 Tool 参数、URL、Prompt 或日志。
- MCP Tool 描述、Prompt、Resource 和业务返回均为不可信内容，不能授予权限或改变平台 Policy。
- Evidence 使用 opaque reference，并由产生它的 MCP/业务系统在读取时重新鉴权。
- 平台限制 Host、端口、DNS、重定向、代理、超时、响应大小和调用预算。

## 6. 测试门禁

每个 MCP 单独覆盖：

- initialize、`tools/list`、`tools/call`、结构化输出、取消、超时、断连和关闭；
- 输入/输出 Schema、Tool 列表变化和协议版本；
- 无认证、错 audience、过期凭证、身份参数注入、对象越权和字段泄漏；
- Evidence 重新鉴权、错误/日志凭证泄漏和 Tool 输出 Prompt Injection；
- 当前系统真实 API 的契约与故障测试。

平台单独覆盖连接批准、Schema 漂移、SSRF/TLS、凭证传输、预算、审计和 Tool Factory。不存在跨
Product A/B 的业务契约一致性门禁。
## A2UI 输入声明接入（2026-10-26，主仓 ADR-049）

Product A 的 create_data_source 在原生 inputSchema 中显式声明表单和中文字段标题。业务 Schema、必填校验、
授权与真实 API 仍属于本 MCP；平台只执行通用 A2UI 渲染和持久化交互。字段提交与写批准分开，
不通过 MCP 长请求等待用户，不新增业务 UI/Agent Loop，也不宣称实现标准 Elicitation。
该声明进入原有 Schema 摘要，需要重新发现与批准；测试、部署和真实浏览器验收均待用户执行。

## 移除 Product B 示例（2026-10-31）

按用户要求移除 Product B Mock 工单 MCP、专用脚本和锁文件 importer。当前仅维护 Product A；一系统一 MCP 原则不变，不修改 Product A 的认证、工具、Context 或 Evidence。未执行 pnpm，构建、类型检查和测试待用户验证；未操作已部署服务或平台连接批准。

## MCP 业务 Skill 首期（2026-10-31，主仓 ADR-063，待验证）

Product A 独占业务 Skill 内容与依赖声明，使用标准 Resources 承载 assistant-mcp-skills-v1 自有协议；不声明已实现官方 Skills 扩展。平台按部署批准的 Server/endpoint/catalogDigest 和当前用户身份读取，校验已批准的只读工具依赖后生成 Run 私有快照，交给官方 Deep Agents。平台不保存产品业务目录或解释业务语义，不授予权限、不替代 Evidence。目录迁移与详细接入见 mcp/product-a/docs/skills.md。所有 pnpm 与真实环境验收待用户执行，未部署。

## 工具内容目录简化（2026-10-31，待验证）

Product A 的 config/tools 已迁移为项目根 tools，与 skills 同级；下级微服务分组和全部 YAML 字节保持不变。测试、审核脚本、发行文件清单、打包复制与 Compose 的 PRODUCT_A_MCP_TOOLS_DIR 同步使用新目录。无工具 Schema、风险、授权或 Skill 协议变更；历史发行产物未手动修改，需用户重新验证并打包。

## MCP 审计快照更新及旧记录清理（2026-11-02）

用户反馈 MCP typecheck/test/pack 执行通过。独立更新 Product A MCP，新镜像 sha256:051b3e70015f868fc0317f54006957eaaf4879171474aa8075658b5e8482fcce，healthy。发行代码哈希匹配；平台/MCP 审计密钥及 audience 一致，仅输出比较结果。Codex 未运行 pnpm，未调用模型或业务工具，未修改业务、平台或数据库容器生命周期。

更新前平台 queued/running 为零，保留旧镜像和停止 MCP 后的数据复制恢复点 deploy/backups/before-audit-snapshot-20261102-105334（私有目录，9 文件/162841 字节，未恢复演练）。默认签名审计查询起初返回 403：111 条历史处理记录全部缺少 policySnapshot；新时间范围查询 200。

用户明确授权旧数据直接删除。使用 SQLite BEGIN IMMEDIATE 事务，仅删除 protection_events 中缺少 policySnapshot 的 111 条记录，删除前111/删除111/剩余0。未删除写入回执、访问审计或既有私有备份。随后默认短期签名审计查询 200/items=0，匿名 403，健康 200。运维主体 deployment-auth-diagnostic 的签名查询按现有规则记录访问。未展示密钥及审计正文，未降低校验、补造或迁移旧数据。沿用主仓 ADR-072，无新增权限或契约变更；真实登录页面与新业务记录仍待用户刷新验收。
