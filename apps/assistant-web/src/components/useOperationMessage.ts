/** 页面操作结果统一使用顶部浮动消息，不占用页面布局。 */

import { message } from "antd";
import { useCallback, useId } from "react";

/** 每次调用均展示消息，相同结果可重复提示；卸载时由 Ant Design 清理。 */
export function useOperationMessage(kind: "success" | "info" = "success") {
    const [api, context] = message.useMessage({ top: 24, duration: 4, maxCount: 3 });
    const key = useId();
    const show = useCallback(
        (notice: string | { ok: boolean; message: string } | undefined) => {
            if (!notice) return;
            void api.open({
                key,
                type: typeof notice === "string" ? kind : notice.ok ? "success" : "warning",
                content: typeof notice === "string" ? notice : notice.message,
            });
        },
        [api, key, kind],
    );
    return [show, context] as const;
}
