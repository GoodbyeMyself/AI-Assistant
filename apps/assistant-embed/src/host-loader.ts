/**
 * 宿主侧声明式加载脚本：从当前 script 标签的 data-* 读取配置，
 * 挂载 iframe 助手并在 DOM 就绪后自动 bootstrap。
 */

import {
    mountIframeAssistant,
    type IframeAssistantHost,
    type IframeAssistantHostOptions,
} from "@assistant/iframe-bridge";
import { rawHostContextSchema } from "@assistant/context";

// 脚本式集成可在 SPA 登录/登出后显式 remount；下方声明式 HTML 集成仍自动 bootstrap。
export { mountIframeAssistant };

console.log("[assistant-loader] 构建信息", import.meta.env["VITE_BUILD_INFO"]);

declare global {
    interface Window {
        enterpriseAssistant?: IframeAssistantHost;
    }
}

/** 读取 script 上必填的 data-* 属性，缺失时抛错以便集成方尽早发现配置问题。 */
function required(element: HTMLScriptElement, name: string): string {
    const value = element.dataset[name]?.trim();

    if (value === undefined || value.length === 0) {
        throw new Error(`Missing declarative assistant setting: data-${name}.`);
    }

    return value;
}

/**
 * 从指定 DOM 节点解析 JSON 为 RawHostContext；
 * 未配置 contextElement 时返回空对象。
 */
function initialContext(elementId: string | undefined) {
    if (elementId === undefined) {
        return {};
    }

    const source = document.getElementById(elementId);

    if (source === null) {
        throw new Error("Assistant context element was not found.");
    }

    return rawHostContextSchema.parse(JSON.parse(source.textContent ?? "{}") as unknown);
}

/** 将声明式 script 标签上的 data-* 与构建时环境变量合并为 mount 选项。 */
function optionsFrom(element: HTMLScriptElement): IframeAssistantHostOptions {
    const demoToken = element.dataset["demoAccessToken"]?.trim() || undefined;
    const configuredStandaloneUrl: unknown = import.meta.env["VITE_ASSISTANT_WEB_URL"];
    const standaloneUrl =
        element.dataset["standaloneUrl"]?.trim() ||
        (typeof configuredStandaloneUrl === "string" ? configuredStandaloneUrl.trim() : undefined);

    // demo Token 仅允许本地 hostname，避免误把调试凭证带到非本地环境。
    if (demoToken !== undefined && !["127.0.0.1", "localhost"].includes(location.hostname)) {
        throw new Error("Demo access tokens are restricted to localhost.");
    }

    // 可选字段用条件展开，避免向 mount 传入 undefined 覆盖 SDK 默认值。
    return {
        // 嵌入 iframe 页面地址，集成方必须显式配置。
        iframeUrl: required(element, "iframeUrl"),
        // 独立 Web 助手地址；未配置时宿主仅提供 iframe 嵌入能力。
        ...(standaloneUrl ? { standaloneUrl } : {}),
        // 向平台换取 embed ticket 的 API；缺省走同域代理路径。
        ticketEndpoint: element.dataset["ticketEndpoint"]?.trim() || "/api/v1/embed/tickets",
        // 首屏上下文；无 contextElement 时为空对象，由宿主后续 bridge 更新。
        initialContext: initialContext(element.dataset["contextElement"]),
        // 本地调试可跳过 ticket 流程；生产集成不应设置 demoAccessToken。
        ...(demoToken === undefined ? {} : { accessToken: demoToken }),
        // 标题与主题色仅在 data-* 存在时传入，否则使用 SDK 默认展示。
        ...(element.dataset["assistantTitle"] === undefined
            ? {}
            : { title: element.dataset["assistantTitle"] }),
        ...(element.dataset["accent"] === undefined ? {} : { accent: element.dataset["accent"] }),
    };
}

/** 单页只 bootstrap 一次；查找 data-enterprise-assistant 脚本并挂载到 window。 */
function bootstrap(): void {
    if (window.enterpriseAssistant !== undefined) {
        return;
    }

    const script = document.querySelector<HTMLScriptElement>("script[data-enterprise-assistant]");

    if (script === null) {
        return;
    }

    try {
        window.enterpriseAssistant = mountIframeAssistant(optionsFrom(script));
    } catch {
        console.error("Enterprise assistant bootstrap failed.");
    }
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
} else {
    bootstrap();
}
