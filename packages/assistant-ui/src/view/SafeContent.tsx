/** 助手回答 Markdown：escapeRawHtml、Evidence 内联引用与表格横向滚动容器。 */

import { XMarkdown, type ComponentProps } from "@ant-design/x-markdown";
import { useMemo } from "react";
import { citationMarkdown } from "../evidence/citation-markdown.js";

const NO_REFERENCES: readonly string[] = [];

export function SafeContent({
    content,
    streaming = false,
    referenceIds = NO_REFERENCES,
    onOpenEvidence,
}: {
    content: string;
    streaming?: boolean;
    referenceIds?: readonly string[];
    onOpenEvidence?: (referenceId: string) => void;
}) {
    const config = useMemo(
        () => citationMarkdown(referenceIds, streaming),
        [referenceIds, streaming],
    );
    const components = useMemo(
        () => ({
            table: (props: ComponentProps) => (
                <div
                    className="assistant-markdown-table-scroll"
                    role="region"
                    aria-label="回答表格，可横向滚动"
                    tabIndex={0}
                >
                    <table>{props.children}</table>
                </div>
            ),
            "assistant-evidence": (props: ComponentProps) => {
                const rawIndex: unknown = (props as ComponentProps<{ "data-index"?: string }>)[
                    "data-index"
                ];
                const index =
                    typeof rawIndex === "string" && /^\d+$/.test(rawIndex) ? Number(rawIndex) : -1;
                const referenceId = referenceIds[index];
                if (referenceId === undefined || onOpenEvidence === undefined) return null;
                return (
                    <button
                        type="button"
                        className="assistant-inline-citation"
                        aria-label={`查看来源 ${index + 1}`}
                        title={`查看来源 ${index + 1} · 按当前权限核验`}
                        onClick={() => onOpenEvidence(referenceId)}
                    >
                        {index + 1}
                    </button>
                );
            },
        }),
        [referenceIds, onOpenEvidence],
    );
    return (
        <XMarkdown
            className="assistant-safe-content x-md-disable-table"
            content={content}
            escapeRawHtml
            config={config}
            components={components}
            streaming={{ hasNextChunk: streaming, enableAnimation: false }}
        />
    );
}
