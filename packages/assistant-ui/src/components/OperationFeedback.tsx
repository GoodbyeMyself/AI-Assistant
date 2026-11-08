/** 将页面和弹窗的操作反馈展示为浮动消息。 */

import { App } from "antd";
import { useEffect, useId, type ReactNode } from "react";

interface OperationFeedbackProps {
    content: string | undefined;
    type?: "error" | "warning" | "info";
    action?: ReactNode;
}

/** 在当前主题下显示反馈，不在页面布局中插入提示栏。 */
export function OperationFeedback({ content, type = "error", action }: OperationFeedbackProps) {
    const { message: api } = App.useApp();
    const key = useId();

    useEffect(() => {
        if (!content) return;
        void api.open({
            key,
            type,
            content: action ? (
                <>
                    {content} {action}
                </>
            ) : (
                content
            ),
        });
    }, [action, api, content, key, type]);

    return null;
}
