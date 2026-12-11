/**
 * 嵌入式助手 iframe 应用入口：通过 postMessage 与宿主握手换取访问凭证，
 * 再挂载 Shared Chat SDK 并同步宿主页面上下文。
 */

import "antd/dist/reset.css";
import "@assistant/assistant-ui/styles.css";
import "@assistant/assistant-sdk/styles.css";
import "./styles.css";

import { AssistantReact, useAssistant, type AssistantSdkOptions } from "@assistant/assistant-sdk";
import { AssistantApiTransport } from "@assistant/assistant-transport";
import type { RawHostContext } from "@assistant/context";
import { createIframeAssistantBridge } from "@assistant/iframe-bridge";
import { Result, Spin } from "antd";
import { StrictMode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

const BOOTSTRAP_TIMEOUT_MS = 15_000;

console.log("[assistant-embed] 构建信息", import.meta.env["VITE_BUILD_INFO"]);

/**
 * 将宿主侧下发的 RawHostContext 推入 Assistant 控制器，
 * 使 Run 与工具调用能感知当前页面上下文。
 */
function EmbedContextSync({ context }: { context: RawHostContext }) {
    const { controller } = useAssistant();

    useEffect(() => {
        controller.updateContext(context);
    }, [controller, context]);

    return null;
}

/**
 * 嵌入页根组件：解析 URL 中的宿主参数、建立 iframe bridge、
 * 在凭证就绪后渲染内联助手面板。
 */
function EmbedApp() {
    // 宿主 mountIframeAssistant 写入 iframe src 的查询参数，嵌入页只读一次。
    const params = useMemo(() => new URLSearchParams(location.search), []);
    const assistantTitle = params.get("assistantTitle")?.trim().slice(0, 80) || "业务智能助手";
    // postMessage 握手时用于校验 parent 来源与频道隔离。
    const hostOrigin = params.get("hostOrigin") ?? "";
    const channelId = params.get("channelId") ?? "";

    // credential 就绪后才挂载 SDK；context 由 bridge 推送；error 时展示阻断页面。
    const [credential, setCredential] = useState<string>();
    const [context, setContext] = useState<RawHostContext>({});
    const [error, setError] = useState<string>();

    // bridge 实例与 imperative 回调（刷新凭证、宿主动作）跨 render 保持稳定引用。
    const bridgeRef = useRef<ReturnType<typeof createIframeAssistantBridge> | undefined>(undefined);
    const credentialRef = useRef<string | undefined>(undefined);
    // 凭证刷新与首次 onHello 共用，供 requestCredentialRefresh 等待新一轮 bootstrap。
    const bootstrapResolveRef = useRef<(() => void) | undefined>(undefined);
    const bootstrapRejectRef = useRef<((reason?: unknown) => void) | undefined>(undefined);

    // SDK 回调可能在 React 状态提交前触发，用 ref 保证 getAccessCredential 读到最新凭证。
    credentialRef.current = credential;

    useEffect(() => {
        // 缺少 hostOrigin 或 channelId 时无法校验 postMessage 来源，直接拒绝启动。
        if (hostOrigin.length === 0 || channelId.length === 0) {
            setError("缺少可信宿主参数。");
            return;
        }

        // 握手阶段仅用 embed ticket 换凭证，占位 getAccessCredential 不会被调用。
        const bootstrapTransport = new AssistantApiTransport({
            getAccessCredential: () => "unused",
        });

        // 与父窗口建立受 origin/channel 约束的 postMessage 通道。
        const bridge = createIframeAssistantBridge({
            hostWindow: window.parent,
            hostOrigin,
            channelId,
            // 宿主 bootstrap 完成后携带一次性 ticket 与首屏 context。
            onHello: async (ticket, initialContext) => {
                const result = await bootstrapTransport.exchangeEmbedTicket(ticket);
                setContext(initialContext);
                credentialRef.current = result.accessCredential;
                setCredential(result.accessCredential);
                // 若 requestCredentialRefresh 正在等待，在此结束挂起的 Promise。
                bootstrapResolveRef.current?.();
                bootstrapResolveRef.current = undefined;
                bootstrapRejectRef.current = undefined;
            },
            // 宿主页面上下文变更时持续同步，不限于首次握手。
            onContext: setContext,
            // bridge 协议错误或握手被拒绝时终止加载态。
            onError: () => setError("嵌入式助手初始化失败。"),
        });

        bridgeRef.current = bridge;
        bridge.start();

        // 会话抽屉打开时通知宿主调整遮罩/指针事件，避免 iframe 内外交互冲突。
        let overlayOpen = false;

        const syncOverlay = () => {
            const open =
                document.querySelector(".assistant-session-drawer.ant-drawer-open") !== null;

            if (open !== overlayOpen) {
                overlayOpen = open;
                bridge.setOverlayOpen(open);
            }
        };

        const observer = new MutationObserver(syncOverlay);
        observer.observe(document.body, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ["class"],
        });
        syncOverlay();

        return () => {
            observer.disconnect();
            bridge.setOverlayOpen(false);
            bridge.destroy();
            bridgeRef.current = undefined;
            // 卸载时拒绝仍在等待的凭证刷新 Promise，避免泄漏挂起回调。
            bootstrapRejectRef.current?.(new Error("Assistant bridge was destroyed."));
            bootstrapResolveRef.current = undefined;
            bootstrapRejectRef.current = undefined;
        };
    }, [channelId, hostOrigin]);

    /**
     * API 返回未认证时，通过 bridge 向宿主重新请求 bootstrap（新 ticket），
     * 与首次握手共用同一套 resolve/reject ref。
     */
    const requestCredentialRefresh = async () => {
        await new Promise<void>((resolve, reject) => {
            if (bridgeRef.current === undefined) {
                reject(new Error("Assistant bridge is not ready."));
                return;
            }

            bootstrapResolveRef.current = resolve;
            bootstrapRejectRef.current = reject;
            bridgeRef.current.requestBootstrap();

            window.setTimeout(() => {
                if (bootstrapResolveRef.current !== resolve) {
                    return;
                }

                bootstrapResolveRef.current = undefined;
                bootstrapRejectRef.current = undefined;
                reject(new Error("Embed credential refresh timed out."));
            }, BOOTSTRAP_TIMEOUT_MS);
        });
    };

    /** 将 SDK 内触发的宿主动作转发给父窗口 bridge。 */
    const onHostAction: NonNullable<AssistantSdkOptions["onHostAction"]> = (action) => {
        bridgeRef.current?.requestHostAction(action);
    };

    if (error !== undefined) {
        return <Result status="error" title="助手暂不可用" subTitle={error} />;
    }

    if (credential === undefined) {
        return <Spin fullscreen description="正在建立安全会话" />;
    }

    return (
        <div className="assistant-sdk-root assistant-embed-page">
            <AssistantReact
                key={credential}
                options={{
                    presentation: "inline",
                    getAccessCredential: () => {
                        const token = credentialRef.current;

                        if (token === undefined) {
                            throw new Error("Embed access credential is not ready.");
                        }

                        return token;
                    },
                    onUnauthenticated: requestCredentialRefresh,
                    initialContext: context,
                    title: assistantTitle,
                    layout: "panel",
                    onHostAction,
                }}
            >
                <EmbedContextSync context={context} />
            </AssistantReact>
        </div>
    );
}

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <EmbedApp />
    </StrictMode>,
);
