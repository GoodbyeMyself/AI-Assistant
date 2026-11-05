/** 在 message 监听器内校验 origin、source 与 Zod Schema，解析可信桥接消息。 */

import type { BridgeMessage } from "./schema.js";
import { bridgeMessageSchema } from "./schema.js";

/**
 * 在 `message` 监听器内解析可信桥接消息；不匹配则返回 `undefined`（静默丢弃）。
 */
export function parseTrustedBridgeEvent(
    event: Pick<MessageEvent, "origin" | "source" | "data">,
    expected: { origin: string; source: MessageEventSource | null; channelId: string },
): BridgeMessage | undefined {
    // 仅接受来自预期 Origin 且 source 指向对端窗口的事件，防止其他 frame 或扩展注入。
    if (event.origin !== expected.origin || event.source !== expected.source) return undefined;

    const result = bridgeMessageSchema.safeParse(event.data);

    // channelId 必须与当前会话一致，避免同页多实例串消息。
    if (!result.success || result.data.channelId !== expected.channelId) return undefined;

    return result.data;
}
