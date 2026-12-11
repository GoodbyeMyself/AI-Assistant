/**
 * 助手 SDK 控制器：维护展示形态、开关状态与 Host 上下文，
 * 并封装与 agent-server 通信的 Transport。
 */

import type { AssistantColorTheme } from "@assistant/assistant-ui";
import { AgUiChatAgentPort, AssistantApiTransport } from "@assistant/assistant-transport";
import type { HostNavigationAction } from "@assistant/contracts";
import { rawHostContextSchema, type RawHostContext } from "@assistant/context";

export type AssistantPresentation = "floating" | "drawer" | "inline";

export interface AssistantSdkOptions {
    /** agent-server REST 根路径；未指定时 Transport 使用 `/api/v1`。 */
    apiBaseUrl?: string;
    /** UI 展示形态；未指定时为 `floating`（右下角启动器 + 浮层）。 */
    presentation?: AssistantPresentation;
    /**
     * `createAssistant` 的 React 挂载目标。
     * 可为 DOM 元素或选择器；省略时在 `document.body` 下自动创建容器。
     */
    container?: HTMLElement | string;
    /** 调用 agent-server 前获取当前用户的访问凭证（如 Bearer Token）。 */
    getAccessCredential: () => string | Promise<string>;
    /** Host 提供的页面/对象上下文；缓存为空时由 SDK 异步拉取。 */
    getContext?: () => RawHostContext | Promise<RawHostContext>;
    /** 启动时已知的 Host 上下文，写入前经 `rawHostContextSchema` 校验。 */
    initialContext?: RawHostContext;
    /** `floating` / `drawer` 是否初始展开；`inline` 形态始终视为展开。 */
    initiallyOpen?: boolean;
    /** 助手面板标题，并用于浮层 `aria-label` 的默认值。 */
    title?: string;
    /** 传给 ChatWorkspace 的布局模式。 */
    layout?: "default" | "panel";
    /** 主色（Ant Design `colorPrimary` 与聊天强调色）。默认 `#1677ff`。 */
    theme?: AssistantColorTheme;
    /** 助手 UI 触发的宿主导航动作（如跳转业务页），由嵌入方自行处理。 */
    onHostAction?: (action: HostNavigationAction) => void;
    /**
     * agent-server 返回 401 时调用一次；
     * 可用于刷新凭证，Transport 会在回调完成后重试原请求。
     */
    onUnauthenticated?: () => void | Promise<void>;
}

export interface AssistantSdkState {
    mounted: boolean;
    open: boolean;
    presentation: AssistantPresentation;
    context?: RawHostContext;
}

type Listener = () => void;

/**
 * 助手运行时状态机与 Transport 持有者。
 * React 层通过 subscribe / getState 订阅快照，避免直接耦合私有字段。
 */
export class AssistantController {
    readonly transport: AssistantApiTransport;
    readonly chatTransport: AgUiChatAgentPort;
    readonly options: AssistantSdkOptions;
    #context: RawHostContext | undefined;
    #mounted = false;
    #open: boolean;
    #listeners = new Set<Listener>();
    #snapshot: AssistantSdkState;

    /**
     * 根据 SDK 选项初始化 Transport，并解析初始上下文与默认展开状态。
     */
    constructor(options: AssistantSdkOptions) {
        this.options = options;

        // 显式传入的 initialContext 需经 schema 校验，避免脏数据进入 Run 链路。
        this.#context =
            options.initialContext === undefined
                ? undefined
                : rawHostContextSchema.parse(options.initialContext);

        // inline 形态始终视为展开；floating / drawer 由 initiallyOpen 决定。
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

    /** 返回当前不可变快照，供 useSyncExternalStore 读取。 */
    getState(): AssistantSdkState {
        return this.#snapshot;
    }

    /**
     * 从私有字段组装对外快照。
     * open 在 inline 下恒为 true，与 close() 的拦截规则一致。
     */
    #createSnapshot(): AssistantSdkState {
        return {
            mounted: this.#mounted,
            open: this.options.presentation === "inline" || this.#open,
            presentation: this.options.presentation ?? "floating",
            ...(this.#context === undefined ? {} : { context: structuredClone(this.#context) }),
        };
    }

    /**
     * 获取经 schema 校验的 Host 上下文。
     * 优先使用已缓存值，否则调用 Host 提供的 getContext。
     */
    async getContext(): Promise<RawHostContext> {
        const value = this.#context ?? (await this.options.getContext?.()) ?? {};

        return rawHostContextSchema.parse(value);
    }

    /** 更新 Host 上下文并通知订阅方刷新 UI。 */
    updateContext(context: RawHostContext): void {
        this.#context = rawHostContextSchema.parse(context);
        this.#emit();
    }

    /** 展开助手面板（inline 形态下 open 已由快照逻辑固定为 true）。 */
    open(): void {
        this.#open = true;
        this.#emit();
    }

    /** 收起面板；inline 形态忽略关闭，避免内嵌区域被误隐藏。 */
    close(): void {
        if (this.options.presentation !== "inline") {
            this.#open = false;
        }

        this.#emit();
    }

    /** 由 Surface 挂载/卸载时调用，供外层判断 React 树是否已就绪。 */
    markMounted(mounted: boolean): void {
        this.#mounted = mounted;
        this.#emit();
    }

    /** 注册状态变更监听，返回取消订阅函数。 */
    subscribe(listener: Listener): () => void {
        this.#listeners.add(listener);

        return () => this.#listeners.delete(listener);
    }

    /** 重建快照并同步通知所有订阅者。 */
    #emit(): void {
        this.#snapshot = this.#createSnapshot();

        for (const listener of this.#listeners) {
            listener();
        }
    }
}
