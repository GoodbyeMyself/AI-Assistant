/** 流式代码高亮：增量 tokenize 已完成行，末行每帧重算。 */

import * as React from "react";

import { loadHighlighter } from "../lib/highlighter.js";

export function useHighlightedCode(value: string, language: string) {
    // 末尾换行会在 Shiki 输出中多出一行空行。
    const code = value.endsWith("\n") ? value.slice(0, -1) : value;
    const [loaded, setLoaded] = React.useState<{
        language: string;
        highlighter: Awaited<ReturnType<typeof loadHighlighter>>;
    } | null>(null);
    const highlighter = loaded?.language === language ? loaded.highlighter : null;

    React.useEffect(() => {
        let cancelled = false;

        loadHighlighter(language)
            .then((next) => {
                if (!cancelled) {
                    setLoaded({ language, highlighter: next });
                }
            })
            .catch(() => {});

        return () => {
            cancelled = true;
        };
    }, [language]);

    // 已完成行按 grammar state 增量高亮；流式输入时从上一行状态继续。
    const [done, setDone] = React.useState<{
        highlighter: typeof highlighter;
        text: string;
        lines: React.ReactNode[];
        state?: Parameters<NonNullable<typeof highlighter>["highlight"]>[1];
    }>({ highlighter: null, text: "", lines: [] });

    let next = done;

    if (next.highlighter !== highlighter || !code.startsWith(next.text)) {
        next = { highlighter, text: "", lines: [] };
    }

    const end = code.lastIndexOf("\n") + 1;

    if (highlighter && end > next.text.length) {
        const result = highlighter.highlight(code.slice(next.text.length, end - 1), next.state);

        next = {
            highlighter,
            text: code.slice(0, end),
            lines: [...next.lines, ...result.lines],
            state: result.state,
        };
    }

    if (next !== done) {
        setDone(next);
    }

    // 最后一行仍在写入，每帧单独 tokenize。
    const tail = code.slice(end);

    return React.useMemo(() => {
        if (!highlighter) {
            return code.split("\n");
        }

        return [...next.lines, highlighter.highlight(tail, next.state).lines[0]];
    }, [code, highlighter, next, tail]);
}
