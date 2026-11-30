# 宿主身份配置

这两份文件用于从已登录的业务系统打开助手时核验当前用户。部署时在现有 Docker Compose 命令的 `up` 前追加 `-f deploy/host-identity/compose.yml`，并以 `deploy` 为 Compose 项目目录。 [部署指南](../README.md#按需接入业务宿主身份)

## identity.json

后端读取这份 JSON，调用可信业务接口核验用户，并从接口响应提取用户资料和账号状态。

| 字段 | 作用与填写规则 |
| --- | --- |
| `endpoint` | 必填。后端调用的业务用户资料接口完整 URL。 |
| `allowedOrigin` | 必填。身份接口的来源，填写协议、主机和必要的端口，必须与 `endpoint` 的 Origin 完全一致。 |
| `cookieName` | 必填。通过 Cookie 认证时读取的业务票证名称，可包含字母、数字和下划线。填写名称即可。 |
| `tenantId` | 必填。该业务身份所属的租户标识。 |
| `idPath` | 必填。接口响应中用户 ID 的字段路径，例如 `data.id`。 |
| `displayNamePath` | 必填。接口响应中用户显示名的字段路径。 |
| `statusPath` | 必填。接口响应中账号状态的字段路径。 |
| `activeStatus` | 必填。账号启用时状态字段应返回的值，后端按原值精确比较。 |
| `localHttp` | 默认 `false`，要求使用 HTTPS。部署的用户资料接口使用受信 Docker 内部 HTTP 地址时显式设为 `true`。 |
| `browserOrigins` | 默认空数组。列出允许发起 Cookie 认证的额外浏览器来源，每项填写协议、主机和必要的端口。 |
| `configVersion` | 可省略，后端默认使用配置版本 `2`。 |

字段格式与校验规则见[身份配置定义](../../apps/agent-server/src/modules/identity/business-profile-config.ts)。

## compose.yml

启用宿主接入时，Compose 将身份文件只读挂载给 Agent Server，并配置嵌入助手接受的浏览器来源。

| 字段 | 作用 |
| --- | --- |
| `agent-server.environment.IDENTITY_HTTP_CONFIG_FILE` | 后端在容器内读取的身份 JSON 路径，与挂载的 `target` 对应。 |
| `agent-server.volumes[].source` | Docker 宿主机上的文件路径。相对路径以 `deploy/` 为基准。 |
| `agent-server.volumes[].type` 和 `target` | `bind` 表示直接挂载宿主机文件，`target` 是容器内路径。 |
| `agent-server.volumes[].read_only` | 设为 `true` 时，容器只能读取配置文件。 |
| `agent-server.volumes[].bind.create_host_path` | 设为 `false` 时，源文件缺失会报错。 |
| `assistant-embed.environment.ASSISTANT_HOST_ORIGIN` | 业务用户在浏览器中打开宿主页面的 Origin，用于嵌入助手资源的跨源响应。 |
| `assistant-embed.environment.FRAME_ANCESTORS` | 浏览器允许嵌入助手 iframe 的页面来源。 |

自动接续本人 MCP 业务票证还需在平台账号配置中设置 `hostGrantTargets`，并在 MCP 管理页批准和启用对应的「当前用户」连接。 [票证接续说明](../README.md#业务助手打开独立-web-时接续本人业务票证)
