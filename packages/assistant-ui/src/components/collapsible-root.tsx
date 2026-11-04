/** collapsible根模块，负责 src/components 下的实现。 */

"use client";

import { Collapsible } from "radix-ui";
import { forwardRef } from "react";

export const CollapsibleRoot = forwardRef<
    React.ComponentRef<typeof Collapsible.Root>,
    React.ComponentPropsWithoutRef<typeof Collapsible.Root>
>(function CollapsibleRoot(props, ref) {
    return <Collapsible.Root ref={ref} data-slot="collapsible" {...props} />;
});

/** 渲染CollapsibleTrigger组件。 */
export function CollapsibleTrigger({
    ...props
}: React.ComponentProps<typeof Collapsible.CollapsibleTrigger>) {
    return <Collapsible.CollapsibleTrigger data-slot="collapsible-trigger" {...props} />;
}

/** 渲染Collapsible内容组件。 */
export function CollapsibleContent({
    ...props
}: React.ComponentProps<typeof Collapsible.CollapsibleContent>) {
    return <Collapsible.CollapsibleContent data-slot="collapsible-content" {...props} />;
}
