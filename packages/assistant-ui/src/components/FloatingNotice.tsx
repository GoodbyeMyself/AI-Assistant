/** 状态及说明使用自动消失的浮动消息，同一内容在轮询期间只提示一次。 */

import { App, type AlertProps } from "antd";
import { Children, isValidElement, useEffect, useId, useRef, type ReactNode } from "react";

/** 提取展示文字用于比较，忽略每次渲染创建的 JSX 对象身份。 */
function noticeText(node: ReactNode): string {
    return Children.toArray(node)
        .map((child): string => {
            if (typeof child === "string" || typeof child === "number") return String(child);
            return isValidElement<{ children?: ReactNode }>(child)
                ? noticeText(child.props.children)
                : "";
        })
        .join("");
}

/** 复用原提示的标题、说明和动作，渲染结果不占页面布局。 */
export function FloatingNotice({
    title,
    description,
    action,
    type = "info",
}: Pick<AlertProps, "title" | "description" | "action" | "type" | "showIcon" | "className">) {
    const { message: api } = App.useApp();
    const key = useId();
    const current = useRef({ title, description, action });
    current.current = { title, description, action };
    const text = noticeText(title) + noticeText(description);
    const previous = useRef<string | undefined>(undefined);
    useEffect(() => {
        if (!text) {
            previous.current = undefined;
            return;
        }
        const signature = type + text;
        if (previous.current === signature) return;
        previous.current = signature;
        const value = current.current;
        void api.open({
            key,
            type,
            duration: 6,
            content: (
                <span>
                    {value.title}
                    {value.description ? <> {value.description}</> : null}
                    {value.action ? <> {value.action}</> : null}
                </span>
            ),
        });
    }, [api, key, text, type]);
    return null;
}
