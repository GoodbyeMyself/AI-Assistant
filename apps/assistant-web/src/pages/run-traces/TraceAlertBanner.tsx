/** 追踪AlertBanner模块，负责 pages/run-traces 下的实现。 */

import { Alert } from "antd";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { AssistantApiTransport } from "@assistant/assistant-transport";

/** 渲染追踪AlertBanner组件。 */
export function TraceAlertBanner({ transport }: { transport: AssistantApiTransport }) {
    const [count, setCount] = useState(0),
        [critical, setCritical] = useState(false),
        [failed, setFailed] = useState(false);
    useEffect(() => {
        let active = true,
            pending = false;
        setCount(0);
        setFailed(false);

        /** 刷新当前状态。 */
        const refresh = async () => {
            if (pending || document.visibilityState === "hidden") return;
            pending = true;
            try {
                const [result, policy] = await Promise.all([
                    transport.traceAlerts(),
                    transport.traceOperationsPolicy(),
                ]);
                if (active) {
                    const open = result.items.filter((a) => a.state === "open");
                    setCount(open.length);
                    setCritical(open.some((a) => a.severity === "critical"));
                    setFailed(!policy.evaluation.healthy);
                }
            } catch {
                if (active) setFailed(true);
            } finally {
                pending = false;
            }
        };
        void refresh();
        const timer = window.setInterval(() => {
            void refresh();
        }, 30000);

        /** 提供可见。 */
        const visible = () => {
            void refresh();
        };
        document.addEventListener("visibilitychange", visible);
        return () => {
            active = false;
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", visible);
        };
    }, [transport]);
    if (!count && !failed) return null;
    return (
        <div className="assistant-ops-alert-banner">
            <Alert
                showIcon
                type={failed ? "warning" : critical ? "error" : "warning"}
                title={
                    <span>
                        {failed ? "告警状态暂不可用" : `有 ${count} 条待处理运行告警`} ·{" "}
                        <Link to="/trace-operations">查看审计运维</Link>
                    </span>
                }
            />
        </div>
    );
}
