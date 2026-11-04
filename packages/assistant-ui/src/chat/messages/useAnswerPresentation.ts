/** useAnswer展示模块，负责 chat/messages 下的实现。 */

import { useEffect, useState } from "react";

/** Animate only answers first mounted as live messages, never restored history. */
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
        // Continue after RUN_FINISHED: the validated answer and terminal event may
        // arrive in the same browser batch. Bound the duration for long answers.
        const timer = globalThis.setTimeout(() => {
            const remaining = Array.from(content.slice(visible.length));
            const count = Math.max(2, Math.ceil(Array.from(content).length / 120));
            setDisplayed(visible + remaining.slice(0, count).join(""));
        }, 24);
        return () => globalThis.clearTimeout(timer);
    }, [content, enabled, visible]);

    return { text: visible, presenting: visible !== content };
}
