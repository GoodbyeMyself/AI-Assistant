/** 壳层顶栏：轮询额度/暂停状态，有告警时展示跳转入口。 */

import { useEffect, useState } from "react";
import { Alert, Button } from "antd";
import { Link } from "react-router-dom";
import type { AssistantApiTransport } from "@assistant/assistant-transport";

export function SecurityAlertBanner({ transport }: { transport: AssistantApiTransport }) {
    const [platformAvailable, setPlatformAvailable] = useState(false);
    const [warning, setWarning] = useState<string>();
    useEffect(() => {
        let disposed = false;
        let pending = false;

        /** 串行拉取状态，避免快速切换 transport 时并发写 state。 */
        const check = async () => {
            if (pending) return;
            pending = true;
            try {
                const status = await transport.getSecurityStatus();
                if (!disposed) {
                    setPlatformAvailable(status.platform !== undefined);
                    setWarning(
                        status.paused
                            ? "新的模型调用已暂停。"
                            : status.alerts.join(" ") || undefined,
                    );
                }
            } catch {
                if (!disposed) setWarning("安全额度状态暂不可用，请检查安全与额度页面。");
            } finally {
                pending = false;
            }
        };
        void check();
        const timer = setInterval(() => void check(), 30000);
        return () => {
            disposed = true;
            clearInterval(timer);
        };
    }, [transport]);
    if (!warning) return null;
    return (
        <Alert
            type="warning"
            showIcon
            title={warning}
            action={
                <Link to={platformAvailable ? "/security/overview" : "/token-usage"}>
                    <Button size="small">
                        {platformAvailable ? "查看额度概览" : "查看 Token 用量"}
                    </Button>
                </Link>
            }
            style={{ margin: "8px 16px" }}
        />
    );
}
