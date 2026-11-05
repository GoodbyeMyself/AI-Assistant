/**
 * 助手消息复制 Hook：写入系统剪贴板并在短时间内显示「已复制」反馈。
 * 用于 MessageActions 等客户端组件（"use client"）。
 */

"use client";

import { useEffect, useRef, useState } from "react";

export type UseCopyToClipboardOptions = {
    /** 「已复制」状态保持时长（毫秒），默认 3000。 */
    copiedDuration?: number;
};

export const useCopyToClipboard = ({ copiedDuration = 3000 }: UseCopyToClipboardOptions = {}) => {
    const [isCopied, setIsCopied] = useState<boolean>(false);
    const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    // 卸载或 Strict Mode 重挂载时递增，忽略已过期的 clipboard Promise 回调。
    const scopeGenerationRef = useRef(0);

    useEffect(
        () => () => {
            scopeGenerationRef.current += 1;
            if (copiedTimerRef.current === undefined) return;

            clearTimeout(copiedTimerRef.current);
            copiedTimerRef.current = undefined;
            setIsCopied(false);
        },
        [],
    );

    const copyToClipboard = (value: string) => {
        if (!value || typeof navigator === "undefined" || !navigator.clipboard) {
            return;
        }

        const scopeGeneration = scopeGenerationRef.current;
        navigator.clipboard.writeText(value).then(
            () => {
                if (scopeGeneration !== scopeGenerationRef.current) return;

                if (copiedTimerRef.current !== undefined) {
                    clearTimeout(copiedTimerRef.current);
                }
                setIsCopied(true);
                copiedTimerRef.current = setTimeout(() => {
                    copiedTimerRef.current = undefined;
                    setIsCopied(false);
                }, copiedDuration);
            },

            // 用户拒绝权限或环境不支持时静默失败，不抛错到 UI。
            () => {},
        );
    };

    return { isCopied, copyToClipboard };
};
