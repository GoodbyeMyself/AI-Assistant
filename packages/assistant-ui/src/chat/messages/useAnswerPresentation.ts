/** 助手回答打字机效果：仅对首次以 loading 挂载的实时消息生效，历史还原不动画。 */

import { useEffect, useState } from "react";

export function useAnswerPresentation(content: string, status: string) {
    const [animate] = useState(
        () =>
            status === "loading" &&
            !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
    );
    const [displayed, setDisplayed] = useState(() => (animate ? "" : content));
    const enabled = animate && (status === "loading" || status === "success");
    const visible = enabled ? (content.startsWith(displayed) ? displayed : "") : content;

    useEffect(() => {
        if (!enabled || visible === content) return;

        // RUN_FINISHED 与最终正文可能在同一浏览器任务批次到达；长回答需限制每帧增量。
        const timer = globalThis.setTimeout(() => {
            const remaining = Array.from(content.slice(visible.length));
            const count = Math.max(2, Math.ceil(Array.from(content).length / 120));
            setDisplayed(visible + remaining.slice(0, count).join(""));
        }, 24);

        return () => globalThis.clearTimeout(timer);
    }, [content, enabled, visible]);

    return { text: visible, presenting: visible !== content };
}
