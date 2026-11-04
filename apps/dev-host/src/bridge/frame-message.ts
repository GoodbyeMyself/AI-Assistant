/** A credential message must belong to the exact same-origin preview frame. */
export function readFrameMessage(
    event: { origin: string; source: unknown; data: unknown },
    expectedOrigin: string,
    expectedSource: unknown,
    channel: string,
    type: "dev-host:credential" | "dev-host:credential-request",
): { token: unknown } | undefined {
    if (!expectedSource || event.origin !== expectedOrigin || event.source !== expectedSource)
        return;
    const value = event.data;
    if (typeof value !== "object" || value === null || !("type" in value) || !("channel" in value))
        return;
    if (value.type !== type || value.channel !== channel) return;
    return { token: "token" in value ? value.token : undefined };
}
