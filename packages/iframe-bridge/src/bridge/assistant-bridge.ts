/** iframe 内助手侧 postMessage 桥接：loaded 信号、hello 消费与宿主指令响应。 */

import type { RawHostContext } from "@assistant/context";
import { hostNavigationActionSchema, type HostNavigationAction } from "@assistant/contracts";

import { createBridgeEnvelope } from "../protocol/envelope.js";
import { parseTrustedBridgeEvent } from "../protocol/parse.js";
import type { BridgeMessage } from "../protocol/schema.js";

/**
 * iframe 内助手侧桥接：启动时主动 `assistant.loaded`，完成 `host.hello` 后回复 `assistant.ready`。
 */
export function createIframeAssistantBridge(options: {
    hostWindow: Window;
    hostOrigin: string;
    channelId: string;
    onHello: (ticket: string, context: RawHostContext) => void | Promise<void>;
    onContext: (context: RawHostContext) => void;
    onOpen?: () => void;
    onClose?: () => void;
    onError?: (error: unknown) => void;
}) {
    const seenRequestIds = new Set<string>();

    /** 向父窗口（宿主）投递桥接消息。 */
    const send = (message: BridgeMessage) =>
        options.hostWindow.postMessage(message, options.hostOrigin);

    /** 解析宿主 postMessage，去重后处理 hello / context / open / close。 */
    const listener = (event: MessageEvent) => {
        const message = parseTrustedBridgeEvent(event, {
            origin: options.hostOrigin,
            source: options.hostWindow,
            channelId: options.channelId,
        });
        if (message === undefined) return;
        if (seenRequestIds.has(message.requestId)) return;
        seenRequestIds.add(message.requestId);

        if (message.type === "host.hello") {
            // ticket 与 context 应用层消费成功后才宣告 ready；失败则回 assistant.error。
            void Promise.resolve(options.onHello(message.payload.ticket, message.payload.context))
                .then(() =>
                    send({
                        ...createBridgeEnvelope(options.channelId),
                        type: "assistant.ready",
                        payload: {},
                    }),
                )
                .catch((error: unknown) => {
                    options.onError?.(error);
                    send({
                        ...createBridgeEnvelope(options.channelId),
                        type: "assistant.error",
                        payload: {
                            code: "BOOTSTRAP_FAILED",
                            message: "Assistant bootstrap failed.",
                        },
                    });
                });
        }

        if (message.type === "host.context") options.onContext(message.payload);
        if (message.type === "host.open") options.onOpen?.();
        if (message.type === "host.close") options.onClose?.();
    };

    return {
        /** 监听宿主消息并发送 `assistant.loaded` 触发 host.hello。 */
        start() {
            window.addEventListener("message", listener);
            send({
                ...createBridgeEnvelope(options.channelId),
                type: "assistant.loaded",
                payload: {},
            });
        },

        /** 同步 iframe 内 overlay 状态，供宿主隐藏关闭按钮等 chrome。 */
        setOverlayOpen(open: boolean) {
            send({
                ...createBridgeEnvelope(options.channelId),
                type: "assistant.overlay",
                payload: { open },
            });
        },

        /** 请求宿主执行经 Schema 校验的导航类动作（权限由宿主 allowlist 决定）。 */
        requestHostAction(action: HostNavigationAction) {
            send({
                ...createBridgeEnvelope(options.channelId),
                type: "assistant.host-action",
                payload: hostNavigationActionSchema.parse(action),
            });
        },

        /** 通知宿主重新发放 ticket 并发送 host.hello（例如会话失效后）。 */
        requestBootstrap() {
            send({
                ...createBridgeEnvelope(options.channelId),
                type: "assistant.bootstrap-required",
                payload: {},
            });
        },

        /** 移除 message 监听。 */
        destroy() {
            window.removeEventListener("message", listener);
        },
    };
}
