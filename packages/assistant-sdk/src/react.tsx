/** react模块，负责 assistant-sdk/src 下的实现。 */

import {
    ASSISTANT_OVERLAY_Z_INDEX,
    AssistantXProvider,
    ChatWorkspace,
    resolveAssistantColorPrimary,
} from "@assistant/assistant-ui";
import { ConfigProvider } from "antd";
import {
    createContext,
    useContext,
    useEffect,
    useRef,
    useSyncExternalStore,
    type CSSProperties,
    type ReactNode,
} from "react";

import {
    AssistantController,
    type AssistantSdkOptions,
    type AssistantSdkState,
} from "./controller.js";

const ControllerContext = createContext<AssistantController | undefined>(undefined);

/** 渲染助手供应商组件。 */
export function AssistantProvider({
    options,
    controller,
    children,
}: {
    options?: AssistantSdkOptions;
    controller?: AssistantController;
    children: ReactNode;
}) {
    const controllerRef = useRef<AssistantController | undefined>(undefined);
    if (controller !== undefined) {
        controllerRef.current = controller;
    } else if (options !== undefined && controllerRef.current === undefined) {
        controllerRef.current = new AssistantController(options);
    }
    const value = controllerRef.current;
    if (value === undefined) {
        throw new Error("AssistantProvider requires either options or controller.");
    }
    return <ControllerContext.Provider value={value}>{children}</ControllerContext.Provider>;
}

/** 管理助手。 */
export function useAssistant(): {
    state: AssistantSdkState;
    open: () => void;
    close: () => void;
    updateContext: AssistantController["updateContext"];
    controller: AssistantController;
} {
    const controller = useContext(ControllerContext);
    if (controller === undefined)
        throw new Error("useAssistant must be used inside AssistantProvider.");
    const state = useSyncExternalStore(
        (listener) => controller.subscribe(listener),
        () => controller.getState(),
        () => controller.getState(),
    );
    return {
        state,
        open: () => controller.open(),
        close: () => controller.close(),
        updateContext: (context) => controller.updateContext(context),
        controller,
    };
}

/** 渲染助手Surface内容组件。 */
function AssistantSurfaceContent() {
    const { state, open, close, controller } = useAssistant();
    useEffect(() => {
        controller.markMounted(true);
        return () => controller.markMounted(false);
    }, [controller]);
    useEffect(() => {
        if (state.context === undefined)
            void controller.getContext().then((context) => controller.updateContext(context));
    }, [controller, state.context]);
    const selected = state.context?.object;
    const workspace = (
        <ChatWorkspace
            transport={controller.chatTransport}
            mode="assistant"
            getContext={() => controller.getContext()}
            {...(controller.options.onHostAction === undefined
                ? {}
                : { onHostAction: controller.options.onHostAction })}
            {...(controller.options.layout === undefined
                ? {}
                : { layout: controller.options.layout })}
            {...(controller.options.title === undefined
                ? {}
                : { headingTitle: controller.options.title })}
            {...(selected?.rawId === undefined || selected.type === undefined
                ? {}
                : {
                      selectedObject: {
                          id: selected.rawId,
                          type: selected.type,
                          name: selected.name ?? selected.rawId,
                      },
                  })}
        />
    );
    if (state.presentation === "inline")
        return <div className="assistant-sdk-inline">{workspace}</div>;
    return (
        <>
            {state.presentation === "floating" && !state.open && (
                <button
                    className="assistant-sdk-launcher"
                    type="button"
                    onClick={open}
                    aria-label="打开智能助手"
                >
                    <span aria-hidden="true">AI</span>
                    <strong>业务助手</strong>
                </button>
            )}
            {state.open && (
                <div
                    className={`assistant-sdk-panel assistant-sdk-panel--${state.presentation}`}
                    role="dialog"
                    aria-modal="false"
                    aria-label={controller.options.title ?? "企业智能助手"}
                >
                    <button
                        className="assistant-sdk-close"
                        type="button"
                        onClick={close}
                        aria-label="关闭智能助手"
                    >
                        ×
                    </button>
                    {workspace}
                </div>
            )}
        </>
    );
}

/** 渲染助手Surface主题组件。 */
function AssistantSurfaceTheme({ children }: { children: ReactNode }) {
    const { controller } = useAssistant();
    const colorPrimary = resolveAssistantColorPrimary(controller.options.theme);
    const brandStyle = {
        "--assistant-brand": colorPrimary,
        "--assistant-sdk-color-primary": colorPrimary,
    } as CSSProperties;

    return (
        <ConfigProvider
            theme={{
                token: {
                    colorPrimary,
                    borderRadius: 10,
                    fontFamily: "Inter, system-ui, sans-serif",
                    zIndexPopupBase: ASSISTANT_OVERLAY_Z_INDEX,
                },
            }}
        >
            <AssistantXProvider>
                <div className="assistant-sdk-theme" style={brandStyle}>
                    {children}
                </div>
            </AssistantXProvider>
        </ConfigProvider>
    );
}

/** 渲染助手Surface组件。 */
export function AssistantSurface() {
    return (
        <AssistantSurfaceTheme>
            <AssistantSurfaceContent />
        </AssistantSurfaceTheme>
    );
}

/** 渲染助手React组件。 */
export function AssistantReact({
    options,
    children,
}: {
    options: AssistantSdkOptions;
    children?: ReactNode;
}) {
    return (
        <AssistantProvider options={options}>
            {children}
            <AssistantSurface />
        </AssistantProvider>
    );
}
