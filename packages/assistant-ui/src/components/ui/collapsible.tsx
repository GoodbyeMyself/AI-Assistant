/** collapsible模块，负责 components/ui 下的实现。 */

import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible";

/** 渲染Collapsible组件。 */
function Collapsible({ ...props }: CollapsiblePrimitive.Root.Props) {
    return <CollapsiblePrimitive.Root data-slot="collapsible" {...props} />;
}

/** 渲染CollapsibleTrigger组件。 */
function CollapsibleTrigger({ ...props }: CollapsiblePrimitive.Trigger.Props) {
    return <CollapsiblePrimitive.Trigger data-slot="collapsible-trigger" {...props} />;
}

/** 渲染Collapsible内容组件。 */
function CollapsibleContent({ ...props }: CollapsiblePrimitive.Panel.Props) {
    return <CollapsiblePrimitive.Panel data-slot="collapsible-content" {...props} />;
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent };
