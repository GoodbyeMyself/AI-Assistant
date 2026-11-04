/** outlet上下文模块，负责 src/layout 下的实现。 */

import type { AssistantApiTransport } from "@assistant/assistant-transport";
import type { SelectedBusinessObject } from "@assistant/assistant-ui";
import { useOutletContext } from "react-router-dom";

export type AppOutletContext = {
    transport: AssistantApiTransport;
    profile: string;
    isAdmin: boolean;
    platformAccount?: boolean;
    selectedObject: SelectedBusinessObject | undefined;
};

/** 管理AppOutlet上下文。 */
export function useAppOutletContext(): AppOutletContext {
    const context = useOutletContext<AppOutletContext>();
    if (context === undefined) {
        throw new Error("App routes must render inside AppLayout.");
    }
    return context;
}
