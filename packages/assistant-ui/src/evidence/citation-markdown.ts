/** 引用Markdown模块，负责 src/evidence 下的实现。 */

import type { XMarkdownProps } from "@ant-design/x-markdown";

/** Inline tokens only: fenced/inline code and ordinary [1] remain untouched. */
export function citationMarkdown(
    referenceIds: readonly string[],
    streaming: boolean,
): NonNullable<XMarkdownProps["config"]> {
    return {
        extensions: [
            {
                name: "assistantEvidence",
                level: "inline",
                start: (source) => source.indexOf("[[evidence:"),

                /** 提供tokenizer。 */
                tokenizer(source, tokens) {
                    if (this.lexer.state.inLink) return undefined;
                    if (!source.startsWith("[[evidence:")) return undefined;
                    // A label containing [[...]] can exceed marked's nested-bracket link
                    // grammar. It then arrives as text with inLink=false. Leave markers
                    // inside an unclosed label as text too, instead of creating a button.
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
                    // Avoid exposing a half-received opaque identifier during streaming.
                    if (streaming && /^\[\[evidence:[^\r\n]*$/.test(source)) {
                        return { type: "assistantEvidence", raw: source, index: -1 };
                    }
                    return undefined;
                },

                /** 提供renderer。 */
                renderer(token) {
                    const index: unknown = token["index"];
                    return typeof index === "number" && index >= 0
                        ? `<assistant-evidence data-index="${index}"></assistant-evidence>`
                        : "";
                },
            },
        ],
    };
}
