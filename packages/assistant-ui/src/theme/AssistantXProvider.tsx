/** 为 Ant Design X 子树提供 XProvider 样式上下文。 */

import { XProvider } from "@ant-design/x";
import type { ReactNode } from "react";

export function AssistantXProvider({ children }: { children: ReactNode }) {
    return <XProvider>{children}</XProvider>;
}
