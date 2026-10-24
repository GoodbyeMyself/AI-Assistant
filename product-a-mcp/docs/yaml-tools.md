# Product A YAML 接口接入

## 当前真实业务部署（2026-10-24）

使用 config/tools/product-a.yaml 与 deploy/docker-compose.yml。PRODUCT_A_AUTH_MODE=business 时只注册五个真实查询，
详情见仓库 deploy/README.md；不再加载旧 demo_ 配置或 examples/mock。
response.successPath 可检查原接口业务成功标记；wrap 将列表包装为对象字段；project:true 按 outputSchema 递归保留批准字段。
project 默认 false，仍然执行严格输出校验；启用投影也不会凭空补齐缺失或类型错误的数据。
业务 Cookie 与 JWT 通过服务端可信上下文传递，不能写在 YAML、Tool 参数或 Prompt 中。
当前业务部署与文中早期普通示例分开；新 Schema/认证改动仍待用户执行 pnpm 门禁。

状态：实现完成，依赖安装、编译、测试和真实 API 验证待用户执行。

一次性安装和发布底座后，新增常规只读接口只需在部署配置目录增加一个 `.yaml` / `.yml` 文件并重启。
单文件可写多个 `tools`。现有四个代码 Tool 保留，同名注册失败，不覆盖。

## 部署

由用户执行 `pnpm install` 更新锁文件，然后执行 `pnpm typecheck`、`pnpm test`、`pnpm build`。
新增依赖为 `yaml@2.8.1`，锁文件未由 Codex 修改。

配置环境变量：

```text
PRODUCT_A_MCP_TOOLS_DIR=/etc/product-a/tools
PRODUCT_A_GATEWAY_BASE_URL=https://approved-product-a-gateway.example
```

将配置目录只读挂载到部署环境。配置不放凭证。无 TOOLS_DIR 时只注册原有 Tool。
配置在进程启动时读取；HTTP 每请求建 Server 时复用同一快照。变更后重启，再在平台批准新 Tool 和 Schema。
示例 `examples/tools/metadata.yaml` 未默认启用，路径及返回字段必须按真实 API 修订，不代表真实集成成功。

## 格式

参见示例。`version: 1`，`tools` 为数组；`risk` 必须为 `read`。
`request.method` 支持 GET 和 POST，POST 仅允许经部署审核确认的只读查询。
`pathParams`、`query`、`body` 都是“上游字段名: Tool 输入字段名”，不写 `input.` 前缀。
路径与 query 映射值只允许标量，body 可传对象与数组。可选 query/body 输入缺失时不发送。
`response.dataPath` 可选，只支持点分对象路径；缺省时校验整个响应。

Schema 为受限 JSON Schema：object、array、string、number、integer、boolean。
object 必须声明 properties 和 additionalProperties: false，可用 required；array 必须有 items，可用 maxItems；
string 可用 minLength/maxLength/enum；number/integer 可用 minimum/maximum。
未知关键字和不匹配类型的关键字均在启动时拒绝。暂不支持 $ref、format、nullable、组合 Schema 或脚本。
根输入/输出必须是对象，最大嵌套 8；默认字符串 10000 字符、数组 1000 项。

## 安全与边界

- 只调用环境变量指定的批准网关，配置不允许绝对 URL、自定义请求头或身份字段映射。生产要求 HTTPS。
- 只从认证结果恢复主体、租户、Token；配置 Tool 不使用 stdio Mock 身份回退，discovery 凭证不可执行。
- 原业务 API 必须最终检查对象/行/列权限并脱敏。readOnlyHint 不能使上游写接口变成只读，配置应由部署管理员审核。
- 禁止重定向，传递取消信号，15 秒总超时，响应最多 1 MiB，要求 application/json。
- 输出严格校验；额外字段会导致整体失败，不直接透出上游响应。错误只记录 Tool 名，不记录凭证、参数或原始响应。
- 不合成 Evidence；需要可信引用时由业务 API 返回并设计独立的再次鉴权读取能力。
- 不支持热更新、多接口编排、事务或任意表达式。网络出口/DNS 由部署限制到批准网关。

Mock 测试位于 tests/configured-tools.test.mjs，不替代真实 IdP、业务 API 与 Evidence 验证。
