/** 为 Ant Design X 子树提供 XProvider 样式上下文。 */

import { App } from "antd";
import { XProvider } from "@ant-design/x";
import type { ReactNode } from "react";

export function AssistantXProvider({ children }: { children: ReactNode }) {
    return (
        <App component={false} message={{ top: 24, duration: 4, maxCount: 3 }}>
            <XProvider>{children}</XProvider>
        </App>
    );
}
