/**
 * 助手嵌入 SDK 入口：工厂方法 createAssistant 与 React 组件再导出。
 * 宿主页面通过 createAssistant 挂载浮层/抽屉/内嵌助手 UI。
 */

import { createRoot, type Root } from "react-dom/client";

import { AssistantController, type AssistantSdkOptions } from "./controller.js";
import { AssistantProvider, AssistantReact, AssistantSurface, useAssistant } from "./react.js";

export * from "./controller.js";
export {
    DEFAULT_ASSISTANT_COLOR_PRIMARY,
    resolveAssistantColorPrimary,
    type AssistantColorTheme,
} from "@assistant/assistant-ui";
export { AssistantProvider, AssistantReact, AssistantSurface, useAssistant };

export interface AssistantInstance {
    mount(): void;
    open(): void;
    close(): void;
    updateContext: AssistantController["updateContext"];
    getState: AssistantController["getState"];
    destroy(): void;
}

/**
 * 创建可挂载的助手实例。
 * 未指定 container 时在 body 下自动创建根节点，destroy 时会一并移除。
 */
export function createAssistant(options: AssistantSdkOptions): AssistantInstance {
    const controller = new AssistantController(options);
    let root: Root | undefined;
    let ownedContainer: HTMLElement | undefined;

    /**
     * 解析挂载目标：直接元素、CSS 选择器或自动创建的 body 子节点。
     */
    const resolveContainer = (): HTMLElement => {
        // 宿主已持有挂载点，直接使用，destroy 不会移除该节点。
        if (options.container instanceof HTMLElement) {
            return options.container;
        }

        // 选择器未命中时立即失败，避免 React 挂到错误位置或静默无 UI。
        if (typeof options.container === "string") {
            const match = document.querySelector<HTMLElement>(options.container);

            if (match === null) {
                throw new Error(`Assistant container not found: ${options.container}`);
            }

            return match;
        }

        // 未配置 container 时由 SDK 创建根节点，并记录到 ownedContainer 供 destroy 清理。
        ownedContainer = document.createElement("div");
        ownedContainer.className = "assistant-sdk-root";
        document.body.append(ownedContainer);

        return ownedContainer;
    };

    return {
        /** 首次调用时在目标容器内创建 React 根并渲染 Provider + Surface。 */
        mount() {
            if (root !== undefined) {
                return;
            }

            const container = resolveContainer();
            container.classList.add("assistant-sdk-root");
            root = createRoot(container);
            root.render(
                <AssistantProvider controller={controller}>
                    <AssistantSurface />
                </AssistantProvider>,
            );
        },

        open: () => controller.open(),
        close: () => controller.close(),
        updateContext: (context) => controller.updateContext(context),
        getState: () => controller.getState(),

        /** 卸载 React 树并移除 SDK 自动创建的 DOM 容器。 */
        destroy() {
            root?.unmount();
            root = undefined;
            ownedContainer?.remove();
            ownedContainer = undefined;
        },
    };
}
