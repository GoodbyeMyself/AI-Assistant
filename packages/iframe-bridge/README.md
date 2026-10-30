# iframe Bridge

宿主页面与跨 Origin iframe 助手之间的版本化 `postMessage` 协议实现。

包名：`@assistant/iframe-bridge`。

## 目录结构

```text
iframe-bridge/
├── src/  # 源码实现
│   ├── bridge/  # 宿主与 iframe 双向桥
│   │   ├── assistant-bridge.ts
│   │   └── host-bridge.ts
│   ├── host/  # 宿主接入与挂载
│   │   ├── brand-icon.ts
│   │   ├── constants.ts
│   │   ├── embed-ticket.ts
│   │   ├── launcher.ts
│   │   ├── loader-styles.ts
│   │   ├── mount-iframe-assistant.ts
│   │   ├── panel-resize.ts
│   │   └── types.ts
│   ├── protocol/  # 消息常量、信封与校验
│   │   ├── constants.ts
│   │   ├── envelope.ts
│   │   ├── parse.ts
│   │   └── schema.ts
│   └── index.ts  # 公共导出入口
├── package.json  # 包依赖与脚本
├── README.md  # 模块使用与职责说明
├── tsconfig.build.json  # 构建配置
└── tsconfig.json  # 类型检查配置
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** 跨来源接入层：protocol 校验消息信封，bridge 协调宿主和 iframe 通信，host 管理票据、悬浮入口、面板与挂载生命周期。

## 协议能力

- iframe 主动发送 `assistant.loaded`，避免错过快速加载事件。
- Host 使用一次性票据和初始 Context 完成 hello 握手。
- 支持 Context 更新、打开、关闭、ready、错误事件和受控 Host Action 回传。
- 使用 requestId 防止重复消息处理。
- 凭证失效时支持重新 bootstrap 申请票据；Loader 的 iframe sandbox 允许用户主动下载附件，不开放原生表单导航。

## 主要导出

| 导出 | 说明 |
| --- | --- |
| `createIframeHostBridge` / `createIframeAssistantBridge` | 低层桥接，供自定义 iframe 集成。 |
| `mountIframeAssistant` | 浮层 + 票据 + 桥接的一站式挂载。 |
| `parseTrustedBridgeEvent`、`bridgeMessageSchema` | 消息校验与类型。 |
| `BRIDGE_PROTOCOL`、`BRIDGE_VERSION` | 协议标识。 |
| `ASSISTANT_CONTEXT_EVENT` | 宿主 `CustomEvent` 更新 Context 的事件名。 |
| `ASSISTANT_HOST_ACTION_EVENT` | 宿主接收已校验 `host.navigate` 动作的事件名。 |

## 安全校验

所有消息必须同时匹配 Origin、`event.source`、channelId、协议版本和 Zod Schema。不得在 URL 或消息中发送模型 Key、长期业务 Token 或未过滤权限数据。

`assistant.host-action` 只接受不透明 target，不接受 URL、路径、HTML 或脚本。宿主必须再用自己的
allowlist 映射 target；未知 target 忽略，动作本身不构成授权。

## 验证

```bash
pnpm --filter @assistant/iframe-bridge build
pnpm --filter @assistant/iframe-bridge typecheck
pnpm test:ag-ui-host-action
```

命令由用户在主仓根目录执行。本包没有独立 test 脚本；宿主动作与桥接校验由根目录专项覆盖。
