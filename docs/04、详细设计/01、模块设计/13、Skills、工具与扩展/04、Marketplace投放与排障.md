# Marketplace 制品投放与排障

平台的 Marketplace 列表来自集成运行服务配置的制品目录。发布者签发文件，运维投放文件，平台管理员在网页上安装。

查找线上实例、容器挂载和模型制品目录时，参见[线上集成制品投放手册](../../../07、部署运维/04、线上集成制品投放手册.md)。

## 部署投放目录

Runner 由平台 Compose 管理。运维将签名成品复制到对应宿主目录的顶层。Compose 以只读方式将目录挂载到 Runner。

| 制品 | Compose 私有环境文件中的配置 | Linux 宿主目录示例 | Runner 容器内目录 |
| --- | --- | --- | --- |
| `*.toolpkg.json` | `INTEGRATION_TOOL_HOST_DIR` | `/srv/assistant/integrations/tools` | `/opt/assistant/integrations/tools` |
| `*.extensionpkg.json` | `INTEGRATION_EXTENSION_HOST_DIR` | `/srv/assistant/integrations/extensions` | `/opt/assistant/integrations/extensions` |

Docker Desktop 中打开 **Containers → 目标 Compose 项目 → integration-runner → Files** 可查看这两个目录。打开同一容器的 **Bind mounts** 查宿主机投放路径。本机容器为 `assistant-agents-integration-runner-1`。[Docker Desktop 查目录步骤](../../../07、部署运维/04、线上集成制品投放手册.md#在-docker-desktop-查看制品目录)

## 配置文件与加载方式

- 本机 Windows 启动脚本从主仓 `.data/integrations/runner-compose.env` 读取配置。
- 服务器由运维在原部署命令中追加 `--env-file <Runner 私有环境文件> -f deploy/compose/docker-compose.runner.yml`。例如可在服务器创建 `/etc/assistant/integration-runner.env`。
- 环境文件还需配置 `INTEGRATION_STATE_HOST_DIR`、签名公钥 `INTEGRATION_TRUST` 和共用服务凭据 `INTEGRATION_RUNNER_TOKEN`。容器内的 `INTEGRATION_TOOL_DIR` 和 `INTEGRATION_EXTENSION_DIR` 由覆盖文件设置。Agent Server 通过 Compose 内网连接 Runner。

[服务器配置、查目录与 Windows 迁移](../../../07、部署运维/04、线上集成制品投放手册.md#3-查工具与扩展制品目录)

## 扫描与安装

1. 运维在 Runner 的 `INTEGRATION_TRUST` 中配置受信发布者 ID 和 Ed25519 公钥。私钥由发布环境提供，签名覆盖清单、代码和图标。
2. 将成品复制到相应目录。管理员切换回对应页签或刷新整个页面，页面读取目录时触发扫描。Runner 检查顶层常规文件的后缀、签名、包类型和清单格式。
3. 在目录选择制品并确认安装。运行服务校验当前制品摘要和目录修订，使用隔离容器完成健康检查后激活，并持久化安装记录。已安装的同 ID 更高版本进入「可升级」。投放、安装和升级无需重启主服务。

运行服务通过受控接口与 Agent Server 通信。模型供应商制品使用自己的目录和加载机制。

## 共用扫描与安装机制

Runner 从两个部署目录读取签名制品，在非 root、无网络且无宿主挂载的隔离容器中执行。主服务通过受控接口发现和调用已安装工具。内网回调使用平台认证和会话属主校验，经过现有 Run 准入后进入会话。

签名包含清单、代码和图标。可选 PNG 最大 256 × 256 像素、32 KiB，清单最多五项标签。旧包可省略图标和标签，网页使用类型图标及默认标识。目录显示验签通过的公钥 ID。安装、升级和卸载按预期摘要及目录修订校验并持久化，失败的升级保留原版本。当前执行可结束，新调用使用已激活版本。

主服务以 `GET /api/v1/integrations` 向平台管理员提供独立包目录。

设计决策见 [ADR-107](../../../09、技术决策/09、ADR-107独立平台集成包.md)。

## 常见问题

| 现象 | 核对项 |
| --- | --- |
| 在 Agent Server 的 Files 页找不到工具和扩展 | 返回项目容器列表，打开 `integration-runner`，展开 `/opt/assistant/integrations` |
| 文件已复制，列表没有出现 | 检查对应目录的顶层、文件后缀、读取权限、发布者 ID、签名及清单。无效制品会被筛掉 |
| 能看到已安装包，待安装没有同名卡片 | 已安装同版本保留在已安装区域。发布更高版本后查看「可升级」 |
| 列表提示未配置或无法读取 | 检查后端的 Runner 地址和服务状态，核对两端的服务凭据一致，并检查 Runner 日志 |
| 装好后聊天里没有工具调用 | 确认方法已启用、模型支持工具调用，并发起新 Run 核对执行记录 |
| 装好后聊天里没有扩展消息 | 检查回调开关、内网入口、调用身份和会话归属，按回调返回的 Run ID 查会话结果 |

在主仓检查 Windows 本机运行服务状态：

```powershell
pwsh -File .\deploy\ops\manage-compose-services.ps1 -Action status -Service runner
```

- [部署配置与本机运行记录](../../../07、部署运维/01、部署与更新.md#独立工具包和扩展包)
- [Runner 扫描与生命周期源码](../../../../deploy/ops/integration-runner.mjs)
