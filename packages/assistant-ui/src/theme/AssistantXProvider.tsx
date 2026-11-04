/** 助手X供应商模块，负责 src/theme 下的实现。 */

import { XProvider } from "@ant-design/x";
import type { ReactNode } from "react";

/** Ant Design X 组件（Prompts、Bubble 等）的样式上下文，嵌入与独立 Web 均需包裹。 */
export function AssistantXProvider({ children }: { children: ReactNode }) {
    return <XProvider>{children}</XProvider>;
}
