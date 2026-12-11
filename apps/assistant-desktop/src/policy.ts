/** 桌面端地址、导航和下载规则；不赋予平台或业务权限。 */

/** 只接受根 Origin，拒绝隐含凭据、路径及控制字符。 */
export function platformOrigin(input: unknown, allowLocalHttp = false): string {
    if (typeof input !== "string" || input.length > 2048) throw new Error("请输入平台地址。");
    const value = input.trim();
    if (
        Array.from(value).some(
            (character) =>
                character.charCodeAt(0) <= 32 ||
                character.charCodeAt(0) === 127 ||
                character === "\\",
        )
    )
        throw new Error("平台地址格式不正确。");
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        throw new Error("请输入完整 HTTPS 平台地址。");
    }
    const local =
        allowLocalHttp &&
        url.protocol === "http:" &&
        ["127.0.0.1", "localhost"].includes(url.hostname);
    if (
        (url.protocol !== "https:" && !local) ||
        url.username ||
        url.password ||
        url.pathname !== "/" ||
        url.search ||
        url.hash
    ) {
        throw new Error("请输入不含路径、账号或查询参数的 HTTPS 平台地址。");
    }
    return url.origin;
}

/** 同源 HTTP(S) 页面可留在主窗口，其他协议不能获得应用窗口。 */
export function isPlatformPage(value: string, origin: string): boolean {
    try {
        const url = new URL(value);
        return (
            url.origin === origin &&
            ["http:", "https:"].includes(url.protocol) &&
            !url.username &&
            !url.password
        );
    } catch {
        return false;
    }
}

/** 外部链接只允许普通网页协议，交由原生确认后打开。 */
export function isExternalPage(value: string): boolean {
    try {
        const url = new URL(value);
        return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
    } catch {
        return false;
    }
}

/** Blob 必须来自当前站点；发起者与每一跳均独立核验。 */
export function allowDownload(input: {
    origin: string;
    initiator: string;
    userGesture: boolean;
    urls: readonly string[];
}): boolean {
    if (input.initiator !== input.origin || !input.userGesture || input.urls.length === 0)
        return false;
    return input.urls.every((value) => {
        try {
            const url = new URL(value);
            return (
                isPlatformPage(value, input.origin) ||
                (url.protocol === "blob:" && url.origin === input.origin)
            );
        } catch {
            return false;
        }
    });
}
