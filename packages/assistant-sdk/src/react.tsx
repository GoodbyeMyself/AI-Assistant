/**
 * 助手 SDK 的 React 绑定：Context、Hooks 与 Surface 组合。
 * 复用 @assistant/assistant-ui 的 ChatWorkspace 与 Ant Design 主题。
 */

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

/**
 * 向子树注入 AssistantController。
 * 使用 ref 持有实例，避免 Strict Mode 或重渲染重复 new Controller。
 */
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

    // createAssistant 等场景传入外部 Controller，始终以最新 prop 为准。
    if (controller !== undefined) {
        controllerRef.current = controller;
    } else if (options !== undefined && controllerRef.current === undefined) {
        // 仅在 ref 仍为空时构造，避免重渲染重复创建 Transport 与订阅状态。
        controllerRef.current = new AssistantController(options);
    }

    const value = controllerRef.current;

    // options 与 controller 均未提供时无法建立 Context，尽早失败便于集成排查。
    if (value === undefined) {
        throw new Error("AssistantProvider requires either options or controller.");
    }

    return <ControllerContext.Provider value={value}>{children}</ControllerContext.Provider>;
}

/**
 * 订阅 Controller 快照并暴露 open/close/updateContext 命令。
 */
export function useAssistant(): {
    state: AssistantSdkState;
    open: () => void;
    close: () => void;
    updateContext: AssistantController["updateContext"];
    controller: AssistantController;
} {
    const controller = useContext(ControllerContext);

    // Hook 必须在 Provider 子树内使用，否则无法订阅 Controller 状态。
    if (controller === undefined) {
        throw new Error("useAssistant must be used inside AssistantProvider.");
    }

    // 通过 Controller 的 subscribe/getState 接入 React 18 外部 store，避免整树 Context 重渲染。
    const state = useSyncExternalStore(
        (listener) => controller.subscribe(listener),
        () => controller.getState(),
        () => controller.getState(),
    );

    // 命令方法委托给同一 Controller 实例，与 createAssistant  imperative API 行为一致。
    return {
        state,
        open: () => controller.open(),
        close: () => controller.close(),
        updateContext: (context) => controller.updateContext(context),
        controller,
    };
}

/** 按 presentation 渲染聊天区、启动器或浮层面板。 */
function AssistantSurfaceContent() {
    const { state, open, close, controller } = useAssistant();

    useEffect(() => {
        controller.markMounted(true);

        return () => controller.markMounted(false);
    }, [controller]);

    // 尚无缓存上下文时向 Host 拉取一次，避免 ChatWorkspace 以空上下文发起 Run。
    useEffect(() => {
        if (state.context === undefined) {
            void controller.getContext().then((context) => controller.updateContext(context));
        }
    }, [controller, state.context]);

    const selected = state.context?.object;

    // 可选 props 仅在 Host 提供对应配置时传入，保持 ChatWorkspace 默认行为。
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

    if (state.presentation === "inline") {
        return <div className="assistant-sdk-inline">{workspace}</div>;
    }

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

/** 注入 Ant Design 主色与 assistant-ui 品牌 CSS 变量。 */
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

/** 主题壳 + 内容区的标准 Surface 组合。 */
export function AssistantSurface() {
    return (
        <AssistantSurfaceTheme>
            <AssistantSurfaceContent />
        </AssistantSurfaceTheme>
    );
}

/**
 * 声明式集成：传入 options 即可渲染 Provider、可选 children 与 Surface。
 */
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
