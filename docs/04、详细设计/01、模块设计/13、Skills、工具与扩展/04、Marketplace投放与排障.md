# Marketplace 制品投放与排障

平台的 Marketplace 列表来自集成运行服务配置的制品目录。发布者签发文件，运维投放文件，平台管理员在网页上安装。

## 部署投放目录

部署方在 **集成运行服务 Runner** 的环境中配置两个制品目录。Runner 启动时要求提供这两个变量，实际扫描路径以目标环境的部署配置为准。

| 制品 | Runner 环境项 | Linux 部署路径示例 | 页面入口 |
| --- | --- | --- | --- |
| `*.toolpkg.json` | `INTEGRATION_TOOL_DIR` | `/srv/assistant/integrations/tools` | 集成 → 工具 → 待安装 |
| `*.extensionpkg.json` | `INTEGRATION_EXTENSION_DIR` | `/srv/assistant/integrations/extensions` | 集成 → 扩展 → 从 Marketplace 安装 |

运维将发布仓 `dist/` 中生成的签名成品复制到对应部署目录的顶层。Runner 如果在容器内运行，运维投放到宿主机挂载源，环境变量填写 Runner 容器内的挂载路径。候选目录对 Runner 可读即可。

## 本机调试示例

当前 Windows 部署读取主仓 `.data\integrations\runner.env`。

| 制品 | Runner 环境项 | 本机目录 | 页面入口 |
| --- | --- | --- | --- |
| `*.toolpkg.json` | `INTEGRATION_TOOL_DIR` | `E:\Deep-Agents-AI-Assistant\.data\integrations\tools` | 集成 → 工具 → 待安装 |
| `*.extensionpkg.json` | `INTEGRATION_EXTENSION_DIR` | `E:\Deep-Agents-AI-Assistant\.data\integrations\extensions` | 集成 → 扩展 → 从 Marketplace 安装 |

本机已按各自指南签发相应版本时，可在 Windows 执行：

```powershell
Copy-Item -LiteralPath 'E:\Deep-Agents-AI-Assistant-Tools\dist\json-utilities-1.0.0.toolpkg.json' -Destination 'E:\Deep-Agents-AI-Assistant\.data\integrations\tools'
Copy-Item -LiteralPath 'E:\Deep-Agents-AI-Assistant-Extensions\dist\internal-message-1.1.0.extensionpkg.json' -Destination 'E:\Deep-Agents-AI-Assistant\.data\integrations\extensions'
```

示例使用仓库当前样例版本。发布新版本时按实际生成的文件名投放。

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
| 文件已复制，列表没有出现 | 检查对应目录的顶层、文件后缀、读取权限、发布者 ID、签名及清单。无效制品会被筛掉 |
| 能看到已安装包，待安装没有同名卡片 | 已安装同版本保留在已安装区域。发布更高版本后查看「可升级」 |
| 列表提示未配置或无法读取 | 检查后端的 Runner 地址和服务状态，核对两端的服务凭据一致，并检查 Runner 日志 |
| 装好后聊天里没有工具调用 | 确认方法已启用、模型支持工具调用，并发起新 Run 核对执行记录 |
| 装好后聊天里没有扩展消息 | 检查回调开关、内网入口、调用身份和会话归属，按回调返回的 Run ID 查会话结果 |

在主仓检查 Windows 本机运行服务状态：

```powershell
pwsh -File .\deploy\ops\manage-integration-runner.ps1 -Action status
```

- [部署配置与本机运行记录](../../../07、部署运维/01、部署与更新.md#独立工具包和扩展包)
- [Runner 扫描与生命周期源码](../../../../deploy/ops/integration-runner.mjs)
