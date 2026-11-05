/** Shiki 按需加载语言与主题，供 CodeBlock 与流式高亮 Hook 使用。 */

import * as React from "react";
import { createHighlighterCore, type GrammarState, type HighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

// 按需注册语言；首次使用时动态 import 对应 grammar。
const languages = {
    bash: () => import("shiki/langs/shellscript.mjs"),
    css: () => import("shiki/langs/css.mjs"),
    diff: () => import("shiki/langs/diff.mjs"),
    html: () => import("shiki/langs/html.mjs"),
    javascript: () => import("shiki/langs/javascript.mjs"),
    json: () => import("shiki/langs/json.mjs"),
    jsx: () => import("shiki/langs/jsx.mjs"),
    markdown: () => import("shiki/langs/markdown.mjs"),
    python: () => import("shiki/langs/python.mjs"),
    sql: () => import("shiki/langs/sql.mjs"),
    tsx: () => import("shiki/langs/tsx.mjs"),
    typescript: () => import("shiki/langs/typescript.mjs"),
    yaml: () => import("shiki/langs/yaml.mjs"),
};

const aliases: Record<string, keyof typeof languages> = {
    js: "javascript",
    md: "markdown",
    py: "python",
    sh: "bash",
    shell: "bash",
    shellscript: "bash",
    ts: "typescript",
    yml: "yaml",
    zsh: "bash",
};

let highlighter: Promise<HighlighterCore> | undefined;

function getHighlighter() {
    highlighter ??= createHighlighterCore({
        themes: [import("shiki/themes/github-light.mjs"), import("shiki/themes/github-dark.mjs")],
        langs: [],
        engine: createJavaScriptRegexEngine({ forgiving: true }),
    });

    return highlighter;
}

function getLanguage(language: string) {
    const name = language.toLowerCase();

    if (name === "ansi") {
        return name;
    }

    if (name in languages) {
        return name as keyof typeof languages;
    }

    return aliases[name] ?? null;
}

/** 加载指定语言的高亮器；未支持的语言返回 null。 */
export async function loadHighlighter(language: string) {
    const lang = getLanguage(language);

    if (!lang) {
        return null;
    }

    const shiki = await getHighlighter();

    if (lang !== "ansi" && !shiki.getLoadedLanguages().includes(lang)) {
        await shiki.loadLanguage(languages[lang]);
    }

    return {
        /**
         * 返回每行 React 节点及末行 grammar state，
         * 传入 state 可从流式截断处继续 tokenize。
         */
        highlight(code: string, state?: GrammarState) {
            const tokenize = (text: string) =>
                shiki.codeToTokens(text, {
                    lang,
                    themes: { light: "github-light", dark: "github-dark" },
                    defaultColor: false,
                    ...(state === undefined ? {} : { grammarState: state }),
                }).tokens;

            // ANSI 无 grammar state，按行独立着色，适合流式日志。
            const tokens =
                lang === "ansi"
                    ? code.split("\n").flatMap((line) => tokenize(line))
                    : tokenize(code);

            return {
                lines: tokens.map((line) =>
                    line.map((token, index) => (
                        <span
                            key={index}
                            style={token.htmlStyle as React.CSSProperties}
                            className="text-(--shiki-light) dark:text-(--shiki-dark)"
                        >
                            {token.content}
                        </span>
                    )),
                ),
                state: shiki.getLastGrammarState(tokens),
            };
        },
    };
}

/** 一次性高亮完整代码；不支持的语言返回 null。 */
export async function highlightCode(code: string, language: string) {
    const highlighter = await loadHighlighter(language);

    return highlighter ? highlighter.highlight(code).lines : null;
}
