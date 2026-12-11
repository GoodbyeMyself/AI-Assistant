/**
 * Markdown 内联扩展：解析 [[evidence:id]] 为可点击的序号控件。
 * 仅处理 inline token；围栏代码与普通 [1] 链接保持原样。
 * 由 SafeContent 注册 `assistant-evidence` 组件完成点击与二次鉴权打开。
 */

import type { XMarkdownProps } from "@ant-design/x-markdown";

/**
 * 构建 XMarkdown 扩展配置。
 *
 * @param referenceIds - 当前消息已记录的 Evidence 引用 id 列表，顺序决定序号
 * @param streaming - 为 true 时吞掉未闭合的 [[evidence:…，避免流式半截 id 可点击
 */
export function citationMarkdown(
    referenceIds: readonly string[],
    streaming: boolean,
): NonNullable<XMarkdownProps["config"]> {
    return {
        extensions: [
            {
                name: "assistantEvidence",
                level: "inline",

                // 告诉 marked 从何处尝试 tokenizer，减少全篇扫描。
                start: (source) => source.indexOf("[[evidence:"),

                tokenizer(source, tokens) {
                    // 已在链接/标签语法内时不嵌套解析，避免破坏 marked 状态机。
                    if (this.lexer.state.inLink) return undefined;
                    if (!source.startsWith("[[evidence:")) return undefined;

                    // 前文 text token 里若有未闭合 [，当前 [[evidence: 可能属于错误标签，保持原文。
                    let openBrackets = 0;
                    for (const token of tokens) {
                        if (token.type !== "text") continue;
                        for (let index = 0; index < token.raw.length; index++) {
                            const character = token.raw[index];
                            if (character === "\\") index++;
                            else if (character === "[") openBrackets++;
                            else if (character === "]")
                                openBrackets = Math.max(0, openBrackets - 1);
                        }
                    }
                    if (openBrackets > 0) return undefined;

                    const complete = /^\[\[evidence:([^\]\r\n]*)\]\]/.exec(source);
                    if (complete) {
                        const referenceId = complete[1] ?? "";
                        const index = referenceIds.indexOf(referenceId);
                        return { type: "assistantEvidence", raw: complete[0], index };
                    }

                    // 流式传输中不渲染半截 opaque id；index=-1 时 renderer 输出空字符串。
                    if (streaming && /^\[\[evidence:[^\r\n]*$/.test(source)) {
                        return { type: "assistantEvidence", raw: source, index: -1 };
                    }

                    return undefined;
                },

                renderer(token) {
                    const index: unknown = token["index"];

                    // 输出自定义元素占位；序号映射在 SafeContent 的 components 里完成。
                    return typeof index === "number" && index >= 0
                        ? `<assistant-evidence data-index="${index}"></assistant-evidence>`
                        : "";
                },
            },
        ],
    };
}
