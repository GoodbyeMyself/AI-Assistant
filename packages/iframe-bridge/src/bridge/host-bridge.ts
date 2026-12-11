/** 业务宿主侧 postMessage 桥接：握手、上下文推送与 iframe 生命周期指令。 */

import { rawHostContextSchema, type RawHostContext } from "@assistant/context";
import type { HostNavigationAction } from "@assistant/contracts";

import { createBridgeEnvelope } from "../protocol/envelope.js";
import { parseTrustedBridgeEvent } from "../protocol/parse.js";
import type { BridgeMessage } from "../protocol/schema.js";

/**
 * 宿主侧桥接：在收到 `assistant.loaded` 或 iframe `load` 后发送 `host.hello`；
 * 用 `requestId` 去重，避免重复处理同一条 postMessage。
 */
export function createIframeHostBridge(options: {
    iframe: HTMLIFrameElement;
    targetOrigin: string;
    channelId: string;
    getTicket: () => string | Promise<string>;
    getContext: () => RawHostContext | Promise<RawHostContext>;
    onReady?: () => void;
    onOverlayChange?: (open: boolean) => void;
    onHostAction?: (action: HostNavigationAction) => void;
    onError?: (error: { code: string; message: string }) => void;
}) {
    let started = false;
    let helloSent = false;
    const seenRequestIds = new Set<string>();

    /** 向 iframe 内容窗口投递已校验的桥接消息。 */
    const send = (message: BridgeMessage) =>
        options.iframe.contentWindow?.postMessage(message, options.targetOrigin);

    /** 发送一次 `host.hello`（embed ticket + 初始 Context）；重复调用会被 helloSent 短路。 */
    const hello = async () => {
        if (helloSent) return;
        helloSent = true;

        send({
            ...createBridgeEnvelope(options.channelId),
            type: "host.hello",
            payload: {
                ticket: await options.getTicket(),
                context: rawHostContextSchema.parse(await options.getContext()),
            },
        });
    };

    /** 触发握手；失败时重置 helloSent 并上报 BOOTSTRAP_FAILED。 */
    const requestHello = () => {
        void hello().catch(() => {
            helloSent = false;
            options.onError?.({ code: "BOOTSTRAP_FAILED", message: "Assistant bootstrap failed." });
        });
    };

    /** 处理 iframe 侧 postMessage：去重后按 type 分发回调。 */
    const listener = (event: MessageEvent) => {
        const message = parseTrustedBridgeEvent(event, {
            origin: options.targetOrigin,
            source: options.iframe.contentWindow,
            channelId: options.channelId,
        });

        // 同一 requestId 只处理一次，避免重放或重复监听导致重复 bootstrap。
        if (message !== undefined && seenRequestIds.has(message.requestId)) return;
        if (message !== undefined) seenRequestIds.add(message.requestId);

        if (message?.type === "assistant.loaded") requestHello();

        // iframe 内会话过期或需重新鉴权时，允许再次发送 host.hello。
        if (message?.type === "assistant.bootstrap-required") {
            helloSent = false;
            requestHello();
        }

        if (message?.type === "assistant.overlay") options.onOverlayChange?.(message.payload.open);
        if (message?.type === "assistant.loaded") options.onOverlayChange?.(false);
        if (message?.type === "assistant.ready") options.onReady?.();
        if (message?.type === "assistant.host-action") options.onHostAction?.(message.payload);
        if (message?.type === "assistant.error") options.onError?.(message.payload);
    };

    const loadListener = requestHello;

    return {
        /** 注册 window message 与 iframe load 监听，开始握手流程。 */
        start() {
            if (started) return;
            started = true;
            window.addEventListener("message", listener);
            options.iframe.addEventListener("load", loadListener, { once: true });
        },

        /** 推送更新后的 RawHostContext，不重新发放 ticket。 */
        updateContext(context: RawHostContext) {
            send({
                ...createBridgeEnvelope(options.channelId),
                type: "host.context",
                payload: rawHostContextSchema.parse(context),
            });
        },

        /** 通知 iframe 展开宿主侧约定的浮层/面板状态。 */
        open() {
            send({ ...createBridgeEnvelope(options.channelId), type: "host.open", payload: {} });
        },

        /** 通知 iframe 收起宿主侧约定的浮层/面板状态。 */
        close() {
            send({ ...createBridgeEnvelope(options.channelId), type: "host.close", payload: {} });
        },

        /** 移除监听并重置 started，供 mount 销毁时调用。 */
        destroy() {
            started = false;
            window.removeEventListener("message", listener);
            options.iframe.removeEventListener("load", loadListener);
        },
    };
}
