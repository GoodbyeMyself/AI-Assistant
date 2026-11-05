/** AppLayout 向子路由注入的 transport、身份与页面选中业务对象类型。 */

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

/** 必须在 AppLayout 内使用；缺失上下文时立即抛错，便于发现路由挂载错误。 */
export function useAppOutletContext(): AppOutletContext {
    const context = useOutletContext<AppOutletContext>();
    if (context === undefined) {
        throw new Error("App routes must render inside AppLayout.");
    }
    return context;
}
