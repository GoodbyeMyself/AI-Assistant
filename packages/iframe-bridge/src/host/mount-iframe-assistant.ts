/**
 * 业务宿主一键挂载：Shadow DOM 浮层、embed 票据请求，并委托 `createIframeHostBridge` 完成握手。
 */
import { rawHostContextSchema, type RawHostContext } from "@assistant/context";

import { createIframeHostBridge } from "../bridge/host-bridge.js";
import { ASSISTANT_CONTEXT_EVENT, ASSISTANT_HOST_ACTION_EVENT } from "./constants.js";
import { canonicalOrigin, createEmbedTicket, createWebHandoff } from "./embed-ticket.js";
import { loaderStylesheet } from "./loader-styles.js";
import { createAssistantLauncher } from "./launcher.js";
import { attachLauncherDrag } from "./launcher-drag.js";
import { attachPanelWidthResize } from "./panel-resize.js";
import type { IframeAssistantHost, IframeAssistantHostOptions } from "./types.js";

/**
 * 在 `document.body` 挂载浮层助手：生成 `channelId`、sandbox iframe，并绑定桥接与 Context 事件。
 */
export function mountIframeAssistant(options: IframeAssistantHostOptions): IframeAssistantHost {
    const iframeUrl = new URL(options.iframeUrl, location.href);
    const targetOrigin = canonicalOrigin(iframeUrl.href);
    const standaloneUrl =
        options.standaloneUrl === undefined
            ? undefined
            : new URL(options.standaloneUrl, location.href);

    // 独立页只允许无凭证的 HTTP(S)，避免 handoff 目标被嵌入不可信 scheme。
    if (
        standaloneUrl !== undefined &&
        (!/^https?:$/.test(standaloneUrl.protocol) ||
            standaloneUrl.username ||
            standaloneUrl.password)
    )
        throw new Error(
            "The independent assistant page must use an HTTP(S) URL without credentials.",
        );

    const channelId = crypto.randomUUID();
    const assistantTitle = options.title?.trim().slice(0, 80) || "企业业务智能助手";
    let context = rawHostContextSchema.parse(options.initialContext ?? {});
    let open = false;
    let ready = false;

    const host = document.createElement("enterprise-assistant-host");
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = loaderStylesheet(
        options.accent ?? "#58d8b1",
        options.zIndex ?? 2_147_483_000,
    );

    const launcher = createAssistantLauncher(channelId);

    const panel = document.createElement("section");
    panel.className = "floating-assistant-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", assistantTitle);
    panel.setAttribute("aria-hidden", "true");
    panel.inert = true;

    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "assistant-loader-close";
    closeButton.setAttribute("aria-label", "关闭智能助手");
    closeButton.title = "关闭智能助手";
    const closeIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    closeIcon.setAttribute("viewBox", "0 0 24 24");
    closeIcon.setAttribute("fill", "none");
    closeIcon.setAttribute("stroke", "currentColor");
    closeIcon.setAttribute("stroke-width", "1.8");
    closeIcon.setAttribute("stroke-linecap", "round");
    closeIcon.setAttribute("aria-hidden", "true");
    const closePath = document.createElementNS("http://www.w3.org/2000/svg", "path");
    closePath.setAttribute("d", "M6 6l12 12M18 6L6 18");
    closeIcon.append(closePath);
    closeButton.append(closeIcon);

    const status = document.createElement("div");
    status.className = "assistant-loader-status";
    status.setAttribute("role", "status");
    status.textContent = "正在建立安全通道…";

    iframeUrl.searchParams.set("hostOrigin", location.origin);
    iframeUrl.searchParams.set("channelId", channelId);
    iframeUrl.searchParams.set("assistantTitle", assistantTitle);
    const iframe = document.createElement("iframe");
    iframe.className = "assistant-loader-frame";
    iframe.title = assistantTitle;
    iframe.src = iframeUrl.href;
    iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-downloads");

    const resizeHandle = document.createElement("button");
    resizeHandle.type = "button";
    resizeHandle.className = "assistant-panel-resize-handle";
    resizeHandle.setAttribute("aria-label", "拖拽调整助手宽度");
    panel.append(resizeHandle, closeButton, status, iframe);

    if (standaloneUrl !== undefined) {
        const standaloneButton = document.createElement("a");
        standaloneButton.className = "assistant-loader-standalone";
        standaloneButton.href = standaloneUrl.href;
        standaloneButton.target = "_blank";
        standaloneButton.rel = "noopener noreferrer";
        standaloneButton.setAttribute("aria-label", "打开独立助手（新标签页）");
        standaloneButton.title = "打开独立助手";
        let opening = false;

        standaloneButton.addEventListener("click", (event) => {
            event.preventDefault();
            if (opening) return;

            // 先开空白页再导航，避免 handoff 请求完成前泄露 referrer。
            const popup = window.open("about:blank", "_blank");
            if (!popup) {
                status.hidden = false;
                status.textContent = "请允许打开新标签页后重试。";
                return;
            }
            popup.opener = null;
            opening = true;

            void createWebHandoff(options, standaloneUrl.origin)
                .then((ticket) => {
                    const destination = new URL(standaloneUrl.href);
                    if (ticket) destination.hash = `assistant-handoff=${ticket}`;
                    const navigation = popup.document.createElement("a");
                    navigation.href = destination.href;
                    navigation.rel = "noreferrer";
                    navigation.referrerPolicy = "no-referrer";
                    popup.document.body.append(navigation);
                    navigation.click();
                })
                .catch((error: unknown) => {
                    popup.close();
                    status.hidden = false;
                    status.textContent =
                        error instanceof Error ? error.message : "打开独立助手失败，请重试。";
                })
                .finally(() => {
                    opening = false;
                });
        });

        const externalIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        externalIcon.setAttribute("fill", "none");
        externalIcon.setAttribute("stroke", "currentColor");
        externalIcon.setAttribute("stroke-width", "1.8");
        externalIcon.setAttribute("stroke-linecap", "round");
        externalIcon.setAttribute("stroke-linejoin", "round");
        externalIcon.setAttribute("viewBox", "0 0 24 24");
        const externalPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
        externalPath.setAttribute(
            "d",
            "M14 3h7v7m0-7L10 14M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5",
        );
        externalIcon.setAttribute("aria-hidden", "true");
        externalIcon.append(externalPath);
        standaloneButton.append(externalIcon);
        panel.append(standaloneButton);
    }

    shadow.append(style, launcher, panel);
    document.body.append(host);

    // 先提交关闭态样式，宿主同一轮立即调用 open() 时也能触发过渡。
    void getComputedStyle(panel).opacity;

    const detachPanelResize = attachPanelWidthResize(panel, resizeHandle);
    const detachLauncherDrag = attachLauncherDrag(launcher);

    /** 同步面板开合、启动钮可见性与 ARIA 状态。 */
    const setOpen = (next: boolean) => {
        if (open === next) return;
        const activeElement = shadow.activeElement;
        open = next;
        panel.classList.toggle("is-open", next);
        panel.inert = !next;
        if (next) panel.setAttribute("aria-hidden", "false");
        launcher.classList.toggle("is-panel-open", next);
        launcher.inert = next;
        launcher.setAttribute("aria-expanded", String(next));

        if (next && activeElement === launcher) closeButton.focus({ preventScroll: true });
        else if (!next && activeElement && panel.contains(activeElement))
            launcher.focus({ preventScroll: true });
        if (!next) panel.setAttribute("aria-hidden", "true");
    };

    const bridge = createIframeHostBridge({
        iframe,
        targetOrigin,
        channelId,
        getTicket: () => createEmbedTicket(options, targetOrigin),
        getContext: () => context,
        onOverlayChange: (open) => panel.classList.toggle("has-assistant-overlay", open),
        onReady: () => {
            ready = true;
            status.hidden = true;
        },
        onHostAction: (action) => {
            options.onHostAction?.(action);
            window.dispatchEvent(new CustomEvent(ASSISTANT_HOST_ACTION_EVENT, { detail: action }));
        },
        onError: () => {
            status.hidden = false;
            status.classList.add("is-error");
            status.textContent = "助手连接失败，请刷新后重试。";
        },
    });
    bridge.start();

    /** 校验并缓存 Context，经桥接推送至 iframe。 */
    const updateContext = (next: RawHostContext) => {
        context = rawHostContextSchema.parse(next);
        bridge.updateContext(context);
    };

    /** 响应宿主页面派发的 Context CustomEvent。 */
    const contextListener = (event: Event) => {
        if (event instanceof CustomEvent) updateContext(event.detail as RawHostContext);
    };

    window.addEventListener(ASSISTANT_CONTEXT_EVENT, contextListener);
    launcher.addEventListener("click", () => setOpen(true));
    closeButton.addEventListener("click", () => setOpen(false));

    return {
        open: () => setOpen(true),
        close: () => setOpen(false),
        updateContext,

        /** 卸载 DOM、拖拽/调宽监听与桥接。 */
        destroy() {
            detachLauncherDrag();
            detachPanelResize();
            bridge.destroy();
            window.removeEventListener(ASSISTANT_CONTEXT_EVENT, contextListener);
            host.remove();
        },
        getState: () => ({ open, ready }),
    };
}
