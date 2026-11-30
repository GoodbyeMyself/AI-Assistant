# 平台账号配置说明

启用平台账号模式时，后端通过 [Compose 账号配置](../compose/docker-compose.accounts.yml) 读取本目录的 `config.json`。该文件使用标准 JSON，字段说明集中在这里。`config.json` 是本机私有配置，请只提交本说明。

## 平台登录与会话

| 字段 | 用途与填写规则 |
| --- | --- |
| `tenantId` | 平台账号所属的租户，必填，格式为 `platform:<标识>`。例如本机可用 `platform:local`。 |
| `browserOrigins` | 受信任的浏览器来源，必填，允许 1～20 项。每项填写协议、主机及必要的端口，例如 `https://assistant.example.test`，省略路径和末尾斜杠。`localhost` 和 `127.0.0.1` 是不同来源。 |
| `localHttp` | 默认为 `false`，使用 HTTPS。设为 `true` 时允许 `localhost` 和 `127.0.0.1` 使用 HTTP，平台会话 Cookie 也会省略 `Secure` 属性。仅用于本地开发。 |
| `sessionHours` | 平台登录会话有效期，默认 8 小时，允许 1～24 的整数。 |
| `businessCredentialHours` | 平台保存本人业务票证的有效期，默认 8 小时，允许 1～24 的整数。原业务系统仍按自身规则校验票证是否有效。 |

## 宿主票证接续

`hostGrantTargets` 默认为 `[]`。从可信业务宿主进入独立 Web 时，平台按下面的映射为当前用户接续本人业务票证。接续目标须为已启用的 `current-user` MCP 连接，每个目标只能配置一条映射。

| 字段 | 用途与填写规则 |
| --- | --- |
| `hostGrantTargets[].serverId` | 目标 MCP 连接的 ID，以平台中的实际连接 ID 为准。 |
| `hostGrantTargets[].issuerRef` | 可信宿主身份配置摘要。按 `endpoint`、`allowedOrigin`、`tenantId`、`idPath` 的顺序组成数组，对 `JSON.stringify` 的 UTF-8 结果计算 SHA-256 十六进制摘要。 |

具体步骤见[部署指南中的宿主票证接续](../README.md#业务助手打开独立-web-时接续本人业务票证)。

## 初始管理员

`bootstrapAdmin` 用于平台账号表为空时创建首个管理员。账号表已有记录后，管理员信息从数据库读取。

| 字段 | 用途与填写规则 |
| --- | --- |
| `bootstrapAdmin.username` | 登录用户名，3～64 个字符，以小写字母开头，可包含小写字母、数字、点、下划线和连字符。 |
| `bootstrapAdmin.displayName` | 页面显示名称，1～100 个字符。 |
| `bootstrapAdmin.passwordHash` | Scrypt 密码哈希，格式为 `scrypt-v1:<48 位十六进制盐>:<64 位十六进制摘要>`。填写哈希值。 |

完整的字段校验见[平台账号配置定义](../../apps/agent-server/src/modules/identity/accounts/config.ts)。
