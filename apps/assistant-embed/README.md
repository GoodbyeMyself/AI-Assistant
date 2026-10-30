# Assistant Embed

运行在 iframe 内的 React 助手页面。它通过安全 Bridge 接收宿主上下文，用一次性票据换取短期凭证，并复用 Assistant SDK、Transport 与 Shared Chat Core。

## 页面结构

- inline + panel 形态复用 Shared Chat Core，提供会话列表、模型、附件、表单/审批与来源查看。
- 中间消息区独立滚动。
- 输入区固定在容器底部。

## 运行配置

Vite 开发服务支持以下环境变量：

- `ASSISTANT_EMBED_PORT`：iframe 页面端口，默认 5315。
- `ASSISTANT_API_TARGET`：Agent Server 代理目标，默认 http://127.0.0.1:3310。
- `ASSISTANT_HOST_ORIGIN`：开发 CSP 允许的宿主 Origin，默认 http://127.0.0.1:5314。

这些值从进程环境读取，需按实际服务设置；不是 Docker 本地部署的 5511/3411 端口。通用 Token 调试推荐 [dev-host](../dev-host/README.md)，它直接复用本入口，无需另外启动 Embed Vite。

构建同时生成 iframe 页面和 `assistant-loader.js`。开发请求 `/assistant-loader.js` 映射到 `src/host-loader.ts`。

## 安全边界

URL 只携带宿主 Origin 和随机 channelId，不携带 API Key 或长期业务 Token。消息必须通过 Origin、source、channelId、requestId 和协议版本校验。

401 可经桥接请求新票据；直接打开页面且缺少可信宿主参数时不会建立会话。生产 frame-ancestors 由 Nginx 配置，附件下载依赖宿主 iframe 的 allow-downloads。

## 验证

```bash
pnpm --filter @assistant/assistant-embed build
pnpm --filter @assistant/assistant-embed typecheck
pnpm test:ag-ui-host-action
```

命令由用户在主仓根目录执行。首次开发先构建共享包；修改共享组件 Tailwind 类需运行 UI 的 dev:styles，dev-host 已自动启动监听。真实票据握手和双端交互需单独验收。
