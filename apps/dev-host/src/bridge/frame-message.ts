/**
 * dev-host 与嵌套 iframe 之间的 postMessage 校验：同源、固定 channel 与消息类型，防止误收第三方帧消息。
 */

/** 凭证类消息必须来自预期的同源 contentWindow，且 type/channel 与握手约定一致。 */
export function readFrameMessage(
    event: { origin: string; source: unknown; data: unknown },
    expectedOrigin: string,
    expectedSource: unknown,
    channel: string,
    type: "dev-host:credential" | "dev-host:credential-request",
): { token: unknown } | undefined {
    if (!expectedSource || event.origin !== expectedOrigin || event.source !== expectedSource) {
        return;
    }

    const value = event.data;
    if (
        typeof value !== "object" ||
        value === null ||
        !("type" in value) ||
        !("channel" in value)
    ) {
        return;
    }

    if (value.type !== type || value.channel !== channel) {
        return;
    }

    return { token: "token" in value ? value.token : undefined };
}
