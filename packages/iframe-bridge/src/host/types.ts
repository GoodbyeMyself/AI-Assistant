/** 业务宿主挂载 iframe 助手的配置项与对外控制接口类型。 */

import type { RawHostContext } from "@assistant/context";
import type { HostNavigationAction } from "@assistant/contracts";

export interface IframeAssistantHostOptions {
    readonly iframeUrl: string;
    /** 已审批的独立 Web 页；fragment 中只允许放入 opaque 一次性 handoff 码。 */
    readonly standaloneUrl?: string;
    readonly ticketEndpoint: string;
    readonly initialContext?: RawHostContext;
    readonly accessToken?: string;
    readonly title?: string;
    readonly accent?: string;
    readonly zIndex?: number;
    readonly onHostAction?: (action: HostNavigationAction) => void;
}

export interface IframeAssistantHost {
    open(): void;
    close(): void;
    updateContext(context: RawHostContext): void;
    destroy(): void;
    getState(): { readonly open: boolean; readonly ready: boolean };
}
