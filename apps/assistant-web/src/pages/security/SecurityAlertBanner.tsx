/** 轮询安全与额度状态，变化时以浮动消息提醒并提供详情入口。 */

import { FloatingNotice } from "@assistant/assistant-ui";

import { useEffect, useState } from "react";
import { Button } from "antd";
import { Link } from "react-router-dom";
import type { AssistantApiTransport } from "@assistant/assistant-transport";

export function SecurityAlertBanner({ transport }: { transport: AssistantApiTransport }) {
    const [platformAvailable, setPlatformAvailable] = useState(false);
    const [warning, setWarning] = useState<string>();
    const [unavailable, setUnavailable] = useState(false);
    useEffect(() => {
        let disposed = false;
        let pending = false;
        setWarning(undefined);
        setPlatformAvailable(false);
        setUnavailable(false);

        /** 串行拉取状态，避免快速切换 transport 时并发写 state。 */
        const check = async () => {
            if (pending) return;
            pending = true;
            try {
                const status = await transport.getSecurityStatus();
                if (!disposed) {
                    setUnavailable(false);
                    setPlatformAvailable(status.platform !== undefined);
                    setWarning(
                        status.paused
                            ? "新的模型调用已暂停。"
                            : status.alerts
                                  .map((notice) =>
                                      notice === "存在供应商未报告用量的调用，已保守占额。"
                                          ? "有调用未收到供应商用量回报（可能发生于中途停止），已按保护规则计入额度。"
                                          : notice,
                                  )
                                  .join(" ") || undefined,
                    );
                }
            } catch {
                if (!disposed) {
                    setUnavailable(true);
                }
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
    if (!warning && !unavailable) return null;
    return (
        <FloatingNotice
            type={warning ? "warning" : "info"}
            showIcon
            title={
                warning
                    ? warning + (unavailable ? " 状态更新暂不可用，请查看详情。" : "")
                    : "暂时无法获取安全与额度状态，请稍后查看详情。"
            }
            action={
                <Link to={platformAvailable ? "/security/overview" : "/token-usage"}>
                    <Button size="small" autoInsertSpace={false}>
                        {platformAvailable ? "查看额度概览" : "查看 Token 用量"}
                    </Button>
                </Link>
            }
        />
    );
}
