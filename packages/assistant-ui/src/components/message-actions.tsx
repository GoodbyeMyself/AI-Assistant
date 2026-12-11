/** 助手消息复制与反馈操作条。 */
"use client";

import type { ComponentProps } from "react";
import {
    CheckIcon,
    CopyIcon,
    EllipsisIcon,
    RefreshCwIcon,
    ThumbsDownIcon,
    ThumbsUpIcon,
} from "lucide-react";
import { cn } from "cn";
import { ghostButton, iconSwap, iconSwapIn, iconSwapOut } from "./surfaces.js";

export type Reaction = "up" | "down" | null;

export interface MessageActionsProps extends Omit<ComponentProps<"div">, "children"> {
    copied: boolean;
    reaction: Reaction;
    regenerating: boolean;
    onCopy: () => void;
    onReactionChange?: (reaction: Reaction) => void;
    onRegenerate?: () => void;
    onMore?: () => void;
}

export function MessageActions({
    copied,
    reaction,
    regenerating,
    onCopy,
    onReactionChange,
    onRegenerate,
    onMore,
    className,
    ...props
}: MessageActionsProps) {
    const buttonClassName = cn(ghostButton, "size-7");

    return (
        <div
            data-slot="message-actions"
            className={cn("flex items-center gap-1", className)}
            {...props}
        >
            <button
                type="button"
                aria-label={copied ? "已复制回答" : "复制回答"}
                data-copied={copied ? "true" : "false"}
                onClick={onCopy}
                className={cn(
                    buttonClassName,
                    "grid place-items-center",
                    copied && "text-emerald-500",
                )}
            >
                <CopyIcon className={cn(iconSwap, "size-3.5", copied ? iconSwapOut : iconSwapIn)} />
                <CheckIcon
                    className={cn(iconSwap, "size-3.5", copied ? iconSwapIn : iconSwapOut)}
                />
            </button>
            <button
                type="button"
                aria-label="回答有帮助"
                aria-pressed={reaction === "up"}
                disabled={!onReactionChange}
                onClick={() => onReactionChange?.(reaction === "up" ? null : "up")}
                className={cn(
                    buttonClassName,
                    reaction === "up" &&
                        "bg-foreground/[0.06] text-foreground/90 dark:bg-foreground/[0.09]",
                )}
            >
                <ThumbsUpIcon className="size-3.5" />
            </button>
            <button
                type="button"
                aria-label="回答无帮助"
                aria-pressed={reaction === "down"}
                disabled={!onReactionChange}
                onClick={() => onReactionChange?.(reaction === "down" ? null : "down")}
                className={cn(
                    buttonClassName,
                    reaction === "down" &&
                        "bg-foreground/[0.06] text-foreground/90 dark:bg-foreground/[0.09]",
                )}
            >
                <ThumbsDownIcon className="size-3.5" />
            </button>
            <button
                type="button"
                aria-label="重新生成回答"
                onClick={onRegenerate}
                disabled={!onRegenerate}
                title={onRegenerate ? "重新生成回答" : "重新生成（暂未开放）"}
                className={buttonClassName}
            >
                <RefreshCwIcon
                    className={cn(
                        "size-3.5",
                        regenerating && "animate-spin motion-reduce:animate-none",
                    )}
                />
            </button>
            <button
                type="button"
                aria-label="更多消息操作"
                onClick={onMore}
                disabled={!onMore}
                title={onMore ? "更多消息操作" : "更多操作（暂未开放）"}
                className={buttonClassName}
            >
                <EllipsisIcon className="size-3.5" />
            </button>
        </div>
    );
}
