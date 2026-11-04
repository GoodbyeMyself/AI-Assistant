/** 控制器模块，负责 assistant-sdk/src 下的实现。 */

import type { AssistantColorTheme } from "@assistant/assistant-ui";
import { AgUiChatAgentPort, AssistantApiTransport } from "@assistant/assistant-transport";
import type { HostNavigationAction } from "@assistant/contracts";
import { rawHostContextSchema, type RawHostContext } from "@assistant/context";

export type AssistantPresentation = "floating" | "drawer" | "inline";

export interface AssistantSdkOptions {
    apiBaseUrl?: string;
    presentation?: AssistantPresentation;
    container?: HTMLElement | string;
    getAccessCredential: () => string | Promise<string>;
    getContext?: () => RawHostContext | Promise<RawHostContext>;
    initialContext?: RawHostContext;
    initiallyOpen?: boolean;
    title?: string;
    layout?: "default" | "panel";
    /** 主色（Ant Design `colorPrimary` 与聊天强调色）。默认 `#1677ff`。 */
    theme?: AssistantColorTheme;
    onHostAction?: (action: HostNavigationAction) => void;
    onUnauthenticated?: () => void | Promise<void>;
}

export interface AssistantSdkState {
    mounted: boolean;
    open: boolean;
    presentation: AssistantPresentation;
    context?: RawHostContext;
}

type Listener = () => void;

export class AssistantController {
    readonly transport: AssistantApiTransport;
    readonly chatTransport: AgUiChatAgentPort;
    readonly options: AssistantSdkOptions;
    #context: RawHostContext | undefined;
    #mounted = false;
    #open: boolean;
    #listeners = new Set<Listener>();
    #snapshot: AssistantSdkState;

    /** 初始化实例依赖与状态。 */
    constructor(options: AssistantSdkOptions) {
        this.options = options;
        this.#context =
            options.initialContext === undefined
                ? undefined
                : rawHostContextSchema.parse(options.initialContext);
        this.#open = options.presentation === "inline" || options.initiallyOpen === true;
        this.#snapshot = this.#createSnapshot();
        this.transport = new AssistantApiTransport({
            ...(options.apiBaseUrl === undefined ? {} : { apiBaseUrl: options.apiBaseUrl }),
            getAccessCredential: options.getAccessCredential,
            ...(options.onUnauthenticated === undefined
                ? {}
                : { onUnauthenticated: options.onUnauthenticated }),
        });
        this.chatTransport = new AgUiChatAgentPort(this.transport);
    }

    /** 获取状态。 */
    getState(): AssistantSdkState {
        return this.#snapshot;
    }

    /** 创建快照。 */
    #createSnapshot(): AssistantSdkState {
        return {
            mounted: this.#mounted,
            open: this.options.presentation === "inline" || this.#open,
            presentation: this.options.presentation ?? "floating",
            ...(this.#context === undefined ? {} : { context: structuredClone(this.#context) }),
        };
    }

    /** 获取上下文。 */
    async getContext(): Promise<RawHostContext> {
        const value = this.#context ?? (await this.options.getContext?.()) ?? {};
        return rawHostContextSchema.parse(value);
    }

    /** 更新上下文。 */
    updateContext(context: RawHostContext): void {
        this.#context = rawHostContextSchema.parse(context);
        this.#emit();
    }

    /** 打开当前状态。 */
    open(): void {
        this.#open = true;
        this.#emit();
    }

    /** 关闭当前状态。 */
    close(): void {
        if (this.options.presentation !== "inline") this.#open = false;
        this.#emit();
    }

    /** 提供markMounted。 */
    markMounted(mounted: boolean): void {
        this.#mounted = mounted;
        this.#emit();
    }

    /** 订阅当前状态。 */
    subscribe(listener: Listener): () => void {
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
    }

    /** 发布当前状态。 */
    #emit(): void {
        this.#snapshot = this.#createSnapshot();
        for (const listener of this.#listeners) listener();
    }
}
