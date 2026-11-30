# 企业助手桌面客户端

Windows/macOS 薄 Electron 壳，在线加载现有独立 Web，不内置 Agent Server、模型或业务 MCP。首次启动在本机配置页输入部署方提供的 HTTPS 平台 Origin，例如 `https://assistant.example.com`；不支持子路径部署、查询参数或地址中的账号密码。

## 开发与使用

在主仓执行 `pnpm install` 后运行：

```bash
pnpm dev:desktop
```

该命令准备精确版本 Electron 二进制、构建并启动。首次可能下载运行时。安装版默认只接受 HTTPS；连接本机 `http://127.0.0.1:8080` 时须自行勾选「允许本机 HTTP 调试」，仅支持 `127.0.0.1`/`localhost`，不放行局域网或远程 HTTP。地址与开关保存在本机并在下次启动恢复。源码开发也可通过环境显式配置回环 HTTP：

```bash
ASSISTANT_DESKTOP_URL=http://127.0.0.1:8080 pnpm dev:desktop
```

Windows PowerShell 使用 `$env:ASSISTANT_DESKTOP_URL="http://127.0.0.1:8080"` 后执行相同命令。未配置时进入设置页，无模拟身份回退。

通过应用菜单修改平台或清除本机登录状态。切换目标需确认并清理旧平台本机会话，不删除服务端数据。Windows 关窗退出，macOS 关窗保留应用，Dock 可重新打开；退出不会主动取消服务端 Run，未发送草稿可能丢失。

## 验证与打包

```bash
pnpm test:desktop
pnpm test:desktop:electron
pnpm test:architecture
pnpm --filter @assistant/assistant-desktop typecheck
pnpm --filter @assistant/assistant-desktop build
pnpm pack:desktop mac-arm64
pnpm pack:desktop mac-x64
pnpm pack:desktop win-x64
```

`test:desktop` 为无界面纯规则测试，接入根测试。`test:desktop:electron` 单独启动真实 Electron 隔离夹具，使用 tests 注入的临时目录和本机合成页面；需要可运行桌面进程的环境，不代表真实平台登录/MCP 验收。

pack 只消费已有 dist，不自动 build/rebuild、签名、公证或发布。macOS 目标需 macOS 构建机；Windows 安装器正式验证需 Windows 主机。支持 `--dir` 只生成应用目录。产物位于 `deploy/out/desktop/<target>`，当前为未签名测试用途；正式发行的签名、公证和可信分发待落实。首版手动安装更新。

## 实现边界

- `src/main.ts`：配置读写、窗口、菜单、会话、导航与下载装配。
- `src/policy.ts`：地址、导航及下载来源规则。
- `src/settings-preload.cts`：仅本地设置页的读取/保存地址接口；远程窗口无 preload/IPC/Node。
- `src/settings-renderer.ts`、`settings.html`：本地连接页，不输入平台密码、Token 或模型 Key。
- `assets/icon.png`：由现有 Web `assistant-icon.svg` 渲染，沿用原品牌图案。

会话使用按 Origin 隔离的 Chromium 持久分区，不共享系统浏览器 Cookie。清除本机数据不撤销其他设备会话；卸载不承诺自动删除用户目录。附件和轨迹导出沿用 Web 鉴权与 Blob 下载，并核验用户手势、发起来源和每一跳，使用系统保存对话框，不自动打开文件。

平台账号、业务授权、Context/Evidence、服务端审计与 Deep Agents 运行保持原链路。最低上游系统基线为 Windows 10+、macOS 13+，实际验证范围以[实施与验收](../../docs/04、详细设计/01、模块设计/14、桌面客户端/03、桌面客户端实施与验收.md)为准。需求与设计分别见[DESKTOP-01](../../docs/04、详细设计/01、模块设计/14、桌面客户端/01、桌面客户端需求.md)和[技术设计](../../docs/04、详细设计/01、模块设计/14、桌面客户端/02、桌面客户端设计.md)。
